import type { Express, Request } from "express";
import { randomUUID } from "node:crypto";
import { ChangeSet, Text } from "@codemirror/state";
import type { Stored, User } from "./models.ts";
import type { openStore } from "./storage.ts";
import type { audit } from "./audit.ts";
import { notice } from "./workspaceApi.ts";

export type Thread = {
  id: string;
  from: number;
  to: number;
  quote: string;
  resolved: boolean;
  replies: { author: string; created: string; text: string }[];
};
export type Peer = {
  clientID: string;
  author: string;
  login: string;
  head: number;
  anchor: number;
};
type Delta = { clientID: string; changes: unknown };
type DocumentRow = Stored & {
  file: string;
  text: string;
  version: number;
  updates: Delta[];
  threads: Thread[];
  revision: string;
};
function check(
  ok: unknown,
  message = "Проверьте параметры документа",
  status = 400,
): asserts ok {
  if (!ok) throw Object.assign(Error(message), { status });
}
const pos = (v: number, length: number) =>
  Number.isInteger(v) && v >= 0 && v <= length;
function decode(value: unknown) {
  try {
    if (
      Array.isArray(value) &&
      value.every((section) =>
        typeof section === "number"
          ? pos(section, 250000)
          : Array.isArray(section) &&
            pos(section[0], 250000) &&
            section
              .slice(1)
              .every((s) => typeof s === "string" && !/[\r\n]/.test(s)),
      )
    )
      return ChangeSet.fromJSON(value);
  } catch {
    /* malformed CodeMirror delta */
  }
  throw Object.assign(Error("Некорректная правка"), { status: 400 });
}
const snapshot = ({ text, version, threads, revision }: DocumentRow) => ({
  text,
  version,
  threads,
  revision,
});
const stale = "Документ изменился. Обновите версию и повторите действие.";
export function newDocument(file: Stored, text = ""): DocumentRow {
  return {
    id: "d:" + file.id,
    kind: "documents",
    space: file.space,
    file: file.id,
    text,
    version: 0,
    updates: [],
    threads: [],
    revision: "",
  };
}

const docCommentRate = new Map<
  string,
  { times: number[]; lastText: string; lastAt: number }
>();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of docCommentRate)
    if (now - v.lastAt > 60_000) docCommentRate.delete(k);
}, 60_000).unref();

function checkDocCommentSpam(userId: string, docId: string, text: string) {
  const now = Date.now();
  const key = userId + ":" + docId;
  const entry = docCommentRate.get(key) ?? {
    times: [],
    lastText: "",
    lastAt: 0,
  };
  const recent = entry.times.filter((t) => now - t < 15_000);
  if (entry.lastAt && now - entry.lastAt < 1500) {
    throw Object.assign(Error("Слишком часто. Подождите пару секунд."), {
      status: 429,
    });
  }
  if (recent.length >= 8) {
    throw Object.assign(
      Error("Слишком много комментариев. Подождите немного."),
      { status: 429 },
    );
  }
  const normalized = text.trim().toLocaleLowerCase();
  if (
    entry.lastText &&
    entry.lastText === normalized &&
    now - entry.lastAt < 10_000
  ) {
    throw Object.assign(Error("Не повторяйте один и тот же комментарий."), {
      status: 429,
    });
  }
  const emojiCount = (text.match(/\p{Extended_Pictographic}/gu) ?? []).length;
  if (emojiCount > 15) {
    throw Object.assign(Error("Слишком много эмодзи в одном комментарии."), {
      status: 400,
    });
  }
  let run = 1;
  let prev = "";
  for (const ch of text) {
    if (ch.trim() && ch === prev) {
      run++;
      if (run >= 12) {
        throw Object.assign(
          Error("Слишком много повторяющихся символов подряд."),
          { status: 400 },
        );
      }
    } else {
      prev = ch;
      run = 1;
    }
  }
  recent.push(now);
  docCommentRate.set(key, { times: recent, lastText: normalized, lastAt: now });
}

export function collaboration(
  app: Express,
  store: Awaited<ReturnType<typeof openStore>>,
  record: ReturnType<typeof audit>["record"],
  roleFor: (user: User, id: string) => string,
) {
  type Presence = Peer & { seen: number };
  const rooms = new Map<string, Map<string, Presence>>();
  const recent = new Map<string, number>();
  setInterval(() => {
    for (const [id, room] of rooms) {
      for (const [key, peer] of room)
        if (Date.now() - peer.seen > 12000) room.delete(key);
      if (!room.size) rooms.delete(id);
    }
    for (const [key, time] of recent)
      if (Date.now() - time > 30000) recent.delete(key);
  }, 12000).unref();
  const base = "/api/documents/:id";
  function open(req: Request, min = "view") {
    const id = String(req.params.id),
      role = roleFor(req.user, id);
    check(
      ["view", "comment", "edit", "owner"].indexOf(role) >=
        ["view", "comment", "edit"].indexOf(min),
      "Нет доступа к документу",
      403,
    );
    const file = store.data.get(id)!;
    const doc =
      (store.data.get("d:" + id) as DocumentRow | undefined) ??
      newDocument(file);
    return doc;
  }
  function save(
    req: Request,
    doc: DocumentRow,
    action: string,
    thread?: Thread,
  ) {
    const file = store.data.get(doc.file)!;
    const updated = { ...file, updated: new Date().toISOString() };
    const notices: Stored[] = [];
    if (thread) {
      const recipients = new Set([
        file.owner!,
        ...thread.replies.map((r) => r.author),
      ]);
      recipients.delete(req.user.id);
      for (const id of recipients) {
        const user = store.data.get(id);
        if (
          user?.kind === "users" &&
          roleFor(user as User, doc.file) !== "none"
        )
          notices.push(
            notice(
              id,
              file.space!,
              req.user.login + " оставил комментарий в «" + file.name + "»",
              doc.file,
            ),
          );
      }
    }
    store.commit(doc, updated, ...notices);
    // Keep document contents out of the audit feed. Group adjacent keystrokes by user.
    const key = req.user.id + "/" + doc.file;
    if (
      action !== "Правка документа" ||
      Date.now() - (recent.get(key) ?? 0) > 30000
    ) {
      record(req, action, [], doc.file + " · v" + doc.version);
      recent.set(key, Date.now());
    }
  }
  function apply(req: Request, doc: DocumentRow, deltas: Delta[]) {
    let text = Text.of(doc.text.split("\n"));
    let combined = ChangeSet.empty(text.length);
    for (const delta of deltas) {
      const changes = decode(delta.changes);
      check(changes.length === text.length);
      check(changes.newLength <= 250000, "Максимум 250 000 символов");
      text = changes.apply(text);
      combined = combined.compose(changes);
    }
    const shifts = doc.threads.map((t) => {
      const from = combined.mapPos(t.from, 1),
        to = Math.max(from, combined.mapPos(t.to, -1));
      return { ...t, from, to };
    });
    const updates = [...doc.updates, ...deltas].slice(-1000);
    // Bound the recovery log in bytes as well as operations, always keep this batch.
    let bytes = 0;
    for (let i = updates.length - 1; i >= 0; i--) {
      bytes += Buffer.byteLength(JSON.stringify(updates[i]));
      if (bytes > 2000000 && i < updates.length - deltas.length) {
        updates.splice(0, i + 1);
        break;
      }
    }
    const next = {
      ...doc,
      text: text.toString(),
      version: doc.version + deltas.length,
      threads: shifts,
      updates,
    };
    save(req, next, "Правка документа");
    for (const p of rooms.get(doc.file)?.values() ?? []) {
      p.head = combined.mapPos(p.head, 1);
      p.anchor = combined.mapPos(p.anchor, 1);
    }
    return next;
  }
  app.get(base, (req, res) => res.json(snapshot(open(req))));
  app.put(base, (req, res) => {
    const doc = open(req, "edit");
    check(req.body.version === doc.version, stale, 409);
    check(typeof req.body.text === "string");
    const text = req.body.text.replace(/\r\n?/g, "\n");
    check(text.length <= 250000, "Максимум 250 000 символов");
    let from = 0,
      suffix = 0;
    while (from < doc.text.length && doc.text[from] === text[from]) from++;
    while (
      suffix < Math.min(doc.text.length, text.length) - from &&
      doc.text.at(-1 - suffix) === text.at(-1 - suffix)
    )
      suffix++;
    const change = ChangeSet.of(
      {
        from,
        to: doc.text.length - suffix,
        insert: text.slice(from, text.length - suffix),
      },
      doc.text.length,
    );
    res.json(
      snapshot(
        apply(req, doc, [{ clientID: "api", changes: change.toJSON() }]),
      ),
    );
  });
  app.post(base + "/comments", (req, res) => {
    const doc = open(req, "comment");
    const { version, thread, from, to, resolved, text } = req.body;
    check(version === doc.version, stale, 409);
    let target: Thread;
    if (thread !== undefined) {
      const existing = doc.threads.find((t) => t.id === thread);
      check(existing, "Обсуждение не найдено", 404);
      target = { ...existing };
    } else {
      check(
        pos(from, doc.text.length) && pos(to, doc.text.length) && to >= from,
      );
      target = {
        id: randomUUID(),
        from,
        to,
        quote: doc.text.slice(from, Math.min(to, from + 180)),
        resolved: false,
        replies: [],
      };
    }
    if (resolved !== undefined) {
      check(typeof resolved === "boolean" && thread && text === undefined);
      if (!req.user.admin)
        checkDocCommentSpam(req.user.id, doc.id + ":resolve", String(resolved));
      target.resolved = resolved;
    } else {
      check(typeof text === "string" && text.trim() && text.length <= 4000);
      if (!req.user.admin) checkDocCommentSpam(req.user.id, doc.id, text);
      target.replies = [
        ...target.replies,
        {
          author: req.user.id,
          created: new Date().toISOString(),
          text: text.trim(),
        },
      ];
    }
    const threads = thread
      ? doc.threads.map((t) => (t.id === thread ? target : t))
      : [...doc.threads, target];
    save(
      req,
      { ...doc, threads, revision: randomUUID() },
      resolved === true
        ? "Обсуждение закрыто"
        : resolved === false
          ? "Обсуждение открыто"
          : "Комментарий к документу",
      resolved === undefined ? target : undefined,
    );
    res.json(target);
  });
  // The authority serialises accepted deltas. A stale sender first receives every
  // intervening change (including lost acknowledgements), then rebases via CM.
  app.post(base + "/sync", (req, res) => {
    const { client, version, updates, head, anchor, revision, leave } =
      req.body;
    check(
      typeof client === "string" &&
        /^[\w-]{8,64}$/.test(client) &&
        Array.isArray(updates) &&
        updates.length <= 1000,
    );
    let doc = open(req, updates.length ? "edit" : "view");
    const clientID = req.user.id + "/" + client;
    if (
      !pos(version, doc.version) ||
      doc.version - version > doc.updates.length
    ) {
      res.json({ reset: true, ...snapshot(doc) });
      return;
    }
    const room = rooms.get(doc.file) ?? new Map<string, Presence>();
    rooms.set(doc.file, room);
    if (version === doc.version) {
      if (updates.length)
        doc = apply(
          req,
          doc,
          updates.map((changes: unknown) => ({ changes, clientID })),
        );
      if (pos(head, doc.text.length) && pos(anchor, doc.text.length)) {
        room.set(clientID, {
          clientID,
          author: req.user.id,
          login: req.user.login,
          head,
          anchor,
          seen: Date.now(),
        });
      }
    }
    if (leave) room.delete(clientID);
    const peers = [...room.values()].filter(
      (p) => p.clientID !== clientID && Date.now() - p.seen < 10000,
    );
    res.json({
      version: doc.version,
      updates: doc.updates.slice(doc.updates.length + version - doc.version),
      peers: peers.map(({ seen, ...p }) => p),
      revision: doc.revision,
      threads:
        revision !== doc.revision || version !== doc.version
          ? doc.threads
          : undefined,
    });
  });
}
