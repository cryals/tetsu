import type { Express } from "express";
import { rateLimit } from "express-rate-limit";
import type { audit } from "./audit.ts";
import type { Stored, User, Scope } from "./models.ts";
import { allowed, can, canAt, flagFor } from "./permissions.ts";
import { boardColumns, createFile, make } from "./seed.ts";
import type { openStore } from "./storage.ts";

type Store = Awaited<ReturnType<typeof openStore>>;
type Db = Map<string, Stored>;

export function check(
  ok: unknown,
  msg = "Проверьте данные",
  status = 400,
): asserts ok {
  if (!ok) throw Object.assign(Error(msg), { status });
}
export function str(v: unknown, max = 100, min = 1) {
  check(typeof v === "string" && v.trim().length >= min && v.length <= max);
  return v.trim();
}
export const pub = ({ password, secret, grants, ...r }: Stored) => r;
export const remove = (r: Stored) => ({ id: r.id, deleted: true });

// A pre-files installation has no space owner. Resolve it from creation history
// when available. Entire migration is atomic and never re-creates deleted boards.
export function migrate(store: Store) {
  const { data, commit } = store;
  const rows = [...data.values()];
  const fallback = rows.find(
    (r) => r.kind === "users" && r.admin && !r.disabled,
  );
  for (const space of rows.filter((r) => r.kind === "spaces" && !r.owner)) {
    const creator = store.creator(space.id);
    const owner =
      creator && data.get(creator)?.kind === "users" ? creator : fallback?.id;
    check(owner, "Не найден владелец пространства");
    const board = createFile(space.id, owner, "Канбан", "board");
    const scoped = rows.filter(
      (r) =>
        r.space === space.id && (r.kind === "columns" || r.kind === "tasks"),
    );
    commit(
      { ...space, owner },
      board,
      ...scoped.map((r) => ({ ...r, board: board.id })),
    );
  }
}

const hidden: Scope = { role: "none" };
const owner: Scope = { role: "owner" };
export function rights(data: Db, u: Stored, target?: Stored): Scope {
  if (!target || u.disabled || !can(u, "view")) return hidden;
  const file = target.kind === "files" ? target : undefined;
  const space = file ? data.get(file.space!) : target;
  if (space?.kind !== "spaces") return hidden;
  if (u.admin || u.id === space.owner) return owner;
  // Only an explicit folder grant cascades; explicit "none" or missing space/folder
  // access revokes access even for files the user previously created.
  for (let f = file; f; f = f.parent ? data.get(f.parent) : undefined) {
    const grant = f.grants?.[u.id];
    if (grant) {
      if (grant === "none") return hidden;
      return u.id === file?.owner ? owner : { role: grant };
    }
  }
  const grant = space.grants?.[u.id];
  if (grant) {
    if (grant === "none") return hidden;
    return u.id === file?.owner ? owner : { role: grant };
  }
  if (!allowed(u, space.id)) return hidden;
  if (u.id === file?.owner) return { role: "owner", legacy: true };
  const role =
    can(u, "taskEdit") || can(u, "taskCreate")
      ? "edit"
      : can(u, "comments")
        ? "comment"
        : "view";
  return { role, legacy: true };
}
export function boardId(data: Db, r: Stored) {
  return r.kind === "comments" ? data.get(r.task!)?.board : r.board;
}
export function canChange(data: Db, u: User, r: Stored, method: string) {
  const flag = flagFor(r.kind!, method);
  if (r.kind === "users" || r.kind === "keys") return can(u, flag);
  if (r.kind === "spaces" && method === "POST")
    return can(u, "view") && can(u, "spaceCreate");
  const board = boardId(data, r);
  const target =
    r.kind === "spaces"
      ? r
      : r.kind === "tags"
        ? data.get(r.space!)
        : data.get(board!);
  const scope = rights(data, u, target);
  if (
    r.kind === "comments" &&
    method !== "POST" &&
    scope.role !== "owner" &&
    r.author !== u.id
  )
    return false;
  return canAt(u, flag, scope);
}
function editable(scope: Scope, u?: User, flag: "taskEdit" | "columnCreate" = "taskEdit") {
  if (scope.role !== "owner" && scope.role !== "edit") return false;
  if (scope.legacy && u) return can(u, flag);
  return true;
}
export function notice(user: string, space: string, text: string, file = "") {
  return make("notices", {
    owner: user,
    text,
    space,
    file,
    read: false,
    created: new Date().toISOString(),
  });
}
const REACTION_EMOJIS = new Set(["❤️", "👍", "👎", "🖕", "🦄"]);
const chatRate = new Map<string, { times: number[]; lastText: string; lastAt: number }>();
const reactRate = new Map<string, number[]>();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of chatRate) if (now - v.lastAt > 60_000) chatRate.delete(k);
  for (const [k, v] of reactRate) {
    const recent = v.filter((t) => now - t < 5_000);
    if (recent.length) reactRate.set(k, recent);
    else reactRate.delete(k);
  }
}, 60_000).unref();

function hasMention(text: string, login: string) {
  if (!login) return false;
  const escaped = login.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^\\p{L}\\p{N}_])@${escaped}(?=$|[^\\p{L}\\p{N}_])`, "u").test(text);
}

function checkChatSpam(userId: string, spaceId: string, text: string) {
  const now = Date.now();
  const key = userId + ":" + spaceId;
  const entry = chatRate.get(key) ?? { times: [], lastText: "", lastAt: 0 };
  const recent = entry.times.filter((t) => now - t < 15_000);
  if (entry.lastAt && now - entry.lastAt < 1500) {
    throw Object.assign(Error("Слишком часто. Подождите пару секунд."), { status: 429 });
  }
  if (recent.length >= 8) {
    throw Object.assign(Error("Слишком много сообщений. Подождите немного."), { status: 429 });
  }
  const normalized = text.trim().toLocaleLowerCase();
  if (entry.lastText && entry.lastText === normalized && now - entry.lastAt < 10_000) {
    throw Object.assign(Error("Не повторяйте одно и то же сообщение."), { status: 429 });
  }
  const emojiCount = (text.match(/\p{Extended_Pictographic}/gu) ?? []).length;
  if (emojiCount > 15) {
    throw Object.assign(Error("Слишком много эмодзи в одном сообщении."), { status: 400 });
  }
  let run = 1;
  let prev = "";
  for (const ch of text) {
    if (ch.trim() && ch === prev) {
      run++;
      if (run >= 12) {
        throw Object.assign(Error("Слишком много повторяющихся символов подряд."), { status: 400 });
      }
    } else {
      prev = ch;
      run = 1;
    }
  }
  recent.push(now);
  chatRate.set(key, { times: recent, lastText: normalized, lastAt: now });
}

function checkReactSpam(userId: string) {
  const now = Date.now();
  const recent = (reactRate.get(userId) ?? []).filter((t) => now - t < 5_000);
  if (recent.length >= 10) {
    throw Object.assign(Error("Слишком много реакций подряд. Подождите."), { status: 429 });
  }
  recent.push(now);
  reactRate.set(userId, recent);
}

export function workspace(
  app: Express,
  store: Store,
  events: ReturnType<typeof audit>,
) {
  const { data, commit } = store;
  const { record, change } = events;
  const all = (kind: string) =>
    [...data.values()].filter((r) => r.kind === kind);
  const target = (id: string) => {
    const row = data.get(id);
    check(
      row && (row.kind === "files" || row.kind === "spaces"),
      "Объект не найден",
      404,
    );
    return row;
  };
  const presented = (u: User, r: Stored) => {
    const out = pub(r);
    if (out.parent && rights(data, u, data.get(out.parent)).role === "none")
      out.parent = "";
    return { ...out, ...rights(data, u, r) };
  };
  const members = (r: Stored, viewer: User) => {
    const spaceId = r.kind === "spaces" ? r.id : r.space!;
    const spaceOwner = data.get(spaceId)?.owner;
    return all("users")
      .filter((x) => !x.disabled)
      .filter(
        (x) =>
          viewer.admin ||
          !x.admin ||
          x.id === viewer.id ||
          x.id === r.owner ||
          x.id === spaceOwner ||
          !!r.grants?.[x.id],
      )
      .map((x) => ({
        id: x.id,
        login: x.login,
        admin: viewer.admin ? !!x.admin : false,
        ...rights(data, x, r),
        override: r.grants?.[x.id] ?? null,
      }))
      .filter((x) => viewer.admin || x.role !== "none" || x.override !== null);
  };
  app.get("/api/access/:id", (req, res) => {
    const r = target(req.params.id);
    check(
      rights(data, req.user, r).role === "owner",
      "Только владелец может управлять доступом",
      403,
    );
    res.json(members(r, req.user));
  });
  app.post(
    "/api/access/:id",
    rateLimit({
      windowMs: 60000,
      limit: 30,
      keyGenerator: (req) => req.user?.id || "anon",
    }),
    (req, res) => {
    check(!req.headers.authorization, "Нужна личная сессия", 403);
    const r = target(String(req.params.id));
    const space = r.kind === "spaces" ? r.id : r.space!;
    const spaceRow = data.get(space);
    const isSpaceOwner = req.user.id === spaceRow?.owner;
    check(
      rights(data, req.user, r).role === "owner",
      "Только владелец может управлять доступом",
      403,
    );
    const { user, login, role } = req.body;
    const invited =
      typeof user === "string"
        ? data.get(user)
        : typeof login === "string" && login.trim()
          ? all("users").find(
              (x) =>
                !x.disabled &&
                x.login?.toLowerCase() === login.trim().toLowerCase(),
            )
          : undefined;
    const isPrivileged =
      !!invited &&
      (!!invited.admin ||
        invited.id === r.owner ||
        invited.id === spaceRow?.owner);
    const inSpace =
      !!invited &&
      (r.kind === "spaces" || rights(data, invited, spaceRow).role !== "none");
    if (!req.user.admin) {
      check(
        invited?.kind === "users" &&
          !invited.disabled &&
          !isPrivileged &&
          (isSpaceOwner || inSpace) &&
          !(role === null && !r.grants?.[invited.id]),
        "Участник не найден или его доступ нельзя изменить",
        404,
      );
    } else {
      check(
        invited?.kind === "users" && !invited.disabled,
        "Участник не найден",
        404,
      );
      check(!isPrivileged, "Нельзя менять доступ владельца");
    }
    const userId = invited.id;
    check(
      role === null || ["none", "view", "comment", "edit"].includes(role),
      "Неизвестная роль",
    );
    const grants = { ...r.grants };
    if (role === null) delete grants[userId];
    else grants[userId] = role;
    const next = { ...r, grants };
    const updates: Stored[] = [next];
    const level = rights(data, invited, next).role;
    if (level !== "none" && level !== rights(data, invited, r).role)
      updates.push(
        notice(
          userId,
          space,
          req.user.login + " открыл доступ к «" + r.name + "»",
          r.kind === "files" ? r.id : "",
        ),
      );
    record(
      req,
      "Права доступа",
      updates,
      invited.login + " · " + (role ?? "наследовать"),
    );
    res.json(members(next, req.user));
  });
  function destination(
    u: User,
    space: string,
    parent: string,
    source?: Stored,
  ) {
    const root = target(space);
    check(root.kind === "spaces");
    const dest = parent ? target(parent) : root;
    if (parent)
      check(
        dest.type === "folder" && dest.space === space,
        "Укажите папку этого пространства",
      );
    check(
      editable(rights(data, u, dest), u, "columnCreate"),
      "Нет прав на создание в этой папке",
      403,
    );
    for (
      let p: Stored | undefined = dest;
      p;
      p = p.parent ? data.get(p.parent) : undefined
    )
      check(p.id !== source?.id, "Нельзя вложить папку в саму себя");
  }
  app.post("/api/files", (req, res) => {
    const { space, name, type, parent = "" } = req.body;
    check(
      typeof parent === "string" && ["doc", "board", "folder"].includes(type),
    );
    destination(req.user, space, parent);
    const siblings = all("files").filter(
      (f) => f.space === space && f.parent === parent,
    );
    const maxOrder = siblings.reduce(
      (max, f) => Math.max(max, typeof f.order === "number" ? f.order : -1),
      -1,
    );
    const r = {
      ...createFile(space, req.user.id, str(name), type, parent),
      order: maxOrder + 1,
    };
    change(req, r, ...(type === "board" ? boardColumns(r) : []));
    res.status(201).json(presented(req.user, r));
  });
  app.post("/api/files/reorder", (req, res) => {
    const { space, parent = "", ids } = req.body;
    check(typeof space === "string" && typeof parent === "string");
    check(
      Array.isArray(ids) &&
        ids.length > 0 &&
        ids.every((id) => typeof id === "string"),
    );
    destination(req.user, space, parent);
    const unique = [...new Set(ids as string[])];
    check(unique.length === ids.length, "Дублирующиеся идентификаторы файлов");
    const siblings = all("files").filter(
      (f) =>
        f.space === space &&
        (f.parent || "") === parent &&
        rights(data, req.user, f).role !== "none",
    );
    const byId = new Map(siblings.map((f) => [f.id, f]));
    const ordered: Stored[] = [];
    for (const id of unique) {
      const f = byId.get(id);
      if (f) {
        ordered.push(f);
        byId.delete(id);
      }
    }
    const rest = [...byId.values()].sort(
      (a, b) =>
        (typeof a.order === "number" ? a.order : Number.MAX_SAFE_INTEGER) -
          (typeof b.order === "number" ? b.order : Number.MAX_SAFE_INTEGER) ||
        (a.name || "").localeCompare(b.name || "", "ru", { numeric: true }),
    );
    const allOrdered = [...ordered, ...rest];
    const now = new Date().toISOString();
    const updates: Stored[] = [];
    allOrdered.forEach((f, index) => {
      if (f.order !== index) updates.push({ ...f, order: index, updated: now });
    });
    if (updates.length) record(req, "Порядок файлов", updates);
    res.json({ ok: true, count: updates.length });
  });
  app.patch("/api/files/:id", (req, res) => {
    const r = target(req.params.id),
      u = req.user;
    check(r.kind === "files");
    const access = rights(data, u, r);
    check(editable(access, u, "taskEdit"), "Только чтение", 403);
    const { parent = r.parent, name = r.name, order = r.order } = req.body;
    check(typeof parent === "string");
    check(
      order === undefined || (typeof order === "number" && Number.isFinite(order)),
    );
    if (parent !== r.parent) {
      // Moving into a shared folder can widen access; only owners can do that.
      check(
        access.role === "owner",
        "Перемещать файлы может только владелец",
        403,
      );
      destination(u, r.space!, parent, r);
    }
    const next = {
      ...r,
      parent,
      name: str(name),
      ...(order !== undefined ? { order } : {}),
      updated: new Date().toISOString(),
    };
    change(req, next);
    res.json(presented(u, next));
  });
  app.delete("/api/files/:id", (req, res) => {
    const r = target(req.params.id);
    check(r.kind === "files");
    check(
      rights(data, req.user, r).role === "owner",
      "Только владелец может удалить файл",
      403,
    );
    check(
      !all("files").some((x) => x.parent === r.id),
      "Сначала переместите содержимое папки",
      409,
    );
    const related = [...data.values()].filter(
      (x) => x.file === r.id || boardId(data, x) === r.id,
    );
    change(req, remove(r), ...related.map(remove));
    res.json({ ok: true });
  });
  app.get("/api/chat/:space", (req, res) => {
    const r = target(req.params.space);
    check(
      r.kind === "spaces" && rights(data, req.user, r).role !== "none",
      "Нет доступа к чату",
      403,
    );
    res.json(
      all("chat")
        .filter((x) => x.space === r.id)
        .sort(byTime)
        .slice(-200),
    );
  });
  app.post("/api/chat/:space", (req, res) => {
    const r = target(req.params.space);
    check(
      r.kind === "spaces" &&
        canAt(req.user, "comments", rights(data, req.user, r)),
      "Нет доступа к чату",
      403,
    );
    const text = str(req.body.text, 4000);
    if (!req.user.admin) checkChatSpam(req.user.id, r.id, text);
    const message = make("chat", {
      author: req.user.id,
      space: r.id,
      text,
      created: new Date().toISOString(),
      readBy: [],
    });
    const mentions = all("users")
      .filter(
        (user) =>
          user.id !== req.user.id &&
          !!user.login &&
          hasMention(text, user.login) &&
          rights(data, user, r).role !== "none",
      )
      .map((user) =>
        notice(
          user.id,
          r.id,
          req.user.login + " упомянул вас в чате «" + r.name + "»",
        ),
      );
    const spaceChat = all("chat")
      .filter((m) => m.space === r.id)
      .sort(byTime);
    const pruneChat =
      spaceChat.length >= 1000
        ? spaceChat.slice(0, spaceChat.length - 999).map(remove)
        : [];
    record(req, "Сообщение в чате", [message, ...mentions, ...pruneChat]);
    res.status(201).json(message);
  });
  app.post("/api/chat/:space/read", (req, res) => {
    const r = target(req.params.space);
    check(
      r.kind === "spaces" && rights(data, req.user, r).role !== "none",
      "Нет доступа к чату",
      403,
    );
    const updates = all("chat")
      .filter(
        (m) =>
          m.space === r.id &&
          m.author !== req.user.id &&
          !(m.readBy ?? []).includes(req.user.id),
      )
      .map((m) => ({ ...m, readBy: [...(m.readBy ?? []), req.user.id] }));
    if (updates.length) commit(...updates);
    res.json({ ok: true, count: updates.length });
  });
  app.delete("/api/chat/:space/:id", (req, res) => {
    const r = target(req.params.space);
    check(r.kind === "spaces", "Пространство не найдено", 404);
    const scope = rights(data, req.user, r);
    const message = data.get(req.params.id);
    check(
      message?.kind === "chat" && message.space === r.id,
      "Сообщение не найдено",
      404,
    );
    const isAuthor = message.author === req.user.id;
    const canModerate =
      req.user.admin ||
      scope.role === "owner" ||
      (scope.role !== "none" && can(req.user, "chatDelete"));
    check(
      isAuthor || canModerate,
      "Нет прав на удаление этого сообщения",
      403,
    );
    record(req, "Удаление сообщения в чате", [remove(message)]);
    res.json({ ok: true });
  });
  app.post("/api/chat/:space/:id/react", (req, res) => {
    const r = target(req.params.space);
    check(
      r.kind === "spaces" && rights(data, req.user, r).role !== "none",
      "Нет доступа к чату",
      403,
    );
    const message = data.get(req.params.id);
    check(
      message?.kind === "chat" && message.space === r.id,
      "Сообщение не найдено",
      404,
    );
    const emoji = req.body?.emoji;
    check(
      typeof emoji === "string" && REACTION_EMOJIS.has(emoji),
      "Неизвестная реакция",
    );
    checkReactSpam(req.user.id);
    const current = { ...(message.reactions ?? {}) };
    const list = new Set(current[emoji] ?? []);
    if (list.has(req.user.id)) list.delete(req.user.id);
    else list.add(req.user.id);
    if (list.size) current[emoji] = [...list];
    else delete current[emoji];
    const next = { ...message, reactions: current };
    commit(next);
    res.json(next);
  });
  function byTime(a: Stored, b: Stored) {
    return a.created!.localeCompare(b.created!);
  }
  function notices(u: User) {
    return all("notices").filter(
      (n) =>
        n.owner === u.id &&
        ((!n.file && !n.space) ||
          rights(data, u, data.get(n.file || n.space!)).role !== "none"),
    );
  }
  app.get("/api/notifications", (req, res) =>
    res.json(notices(req.user).sort(byTime).reverse().slice(0, 100)),
  );
  app.post("/api/notifications/send", (req, res) => {
    check(
      req.user.admin,
      "Только администратор может отправлять уведомления",
      403,
    );
    const text = str(req.body?.text, 500);
    const targetIds: string[] = Array.isArray(req.body?.users)
      ? req.body.users.filter((id: unknown) => typeof id === "string")
      : [];
    const recipients = all("users").filter(
      (u) =>
        !u.disabled &&
        (!targetIds.length || targetIds.includes(u.id)),
    );
    check(recipients.length > 0, "Нет получателей");
    const created = recipients.map((u) => notice(u.id, "", text, ""));
    record(
      req,
      "Уведомление от администратора",
      created,
      targetIds.length ? `${recipients.length} польз.` : "всем",
    );
    res.status(201).json({ ok: true, count: created.length });
  });
  app.post("/api/notifications/read", (req, res) => {
    const rows = notices(req.user)
      .filter((n) => !n.read)
      .map((n) => ({ ...n, read: true }));
    if (rows.length) commit(...rows);
    res.json({ ok: true });
  });
}
