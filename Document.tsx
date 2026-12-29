import React, { useEffect, useRef, useState } from "react";
import { EditorState, type Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  keymap,
  placeholder,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import {
  acceptCompletion,
  autocompletion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { markdown } from "@codemirror/lang-markdown";
import { GFM } from "@lezer/markdown";
import { tags } from "@lezer/highlight";
import { syntaxHighlighting, HighlightStyle } from "@codemirror/language";
import {
  history,
  defaultKeymap,
  historyKeymap,
  undo,
  redo,
} from "@codemirror/commands";
import { searchKeymap, openSearchPanel } from "@codemirror/search";
import { tools, Description } from "./Markdown";
import {
  isHttpUrl,
  isLinkTarget,
  isWikiLink,
  parseWiki,
  resolveWiki,
  searchWikiFiles,
  useFileLinks,
} from "./fileLinks";
import { Button } from "./kit/components/button";
import { Input, Textarea } from "./kit/components/forms";
import { Comment } from "./kit/components/content";
import { Icon } from "./kit/components/icons";
import type { User, WorkspaceFile } from "./models";
import type { Peer, Thread } from "./collaboration";
import { connect, localPos, color, type Api } from "./documentSync";
import "./document.css";

const syntax = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.heading, fontWeight: "650" },
    { tag: tags.heading1, fontSize: "1.45em", letterSpacing: "-.025em" },
    { tag: tags.heading2, fontSize: "1.25em", letterSpacing: "-.015em" },
    { tag: tags.heading3, fontSize: "1.1em" },
    { tag: tags.strong, fontWeight: "700" },
    { tag: tags.emphasis, fontStyle: "italic" },
    { tag: tags.strikethrough, textDecoration: "line-through" },
    {
      tag: [tags.monospace, tags.literal],
      fontFamily: "var(--swk-font-mono)",
      color: "var(--swk-highlight-border)",
    },
    { tag: [tags.url, tags.link], color: "var(--swk-link-text)" },
    {
      tag: [tags.processingInstruction, tags.quote],
      color: "var(--swk-text-secondary)",
    },
  ]),
);
const phrases = EditorState.phrases.of({
  Find: "Найти",
  Replace: "Заменить",
  "Replace all": "Заменить всё",
  next: "Далее",
  previous: "Назад",
  all: "Все",
  "match case": "Регистр",
  "by word": "Слово целиком",
  regexp: "Рег. выражение",
  replace: "Заменить",
  "replace all": "Заменить всё",
  close: "Закрыть",
});
type Props = { file: WorkspaceFile; me: User; users: User[]; api: Api };
type Mode = "source" | "split" | "preview";
const wikiPattern = /\[\[([^\[\]\n]+)\]\]/g;
export default function Document({ file, me, users, api }: Props) {
  const links = useFileLinks();
  const linksRef = useRef(links);
  linksRef.current = links;
  const writable = file.role === "edit" || file.role === "owner";
  const commentable = writable || file.role === "comment";
  const [mode, setMode] = useState<Mode>(writable ? "source" : "preview"),
    [text, setText] = useState(""),
    [status, setStatus] = useState("Загрузка…"),
    [peers, setPeers] = useState<Peer[]>([]),
    [threads, setThreads] = useState<Thread[]>([]),
    [selection, setSelection] = useState(""),
    [drawer, setDrawer] = useState(false),
    [reply, setReply] = useState(""),
    [message, setMessage] = useState(""),
    [resolved, setResolved] = useState(false),
    [error, setError] = useState(""),
    [postError, setPostError] = useState(""),
    [saving, setSaving] = useState(false),
    [link, setLink] = useState(""),
    [url, setUrl] = useState(""),
    [title, setTitle] = useState("");
  const host = useRef<HTMLDivElement>(null),
    session = useRef<ReturnType<typeof connect> | null>(null),
    aside = useRef<HTMLElement>(null);
  const openCount = threads.filter((t) => !t.resolved).length;
  function showThread(id: string) {
    setDrawer(true);
    setReply(id);
    setResolved(false);
    requestAnimationFrame(() => {
      if (id)
        aside.current
          ?.querySelector('[data-id="' + id + '"]')
          ?.scrollIntoView({ block: "nearest" });
      aside.current?.querySelector("textarea")?.focus();
    });
  }
  useEffect(() => {
    const wikiDecorations = (view: EditorView) => {
      const ranges: Range<Decoration>[] = [];
      const current = linksRef.current;
      for (const { from, to } of view.visibleRanges) {
        const text = view.state.sliceDoc(from, to);
        wikiPattern.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = wikiPattern.exec(text))) {
          const parts = parseWiki(match[1]);
          const target = parts.target
            ? resolveWiki(parts.target, current.files, current.currentFile)
            : undefined;
          const start = from + match.index;
          ranges.push(
            Decoration.mark({
              class: target ? "cm-wikilink" : "cm-wikilink is-missing",
              attributes: {
                "data-wikilink": match[1],
                title: target
                  ? "Ctrl+клик — открыть «" + target.name + "»"
                  : "Файл не найден или недоступен",
              },
            }).range(start, start + match[0].length),
          );
        }
      }
      return Decoration.set(ranges, true);
    };
    const wikiPlugin = ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = wikiDecorations(view);
        }
        update(update: ViewUpdate) {
          if (update.docChanged || update.viewportChanged || update.selectionSet)
            this.decorations = wikiDecorations(update.view);
        }
      },
      { decorations: (value) => value.decorations },
    );
    const wikiCompletion = (
      context: CompletionContext,
    ): CompletionResult | null => {
      const before = context.state.sliceDoc(
        Math.max(0, context.pos - 120),
        context.pos,
      );
      const match = before.match(/\[\[([^\[\]\n|#]*)$/);
      if (!match) return null;
      const items = searchWikiFiles(
        match[1],
        linksRef.current.files,
        linksRef.current.currentFile,
      ).slice(0, 12);
      if (!items.length) return null;
      return {
        from: context.pos - match[1].length,
        filter: false,
        options: items.map((item) => ({
          label: item.name,
          detail: item.type === "doc" ? "Документ" : "Доска",
          apply: (view, _completion, from, to) => {
            const after = view.state.sliceDoc(to, to + 2);
            const insert = item.name + "]]";
            view.dispatch({
              changes: { from, to: after === "]]" ? to + 2 : to, insert },
              selection: { anchor: from + insert.length },
              userEvent: "input.complete",
            });
            view.focus();
          },
          type: item.type === "doc" ? "text" : "property",
        })),
      };
    };
    const connection = connect(
      host.current!,
      "documents/" + file.id,
      api,
      me.id,
      [
        EditorState.readOnly.of(!writable),
        EditorView.editable.of(writable),
        EditorView.contentAttributes.of({
          "aria-label": "Markdown документа",
          spellcheck: "true",
        }),
        EditorView.lineWrapping,
        history(),
        markdown({ extensions: GFM }),
        syntax,
        phrases,
        placeholder(
          writable ? "Начните писать в Markdown…" : "Пустой документ",
        ),
        autocompletion({ override: [wikiCompletion] }),
        wikiPlugin,
        EditorView.domEventHandlers({
          mousedown(event) {
            if (!(event.target instanceof Element)) return false;
            const el = event.target.closest(".cm-wikilink");
            if (!el) return false;
            if (
              !(
                event.ctrlKey ||
                event.metaKey ||
                (!writable && event.button === 0)
              )
            )
              return false;
            const parts = parseWiki(el.getAttribute("data-wikilink") || "");
            const target = parts.target
              ? resolveWiki(
                  parts.target,
                  linksRef.current.files,
                  linksRef.current.currentFile,
                )
              : undefined;
            if (!target) return false;
            event.preventDefault();
            linksRef.current.openFile(target);
            return true;
          },
        }),
        EditorState.changeFilter.of((tr) => {
          if (tr.newDoc.length <= 250000) return true;
          setPostError("В документе может быть до 250 000 символов.");
          return false;
        }),
        keymap.of([
          { key: "Tab", run: acceptCompletion },
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
        ]),
      ],
      {
        text: setText,
        status: setStatus,
        selection: setSelection,
        peers: setPeers,
        threads: setThreads,
        error: setError,
      },
    );
    session.current = connection;
    return () => connection.close();
  }, [file.id, writable, me.id, api]);
  function insert(before: string, after = "", hint = "Текст") {
    const view = session.current?.view;
    if (!view || !writable) return;
    const state = view.state;
    let { from, to } = state.selection.main;
    const selected = state.sliceDoc(from, to);
    if (before === "link" || before === "image") {
      setLink(before);
      setUrl("");
      setTitle(selected);
      return;
    }
    let body = before === "![" || before === "[" ? hint : selected || hint;
    if (!after && before.endsWith(" ")) {
      from = state.doc.lineAt(from).from;
      body = state.sliceDoc(from, to);
      let i = 1;
      body = body.replace(
        /\n/g,
        () => "\n" + (before === "1. " ? ++i + ". " : before),
      );
    }
    if (
      before &&
      before === after &&
      state.sliceDoc(Math.max(0, from - before.length), from) === before &&
      state.sliceDoc(to, to + after.length) === after
    ) {
      from -= before.length;
      to += after.length;
      before = "";
      after = "";
    }
    const anchor = from + before.length;
    view.dispatch({
      changes: { from, to, insert: before + body + after },
      selection: { anchor, head: anchor + body.length },
      scrollIntoView: true,
    });
    view.focus();
  }
  function applyLink() {
    const raw = url.trim();
    if (!(link === "image" ? isHttpUrl(raw) : isLinkTarget(raw))) return;
    if (link !== "image" && isWikiLink(raw)) {
      const view = session.current?.view;
      if (!view || !writable) return;
      const inner = raw.slice(2, -2).trim();
      const target = inner.split("|")[0].trim();
      const wiki =
        "[[" +
        (title.trim() ? target + "|" + title.trim() : inner) +
        "]]";
      const { from, to } = view.state.selection.main;
      view.dispatch({
        changes: { from, to, insert: wiki },
        selection: { anchor: from + wiki.length },
        scrollIntoView: true,
      });
      view.focus();
      setLink("");
      return;
    }
    insert(
      link === "image" ? "![" : "[",
      "](<" + raw.replaceAll(">", "%3E").replaceAll("<", "%3C") + ">)",
      title.replaceAll("]", "\\]") || (link === "image" ? "Изображение" : raw),
    );
    setLink("");
  }
  function jump(thread: Thread) {
    const view = session.current?.view;
    if (!view) return;
    const anchor = localPos(view.state, thread.from),
      head = Math.max(anchor, localPos(view.state, thread.to, -1));
    if (mode === "preview") setMode("source");
    if (window.innerWidth <= 820) setDrawer(false);
    view.dispatch({ selection: { anchor, head }, scrollIntoView: true });
    requestAnimationFrame(() => view.focus());
  }
  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([text], { type: "text/markdown;charset=utf-8" }),
    );
    a.download = file.name.replace(/\.md$/i, "") + ".md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function post(target?: Thread) {
    const s = session.current;
    if (!s?.view || saving) return;
    setSaving(true);
    setPostError("");
    const { from, to } = s.view.state.selection.main;
    try {
      const changed = await s.comment(
        target
          ? { thread: target.id, resolved: !target.resolved }
          : reply
            ? { thread: reply, text: message }
            : { from, to, text: message },
      );
      setThreads((list) =>
        list.some((t) => t.id === changed.id)
          ? list.map((t) => (t.id === changed.id ? changed : t))
          : [...list, changed],
      );
      if (!target) {
        setReply("");
        setMessage("");
        setResolved(false);
      } else if (reply === target.id) setReply("");
    } catch (e) {
      setPostError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  const action = (
    icon: string,
    label: string,
    click: () => void,
    selected = false,
  ) => (
    <Button
      size="small"
      variant="ghost"
      key={icon}
      icon={icon}
      ariaLabel={label}
      title={label}
      selected={selected}
      onClick={click}
    />
  );
  const people = Array.from(new Map(peers.map((p) => [p.author, p])).values());
  const current = threads.find((t) => t.id === reply);
  const list = threads.filter((t) => t.resolved === resolved);
  return (
    <section className="documentPage" aria-label="Документ">
      <div className="doc-bar">
        {writable && mode !== "preview" ? (
          <div
            className="doc-format"
            role="toolbar"
            aria-label="Форматирование Markdown"
          >
            <div>
              {action("undo", "Отменить", () => {
                const v = session.current?.view;
                if (v) undo(v);
              })}
              {action("redo", "Повторить", () => {
                const v = session.current?.view;
                if (v) redo(v);
              })}
            </div>
            {tools.map((group) => (
              <div key={group[0][0]}>
                {group.map(([i, label, b, a, h]) =>
                  action(i, label, () => insert(b, a, h)),
                )}
              </div>
            ))}
          </div>
        ) : (
          <span className="doc-read">
            {writable
              ? "Предпросмотр"
              : commentable
                ? "Комментирование"
                : "Только чтение"}
          </span>
        )}
        <div className="doc-modes">
          {action(
            "edit_note",
            writable ? "Редактировать Markdown" : "Исходный текст",
            () => setMode("source"),
            mode === "source",
          )}
          <span className="doc-split-toggle">
            {action(
              "vertical_split",
              "Текст и предпросмотр",
              () => setMode("split"),
              mode === "split",
            )}
          </span>
          {action(
            "menu_book",
            "Предпросмотр",
            () => setMode("preview"),
            mode === "preview",
          )}
          <Button
            size="small"
            variant="ghost"
            selected={drawer}
            icon="forum"
            ariaLabel="Комментарии"
            title="Комментарии"
            onClick={() => setDrawer(!drawer)}
          >
            {openCount || null}
          </Button>
        </div>
      </div>
      {link && mode !== "preview" && (
        <form
          className="doc-link"
          onSubmit={(e) => {
            e.preventDefault();
            applyLink();
          }}
        >
          <Input
            autoFocus
            value={url}
            placeholder={
              link === "image" ? "https://…" : "https://… или [[Документ]]"
            }
            onChange={setUrl}
          />
          <Input
            value={title}
            placeholder={
              link === "image" ? "Описание изображения" : "Текст ссылки"
            }
            onChange={setTitle}
          />
          <Button
            type="submit"
            disabled={
              link === "image" ? !isHttpUrl(url) : !isLinkTarget(url)
            }
          >
            Вставить
          </Button>
          {action("close", "Отмена", () => setLink(""))}
        </form>
      )}
      {(error || postError) && (
        <div className="doc-error" role="alert">
          {error || postError}
          {postError &&
            action("close", "Закрыть ошибку", () => setPostError(""))}
        </div>
      )}
      <div className="doc-area">
        <div className={"doc-content doc-mode-" + mode}>
          <div
            className="doc-source"
            onKeyDownCapture={(e) => {
              if (!(e.ctrlKey || e.metaKey)) return;
              if (e.code === "KeyM" && e.altKey && commentable) {
                e.preventDefault();
                showThread("");
                return;
              }
              if (!writable) return;
              const tool =
                e.code === "KeyB"
                  ? tools[0][0]
                  : e.code === "KeyI"
                    ? tools[0][1]
                    : e.code === "KeyK"
                      ? tools[1][0]
                      : null;
              if (tool) {
                e.preventDefault();
                e.stopPropagation();
                insert(tool[2], tool[3]);
              }
            }}
            onClick={(e) => {
              const id = (e.target as Element).closest<HTMLElement>(
                "[data-thread]",
              )?.dataset.thread;
              if (id) showThread(id);
              if (e.target === e.currentTarget) session.current?.view?.focus();
            }}
          >
            <div className="doc-paper">
              <h1>{file.name}</h1>
              <div className="doc-input" ref={host} />
            </div>
          </div>
          {mode !== "source" && (
            <div className="doc-preview">
              <div className="doc-paper">
                <h1>{file.name}</h1>
                <Description text={text || "Документ пока пуст"} />
              </div>
            </div>
          )}
        </div>
        {drawer && (
          <aside
            ref={aside}
            className="doc-notes"
            aria-label="Комментарии к документу"
          >
            <div className="doc-note-head">
              <b>Комментарии</b>
              {action(
                "task_alt",
                resolved ? "Показать открытые" : "Показать закрытые",
                () => {
                  setResolved(!resolved);
                  setReply("");
                },
                resolved,
              )}
              {action("close", "Закрыть комментарии", () => setDrawer(false))}
            </div>
            <div className="doc-note-list">
              {resolved && <b>Закрытые обсуждения</b>}
              {!list.length && (
                <p>
                  {resolved
                    ? "Нет закрытых обсуждений"
                    : commentable
                      ? "Выделите фрагмент в редакторе или оставьте комментарий ко всему документу."
                      : "Нет комментариев"}
                </p>
              )}
              {list.map((t) => (
                <div className="doc-thread" key={t.id} data-id={t.id}>
                  <button
                    type="button"
                    className="doc-quote"
                    onClick={() => jump(t)}
                  >
                    {t.quote || "К документу"}
                  </button>
                  {t.replies.map((r) => (
                    <Comment
                      key={r.created + r.author}
                      author={
                        users.find((u) => u.id === r.author)?.login ||
                        "Участник"
                      }
                      meta={new Date(r.created).toLocaleString("ru", {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    >
                      {r.text}
                    </Comment>
                  ))}
                  {commentable && (
                    <div className="doc-thread-actions">
                      {!t.resolved && (
                        <Button
                          size="small"
                          variant="ghost"
                          icon="reply"
                          onClick={() => showThread(t.id)}
                        >
                          Ответить
                        </Button>
                      )}
                      <Button
                        size="small"
                        variant="ghost"
                        disabled={saving}
                        icon={t.resolved ? "refresh" : "check"}
                        onClick={() => post(t)}
                      >
                        {t.resolved ? "Открыть" : "Закрыть"}
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
            {commentable && (
              <form
                className="doc-compose"
                onSubmit={(e) => {
                  e.preventDefault();
                  void post();
                }}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing &&
                    e.target instanceof HTMLTextAreaElement
                  ) {
                    e.preventDefault();
                    void post();
                  }
                }}
              >
                {current ? (
                  <div className="doc-note-head">
                    <b>Ответ в обсуждении</b>
                    {action("close", "Отменить ответ", () => setReply(""))}
                  </div>
                ) : (
                  selection && <div className="doc-quote">{selection}</div>
                )}
                <div className="doc-compose-box">
                  <Textarea
                    rows={Math.min(4, Math.max(1, message.split("\n").length))}
                    value={message}
                    maxLength={4000}
                    onChange={setMessage}
                    placeholder={current ? "Ответить…" : "Комментарий…"}
                  />
                  <Button
                    type="submit"
                    variant="ghost"
                    icon="send"
                    ariaLabel="Отправить комментарий"
                    disabled={saving || !message.trim() || status !== "Сохранено"}
                  />
                </div>
              </form>
            )}
          </aside>
        )}
      </div>
      <div className="doc-status">
        <Icon
          name={
            error
              ? "sync_problem"
              : status === "Сохранено"
                ? "cloud_done"
                : "sync"
          }
          size={16}
        />
        <span>{status}</span>
        <div className="doc-online">
          {people.map((p) => (
            <span
              key={p.author}
              style={{ color: color(p.author) }}
              title={p.login}
            >
              {p.login}
            </span>
          ))}
        </div>
        <span className="doc-count">
          Слов {text.match(/\S+/g)?.length || 0} · Символов {text.length}
        </span>
        {mode !== "preview" &&
          action("search", "Поиск в документе", () => {
            const v = session.current?.view;
            if (v) openSearchPanel(v);
          })}
        {commentable &&
          action("add_comment", "Добавить комментарий (Ctrl+Alt+M)", () =>
            showThread(""),
          )}
        {action("download", "Скачать Markdown", download)}
      </div>
    </section>
  );
}
