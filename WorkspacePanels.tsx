import { useState, useEffect, useRef } from "react";
import type {
  AccessMember,
  Role,
  Space,
  WorkspaceFile,
  ChatMessage,
  Notice,
  User,
} from "./models";
import { Textarea, Search } from "./kit/components/forms";
import { can, canAt } from "./permissions";
import { Alert, Badge } from "./kit/components/data-feedback";
import { Button, ButtonGroup } from "./kit/components/button";
import { Modal } from "./kit/components/overlays";
import { Icon } from "./kit/components/icons";

export type Api = (
  path: string,
  body?: unknown,
  method?: string,
) => Promise<any>;
const time = (value: string) =>
  new Date(value).toLocaleTimeString("ru", {
    hour: "2-digit",
    minute: "2-digit",
  });
const date = (value: string) =>
  new Date(value).toLocaleDateString("ru", { day: "numeric", month: "short" });
const initials = (login: string) =>
  login
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p.charAt(0))
    .join("")
    .toUpperCase();

export const roles: Record<Role, string> = {
  none: "Нет доступа",
  view: "Просмотр",
  comment: "Комментарии",
  edit: "Редактирование",
  owner: "Владелец",
};
const accessChoices = [
  ["view", "visibility", "Открывать и читать"],
  ["comment", "chat_bubble_outline", "Читать и оставлять комментарии"],
  ["edit", "edit", "Изменять содержимое и комментировать"],
  ["none", "block", "Запретить доступ, включая унаследованный"],
] as const;

export function AccessPanel({
  target,
  api,
  refresh,
  close,
}: {
  target: Space | WorkspaceFile;
  api: Api;
  refresh: () => Promise<unknown>;
  close: () => void;
}) {
  const [members, setMembers] = useState<AccessMember[]>();
  const [query, search] = useState("");
  const [chosen, pick] = useState<AccessMember>();
  const [choice, choose] = useState<Role | null>(null);
  const [busy, working] = useState(false);
  const [error, fail] = useState("");
  const [saved, report] = useState("");
  const path = "access/" + target.id;
  const inherit =
    "type" in target ? "Из папки или пространства" : "Из настроек аккаунта";
  useEffect(() => {
    let alive = true;
    api(path)
      .then((list) => {
        if (alive) setMembers(list);
      })
      .catch((e) => {
        if (alive) fail(e.message);
      });
    return () => {
      alive = false;
    };
  }, [path, api]);
  const rows = members
    ?.filter((u) =>
      u.login.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
    )
    .sort(
      (a, b) =>
        Number(b.role !== "none" || !!b.override) -
          Number(a.role !== "none" || !!a.override) ||
        a.login.localeCompare(b.login, "ru"),
    );
  async function save() {
    if (!chosen || busy) return;
    working(true);
    fail("");
    try {
      const list: AccessMember[] = await api(path, {
        ...(chosen.id ? { user: chosen.id } : { login: chosen.login }),
        role: choice,
      });
      const result = list.find(
        (u) =>
          (chosen.id && u.id === chosen.id) ||
          u.login.toLowerCase() === chosen.login.toLowerCase(),
      );
      setMembers(list);
      report(
        chosen.login +
          " · " +
          (result ? roles[result.role] : "Права обновлены"),
      );
      pick(undefined);
      search("");
      await refresh();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      working(false);
    }
  }
  return (
    <Modal
      open
      onClose={close}
      title={"Доступ · " + target.name}
      className="ws-modal"
    >
      <div className="ws-access">
        {!chosen ? (
          <>
            <p>
              {"type" in target
                ? target.type === "folder"
                  ? "Права папки действуют и на вложенные файлы, если у них нет своих правил."
                  : "Здесь можно открыть только этот файл или изменить унаследованные права."
                : "Права пространства действуют на чат и все файлы без отдельных правил."}
            </p>
            <Search
              placeholder="Найти по логину и пригласить"
              value={query}
              onChange={(q) => {
                search(q);
                report("");
              }}
            />
            {saved && (
              <p role="status">
                <Icon name="check_circle" /> {saved}
              </p>
            )}
            <div className="ws-members">
              {!members && !error && <p>Загрузка…</p>}
              {rows?.length === 0 && !query.trim() && <p>Никого не найдено</p>}
              {query.trim() &&
                members &&
                !members.some(
                  (u) => u.login.toLowerCase() === query.trim().toLowerCase(),
                ) && (
                  <button
                    type="button"
                    className="ws-member"
                    onClick={() => {
                      pick({
                        id: "",
                        login: query.trim(),
                        admin: false,
                        role: "none",
                        override: null,
                      });
                      choose("view");
                      fail("");
                      report("");
                    }}
                  >
                    <span className="ws-initial">{initials(query.trim())}</span>
                    <span className="ws-label">
                      {query.trim()}
                      <small>Пригласить по точному логину</small>
                    </span>
                    <span>Пригласить</span>
                    <Icon name="chevron_right" />
                  </button>
                )}
              {rows?.map((u) => (
                <button
                  type="button"
                  className="ws-member"
                  key={u.id}
                  disabled={u.role === "owner"}
                  onClick={() => {
                    pick(u);
                    choose(u.override ?? (u.role === "none" ? "view" : null));
                    fail("");
                    report("");
                  }}
                >
                  <span className="ws-initial">{initials(u.login)}</span>
                  <span className="ws-label">
                    {u.login}
                    {u.role !== "owner" && (
                      <small>
                        {u.override ? "Отдельное правило" : inherit}
                      </small>
                    )}
                  </span>
                  <span>
                    {u.admin
                      ? "Администратор"
                      : u.role === "none" && !u.override
                        ? "Пригласить"
                        : roles[u.role]}
                  </span>
                  {u.role !== "owner" ? (
                    <Icon name="chevron_right" />
                  ) : (
                    <Icon name="lock" />
                  )}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="ws-line">
              <Button
                variant="ghost"
                icon="arrow_back"
                ariaLabel="К списку участников"
                onClick={() => {
                  pick(undefined);
                  fail("");
                }}
              />
              <strong className="ws-label">{chosen.login}</strong>
              <span>{roles[chosen.role]}</span>
            </div>
            <div className="ws-members">
              {(
                [[null, "account_tree", inherit], ...accessChoices] as const
              ).map(([role, icon, details]) => (
                <button
                  type="button"
                  className="ws-member"
                  key={role ?? "inherit"}
                  aria-pressed={choice === role}
                  onClick={() => choose(role)}
                >
                  <Icon name={icon} size={19} />
                  <span className="ws-label">
                    {role ? roles[role] : "Наследовать"}
                    <small>{details}</small>
                  </span>
                  {choice === role && <Icon name="check" />}
                </button>
              ))}
            </div>
            <Button
              variant="primary"
              icon="check"
              loading={busy}
              disabled={chosen.override === choice}
              onClick={save}
            >
              {chosen.role === "none" && choice && choice !== "none"
                ? "Пригласить"
                : "Сохранить права"}
            </Button>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

const REACTIONS = ["❤️", "👍", "👎", "🖕", "🦄"] as const;

const DEFAULT_CHAT_HEIGHT = 260;
const MIN_CHAT_HEIGHT = 150;
const maxChatHeight = () => Math.max(MIN_CHAT_HEIGHT, Math.round(innerHeight * 0.72));
const clampChatHeight = (h: number) =>
  Math.max(MIN_CHAT_HEIGHT, Math.min(maxChatHeight(), Math.round(h)));
function getChatHeight() {
  const saved = Number(localStorage.chatHeight);
  return Number.isFinite(saved) && saved >= MIN_CHAT_HEIGHT
    ? clampChatHeight(saved)
    : DEFAULT_CHAT_HEIGHT;
}

export function Chat({
  space,
  users,
  api,
  me,
}: {
  space: Space;
  users: User[];
  api: Api;
  me: User;
}) {
  const [messages, display] = useState<ChatMessage[]>();
  const [text, change] = useState("");
  const [expanded, toggle] = useState(localStorage.chatHidden !== "1");
  const [chatHeight, setChatHeight] = useState(getChatHeight);
  const [resizingChat, setResizingChat] = useState(false);
  const [busy, working] = useState(false);
  const [cooldown, setCooldown] = useState(false);
  const [error, fail] = useState("");
  const [offline, setOffline] = useState("");
  const [ctx, setCtx] = useState<{
    id: string;
    author: string;
    x: number;
    y: number;
    text: string;
  }>();
  const scroller = useRef<HTMLDivElement>(null);
  const ctxRef = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const path = "chat/" + space.id;
  const sequence = useRef(0);
  useEffect(() => {
    if (!ctx) return;
    const close = () => setCtx(undefined);
    const onDown = (e: Event) => {
      if (!ctxRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
    };
  }, [ctx]);
  useEffect(() => {
    if (!expanded) return;
    follow.current = true;
    let alive = true;
    const load = async () => {
      if (document.hidden) return;
      const ticket = ++sequence.current;
      try {
        const list: ChatMessage[] = await api(path);
        if (alive && ticket === sequence.current) {
          display(list);
          setOffline("");
          if (
            list.some(
              (m) =>
                m.author !== me.id && !(m.readBy ?? []).includes(me.id),
            )
          ) {
            void api(path + "/read", {}).catch(() => {});
          }
        }
      } catch (e) {
        if (alive) setOffline((e as Error).message);
      }
    };
    load();
    const id = setInterval(load, 2500);
    document.addEventListener("visibilitychange", load);
    return () => {
      alive = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", load);
    };
  }, [path, expanded, api]);
  useEffect(() => {
    const el = scroller.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [messages, expanded]);
  async function send() {
    if (!text.trim() || busy || cooldown) return;
    working(true);
    fail("");
    try {
      await api(path, { text: text.trim() });
      change((current) => (current === text ? "" : current));
      setCooldown(true);
      setTimeout(() => setCooldown(false), 1200);
      follow.current = true;
      const ticket = ++sequence.current;
      const next = await api(path);
      if (sequence.current === ticket) display(next);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      working(false);
    }
  }
  async function toggleReaction(id: string, emoji: string) {
    setCtx(undefined);
    fail("");
    try {
      const updated: ChatMessage = await api(path + "/" + id + "/react", {
        emoji,
      });
      display((current) =>
        current?.map((m) => (m.id === id ? updated : m)),
      );
    } catch (e) {
      fail((e as Error).message);
    }
  }
  async function removeMessage(id: string) {
    if (busy) return;
    fail("");
    try {
      await api(path + "/" + id, undefined, "DELETE");
      display((current) => current?.filter((m) => m.id !== id));
    } catch (e) {
      fail((e as Error).message);
    }
  }
  function startChatResize(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !expanded) return;
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = chatHeight;
    setResizingChat(true);
    let current = startHeight;
    const move = (ev: PointerEvent) => {
      current = clampChatHeight(startHeight + (startY - ev.clientY));
      setChatHeight(current);
    };
    const up = () => {
      setResizingChat(false);
      localStorage.chatHeight = String(current);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }
  return (
    <section
      className={
        "ws-chat" +
        (expanded ? " is-open" : "") +
        (resizingChat ? " is-resizing" : "")
      }
      style={
        expanded
          ? ({ "--ws-chat-h": chatHeight + "px" } as React.CSSProperties)
          : undefined
      }
    >
      {expanded && (
        <div
          className="ws-chat-resizer"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Изменить высоту чата"
          title="Потяните вверх или вниз, чтобы изменить высоту (двойной клик - сброс)"
          onPointerDown={startChatResize}
          onDoubleClick={() => {
            setChatHeight(DEFAULT_CHAT_HEIGHT);
            localStorage.chatHeight = String(DEFAULT_CHAT_HEIGHT);
          }}
        />
      )}
      <button
        type="button"
        className="ws-chat-head"
        aria-expanded={expanded}
        onClick={() => {
          localStorage.chatHidden = expanded ? "1" : "0";
          toggle(!expanded);
        }}
      >
        <Icon name="forum" size={17} />
        <span className="ws-label">Чат пространства</span>
        <Icon name={expanded ? "expand_more" : "expand_less"} />
      </button>
      {expanded && (
        <>
          <div
            ref={scroller}
            className="ws-messages"
            role="log"
            aria-label="Чат пространства"
            onScroll={(e) => {
              const el = e.currentTarget;
              follow.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 30;
            }}
          >
            {!messages && !offline && <div>Загрузка…</div>}
            {messages?.length === 0 && <div>Сообщений пока нет</div>}
            {messages?.map((m, index) => {
              const name =
                users.find((u) => u.id === m.author)?.login || "Пользователь";
              const own = me.id === m.author;
              const prev = messages[index - 1];
              const sameDate = prev && date(prev.created) === date(m.created);
              const grouped =
                sameDate &&
                prev.author === m.author &&
                new Date(m.created).getTime() -
                  new Date(prev.created).getTime() <
                  5 * 60 * 1000;
              return (
                <div
                  key={m.id}
                  className={
                    "ws-msg-row" +
                    (own ? " is-own" : " is-other") +
                    (grouped ? " is-grouped" : "")
                  }
                >
                  {!sameDate &&
                    date(m.created) !== date(new Date().toISOString()) && (
                      <div className="ws-date">{date(m.created)}</div>
                    )}
                  <div className="ws-bubble-wrap">
                    <div
                      className="ws-bubble"
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setCtx({
                          id: m.id,
                          author: m.author,
                          x: Math.max(8, Math.min(e.clientX, innerWidth - 230)),
                          y: Math.max(8, Math.min(e.clientY, innerHeight - 130)),
                          text: m.text,
                        });
                      }}
                    >
                      {!own && !grouped && (
                        <strong className="ws-bubble-author">{name}</strong>
                      )}
                      <p>
                        {m.text}
                        <span className="ws-bubble-meta">
                          <time
                            className="ws-bubble-time"
                            title={new Date(m.created).toLocaleString("ru")}
                          >
                            {time(m.created)}
                          </time>
                          {own && (() => {
                            const readers = (m.readBy ?? []).filter(
                              (uid) => uid !== me.id,
                            );
                            const isRead = readers.length > 0;
                            const label = isRead
                              ? "Прочитали: " +
                                readers
                                  .map(
                                    (uid) =>
                                      users.find((u) => u.id === uid)?.login ||
                                      "Пользователь",
                                  )
                                  .join(", ")
                              : "Доставлено";
                            return (
                              <span
                                className={
                                  "ws-read-check" + (isRead ? " is-read" : "")
                                }
                                title={label}
                                aria-label={label}
                              >
                                {isRead ? (
                                  <svg
                                    width="14"
                                    height="11"
                                    viewBox="0 0 16 12"
                                    fill="none"
                                    aria-hidden="true"
                                  >
                                    <path
                                      d="M1.2 6.4L4.4 9.6L10.4 2.4"
                                      stroke="currentColor"
                                      strokeWidth="1.5"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                    />
                                    <path
                                      d="M5.6 6.4L8.8 9.6L14.8 2.4"
                                      stroke="currentColor"
                                      strokeWidth="1.5"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                    />
                                  </svg>
                                ) : (
                                  <svg
                                    width="12"
                                    height="11"
                                    viewBox="0 0 13 12"
                                    fill="none"
                                    aria-hidden="true"
                                  >
                                    <path
                                      d="M1.5 6.4L4.7 9.6L10.8 2.4"
                                      stroke="currentColor"
                                      strokeWidth="1.5"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                    />
                                  </svg>
                                )}
                              </span>
                            );
                          })()}
                        </span>
                      </p>
                      {m.reactions && Object.keys(m.reactions).length > 0 && (
                        <div className="ws-reactions">
                          {Object.entries(m.reactions).map(([emoji, list]) => {
                            const mineReact = list.includes(me.id);
                            return (
                              <button
                                key={emoji}
                                type="button"
                                className={
                                  "ws-react-chip" +
                                  (mineReact ? " is-mine" : "")
                                }
                                onClick={() => toggleReaction(m.id, emoji)}
                                title={list
                                  .map(
                                    (uid) =>
                                      users.find((u) => u.id === uid)?.login ||
                                      "Пользователь",
                                  )
                                  .join(", ")}
                              >
                                <span className="ws-react-emoji">{emoji}</span>
                                <span className="ws-react-count">
                                  {list.length}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {ctx && (
            <div
              className="ws-chat-ctx"
              ref={ctxRef}
              style={{ left: ctx.x, top: ctx.y }}
            >
              <div className="ws-react-bar">
                {REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="ws-react-pick"
                    aria-label={"Реакция " + emoji}
                    onClick={() => toggleReaction(ctx.id, emoji)}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
              <div className="ws-chat-ctx-actions">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(ctx.text).catch(() => {});
                    setCtx(undefined);
                  }}
                >
                  <Icon name="content_copy" size={14} />
                  <span>Копировать текст</span>
                </button>
                {(ctx.author === me.id ||
                  me.admin ||
                  space.role === "owner" ||
                  can(me, "chatDelete")) && (
                  <button
                    type="button"
                    className="ws-danger"
                    onClick={() => {
                      const id = ctx.id;
                      setCtx(undefined);
                      removeMessage(id);
                    }}
                  >
                    <Icon name="delete" size={14} />
                    <span>Удалить сообщение</span>
                  </button>
                )}
              </div>
            </div>
          )}
          {(offline || error) && <p role="alert">{error || offline}</p>}
          {canAt(me, "comments", space) && (
            <form
              className="ws-compose"
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing &&
                  e.target instanceof HTMLTextAreaElement
                ) {
                  e.preventDefault();
                  send();
                }
              }}
            >
              <Textarea
                maxLength={4000}
                value={text}
                placeholder="Сообщение…"
                rows={Math.min(4, text.split("\n").length)}
                onChange={change}
              />
              <Button
                type="submit"
                variant="ghost"
                icon="send"
                disabled={busy || cooldown || !text.trim()}
                ariaLabel="Отправить сообщение"
              />
            </form>
          )}
        </>
      )}
    </section>
  );
}

export function Notifications({
  api,
  visit,
  me,
  users,
}: {
  api: Api;
  visit: (notice: Notice) => void;
  me: User;
  users: User[];
}) {
  const [open, toggle] = useState(false);
  const [error, fail] = useState("");
  const [sent, setSent] = useState("");
  const [items, set] = useState<Notice[]>([]);
  const [body, setBody] = useState("");
  const [allUsers, setAllUsers] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (document.hidden) return;
      try {
        const list = await api("notifications");
        if (alive) {
          set(list);
          fail("");
        }
      } catch (e) {
        if (alive) fail((e as Error).message);
      }
    };
    load();
    const timer = setInterval(load, 15000);
    document.addEventListener("visibilitychange", load);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [api, open]);
  const activeUsers = users.filter((u) => !u.disabled);
  const count = items.filter((n) => !n.read).length;
  async function sendNotice(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim() || sending || (!allUsers && !selected.length)) return;
    setSending(true);
    fail("");
    setSent("");
    try {
      const res: { count: number } = await api("notifications/send", {
        text: body.trim(),
        users: allUsers ? [] : selected,
      });
      setBody("");
      setSent("Отправлено: " + res.count);
      const list = await api("notifications");
      set(list);
    } catch (err) {
      fail((err as Error).message);
    } finally {
      setSending(false);
    }
  }
  return (
    <>
      <span className="ws-bell">
        <Button
          size="small"
          icon="notifications"
          variant="ghost"
          ariaLabel="Уведомления"
          onClick={() => toggle(true)}
        />
        {count > 0 && (
          <Badge size="small" shape="pill" variant="danger">
            {count > 99 ? "99+" : count}
          </Badge>
        )}
      </span>
      <Modal open={open} onClose={() => toggle(false)} title="Уведомления">
        <div className="ws-notify-modal">
          {me.admin && (
            <form className="ws-notify-form" onSubmit={sendNotice}>
              <strong className="ws-notify-title">Отправить уведомление</strong>
              <Textarea
                maxLength={500}
                value={body}
                placeholder="Текст объявления…"
                rows={2}
                onChange={setBody}
              />
              <div className="ws-line">
                <ButtonGroup>
                  <Button
                    size="small"
                    variant={allUsers ? "primary" : "default"}
                    onClick={() => setAllUsers(true)}
                  >
                    Всем ({activeUsers.length})
                  </Button>
                  <Button
                    size="small"
                    variant={!allUsers ? "primary" : "default"}
                    onClick={() => setAllUsers(false)}
                  >
                    Выбранным ({selected.length})
                  </Button>
                </ButtonGroup>
                <Button
                  size="small"
                  variant="primary"
                  type="submit"
                  className="end"
                  loading={sending}
                  disabled={!body.trim() || (!allUsers && !selected.length)}
                >
                  Отправить
                </Button>
              </div>
              {!allUsers && (
                <div className="ws-notify-users">
                  {activeUsers.map((u) => {
                    const picked = selected.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        className={
                          "ws-notify-user" + (picked ? " is-picked" : "")
                        }
                        aria-pressed={picked}
                        onClick={() =>
                          setSelected((cur) =>
                            cur.includes(u.id)
                              ? cur.filter((id) => id !== u.id)
                              : [...cur, u.id],
                          )
                        }
                      >
                        {u.login}
                      </button>
                    );
                  })}
                </div>
              )}
              {sent && <Alert variant="success">{sent}</Alert>}
            </form>
          )}
          {error && <Alert variant="danger">{error}</Alert>}
          {items.length > 0 && (
            <div className="ws-notify-bar">
              <span className="ws-notify-summary">
                {count > 0 ? (
                  <>
                    Непрочитанных
                    <Badge size="small" shape="square" variant="primary">
                      {count}
                    </Badge>
                  </>
                ) : (
                  "Все уведомления прочитаны"
                )}
              </span>
              {count > 0 && (
                <Button
                  size="small"
                  variant="ghost"
                  icon="done_all"
                  onClick={async () => {
                    try {
                      await api("notifications/read", {});
                      set(items.map((n) => ({ ...n, read: true })));
                    } catch (e) {
                      fail((e as Error).message);
                    }
                  }}
                >
                  Прочитать все
                </Button>
              )}
            </div>
          )}
          {!items.length && !error && (
            <div className="ws-notify-empty">
              <Icon name="notifications_none" size={24} />
              <span>Уведомлений пока нет</span>
            </div>
          )}
          {items.length > 0 && (
            <div className="ws-notify-list">
              {items.map((n) => {
                const clickable = Boolean(n.file || n.space);
                return (
                  <button
                    type="button"
                    className={
                      "ws-notify-item" +
                      (!n.read ? " is-unread" : "") +
                      (clickable ? " is-clickable" : "")
                    }
                    key={n.id}
                    disabled={!clickable}
                    onClick={() => {
                      toggle(false);
                      visit(n);
                    }}
                  >
                    <Icon
                      name={n.read ? "drafts" : "mail"}
                      size={16}
                      className="ws-notify-icon"
                    />
                    <span className="ws-notify-body">
                      <span className="ws-notify-text">{n.text}</span>
                      <span className="ws-notify-meta">
                        {date(n.created)} · {time(n.created)}
                      </span>
                    </span>
                    {clickable && (
                      <Icon
                        name="chevron_right"
                        size={16}
                        className="ws-notify-arrow"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
