import {
  collab,
  sendableUpdates,
  getSyncedVersion,
  receiveUpdates,
} from "@codemirror/collab";
import {
  ChangeSet,
  EditorState,
  StateEffect,
  StateField,
  type Extension,
  type Range,
  Transaction,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import type { Peer, Thread } from "./collaboration";

export type Api = (
  path: string,
  body?: unknown,
  method?: string,
) => Promise<any>;
type Snapshot = {
  text: string;
  version: number;
  revision: string;
  threads: Thread[];
};
type SyncResponse = Snapshot & {
  peers: Peer[];
  updates: { changes: unknown; clientID: string }[];
  reset?: boolean;
};
const tones = [
  "link-text",
  "warning-border",
  "positive-border",
  "danger-top",
  "primary-top",
];
export function color(id: string) {
  const n = Array.from(id).reduce((s, c) => s + c.charCodeAt(0), 0);
  return "var(--swk-" + tones[n % tones.length] + ")";
}
class Cursor extends WidgetType {
  login: string;
  tone: string;
  constructor(peer: Peer) {
    super();
    this.login = peer.login;
    this.tone = color(peer.author);
  }
  eq(other: Cursor) {
    return other.login === this.login && other.tone === this.tone;
  }
  toDOM() {
    const node = document.createElement("span");
    node.className = "doc-caret";
    node.style.setProperty("--peer", this.tone);
    const tag = document.createElement("span");
    tag.textContent = this.login;
    node.appendChild(tag);
    return node;
  }
}
const decorate = StateEffect.define<DecorationSet>();
const annotations = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects)
      if (effect.is(decorate)) return effect.value;
    return value.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

export function localPos(state: EditorState, point: number, assoc = 1) {
  for (const delta of sendableUpdates(state))
    point = delta.changes.mapPos(point, assoc);
  return point;
}
function draw(state: EditorState, peers: Peer[], threads: Thread[]) {
  const ranges: Range<Decoration>[] = [];
  for (const t of threads) {
    if (t.resolved) continue;
    const from = localPos(state, t.from),
      to = localPos(state, t.to, -1);
    if (from < to)
      ranges.push(
        Decoration.mark({
          class: "doc-highlight",
          attributes: { "data-thread": t.id },
        }).range(from, to),
      );
  }
  for (const p of peers) {
    const from = localPos(state, p.anchor),
      to = localPos(state, p.head);
    if (from !== to)
      ranges.push(
        Decoration.mark({
          class: "doc-selection",
          attributes: { style: "--peer:" + color(p.author) },
        }).range(Math.min(from, to), Math.max(from, to)),
      );
    ranges.push(
      Decoration.widget({ widget: new Cursor(p), side: 1 }).range(to),
    );
  }
  return Decoration.set(ranges, true);
}
type Hooks = {
  text: (value: string) => void;
  status: (value: string) => void;
  peers: (value: Peer[]) => void;
  threads: (value: Thread[]) => void;
  selection: (value: string) => void;
  error: (message: string) => void;
};
export function connect(
  parent: HTMLElement,
  path: string,
  api: Api,
  author: string,
  extensions: Extension[],
  hooks: Hooks,
) {
  const client = Array.from(crypto.getRandomValues(new Uint32Array(4)), (x) =>
    x.toString(16),
  ).join("");
  let view: EditorView | undefined;
  let revision = "",
    threads: Thread[] = [],
    lastPresence = "",
    stopped = false,
    busy = false;
  let timer: number | undefined,
    failures = 0;
  function schedule(ms: number) {
    window.clearTimeout(timer);
    timer = window.setTimeout(sync, ms);
  }
  function setup(doc: Snapshot) {
    revision = doc.revision;
    threads = doc.threads;
    hooks.threads(threads);
    hooks.text(doc.text);
    hooks.selection("");
    hooks.error("");
    hooks.status("Сохранено");
    const state = EditorState.create({
      doc: doc.text,
      extensions: [
        ...extensions,
        annotations,
        collab({ startVersion: doc.version, clientID: author + "/" + client }),
        EditorView.updateListener.of((u) => {
          if (stopped) return;
          if (u.selectionSet || u.docChanged) {
            const { from, to } = u.state.selection.main;
            hooks.selection(u.state.sliceDoc(from, Math.min(to, from + 180)));
            if (u.docChanged) hooks.text(u.state.doc.toString());
            if (!u.transactions.some((t) => t.annotation(Transaction.remote))) {
              if (sendableUpdates(u.state).length) hooks.status("Сохранение…");
              if (!busy) schedule(75);
            }
          }
        }),
      ],
    });
    if (view) view.setState(state);
    else view = new EditorView({ parent, state });
    view.dispatch({ effects: decorate.of(draw(view.state, [], threads)) });
    lastPresence = "";
    schedule(0);
  }
  let detached: EditorState | undefined;
  function state() {
    return detached ?? view?.state;
  }
  function pending() {
    const s = state();
    return !!s && !!sendableUpdates(s).length;
  }
  async function sync() {
    if (busy) return;
    busy = true;
    let delay = 450;
    const leaving = stopped;
    try {
      const current = state();
      if (!current) {
        const doc = await api(path);
        if (!stopped) setup(doc);
        return;
      }
      const { anchor, head } = current.selection.main;
      const batch = sendableUpdates(current).slice(0, 100);
      const response: SyncResponse = await api(path + "/sync", {
        client,
        revision,
        anchor,
        head,
        version: getSyncedVersion(current),
        leave: stopped,
        updates: batch.map((d) => d.changes.toJSON()),
      });
      if (response.reset) {
        if (pending())
          throw Error(
            "Версия устарела. Скачайте свои изменения перед перезагрузкой.",
          );
        if (!stopped) setup(response);
        return;
      }
      if (response.updates.length) {
        const tr = receiveUpdates(
          state()!,
          response.updates.map((u) => ({
            ...u,
            changes: ChangeSet.fromJSON(u.changes),
          })),
        );
        if (detached) detached = tr.state;
        else view!.dispatch(tr);
      }
      failures = 0;
      if (stopped) return;
      hooks.error("");
      hooks.status(pending() ? "Сохранение…" : "Сохранено");
      revision = response.revision;
      if (response.threads) {
        threads = response.threads;
        hooks.threads(threads);
      }
      const presence = JSON.stringify(response.peers);
      if (response.threads || presence !== lastPresence) {
        if (presence !== lastPresence) hooks.peers(response.peers);
        lastPresence = presence;
        view!.dispatch({
          effects: decorate.of(draw(view!.state, response.peers, threads)),
        });
      }
      if (document.hidden) delay = 3000;
    } catch (e) {
      failures++;
      delay = Math.min(10000, 500 * 2 ** failures);
      if (!stopped) {
        hooks.status("Нет синхронизации");
        hooks.error(
          e instanceof Error ? e.message : "Не удалось сохранить документ",
        );
      }
    } finally {
      busy = false;
      if (stopped && !leaving && detached) schedule(0);
      else if (!stopped || (pending() && failures < 5))
        schedule(pending() && !failures ? 0 : delay);
    }
  }
  const warn = (e: BeforeUnloadEvent) => {
    if (pending()) {
      e.preventDefault();
      e.returnValue = true;
    }
  };
  window.addEventListener("beforeunload", warn);
  void sync();
  return {
    get view() {
      return view;
    },
    async comment(data: object) {
      if (!view || pending())
        throw Error("Дождитесь сохранения правок и повторите.");
      const result = await api(path + "/comments", {
        ...data,
        version: getSyncedVersion(view.state),
      });
      if (!stopped) schedule(0);
      return result as Thread;
    },
    close() {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener("beforeunload", warn);
      detached = view?.state;
      view?.destroy();
      // Keep reconciling outstanding changes even when the user has switched tabs.
      if (detached) void sync();
    },
  };
}
