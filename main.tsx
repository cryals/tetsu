import wordmark from "./docs/assets/tetsu-texted.svg";
import { Editor, Description } from "./Markdown";
import { can, canAt, defaults, flags, flagFor, type Flag } from "./permissions";
import { MultiSearch } from "./kit/components/forms/MultiSearch";
import React, { useState as state, useEffect as effect } from "react";
import { createRoot } from "react-dom/client";
import type {
  User,
  Board,
  Task,
  Tag,
  Draft,
  Entry,
  WorkspaceFile,
} from "./models";
import { FileLinksProvider } from "./fileLinks";
import { Icon as SymbolIcon } from "./kit/components/icons";
import { Card } from "./kit/components/layout";
import { Nav } from "./kit/components/navigation";
import { Modal } from "./kit/components/overlays";
import { Comment } from "./kit/components/content";
import {
  Search,
  Input,
  Textarea,
  Select,
  Checkbox,
  Radio,
} from "./kit/components/forms";
import {
  Table,
  Badge,
  Label,
  Placeholder,
} from "./kit/components/data-feedback";
import "material-symbols/sharp.css";
import "@fontsource-variable/jetbrains-mono";
import "./kit/components/actions/actions.scss";
import "./kit/components/overlays/overlays.scss";
import "./kit/components/navigation/navigation.scss";
import "./kit/components/forms/forms.scss";
import "./kit/components/data-feedback/data-feedback.scss";
import "./kit/components/content/content.scss";
import "./kit/components/layout/layout.scss";
import { Button, ButtonGroup } from "./kit/components/button";
import "@fontsource-variable/inter";
import "./kit/design-system/scss/index.scss";
import "./kit/components/button/styles/index.scss";
import "./style.css";
import Workspace from "./WorkspaceShell";
const Document = React.lazy(() => import("./Document"));

function readLocation() {
  const params = new URLSearchParams(location.hash.slice(1));
  return {
    sid: params.get("space") ?? localStorage.space,
    activeId: params.get("file") ?? undefined,
    mine: params.has("mine"),
  };
}

async function api(
  path: string,
  body?: unknown,
  method = body ? "POST" : "GET",
) {
  const res = await fetch("/api/" + path, {
    method,
    headers: { "Content-Type": "application/json", "X-Board": "1" },
    body: JSON.stringify(body),
  });
  if (!res.ok)
    throw Error((await res.json().catch(() => ({}))).error || "Ошибка запроса");
  return res.json();
}
const variants = [
  "primary",
  "secondary",
  "success",
  "warning",
  "highlight",
  "danger",
] as const;
const colors = [
  "primary-top",
  "secondary-top",
  "positive-border",
  "warning-border",
  "highlight-border",
  "danger-border",
].map((x) => "var(--swk-" + x + ")");
const Plus = "add",
  Trash2 = "delete",
  Pencil = "edit",
  Ellipsis = "more_horiz";
const date = (v: string) =>
  new Date(v + "T12:00")
    .toLocaleDateString("ru", { day: "numeric", month: "short" })
    .replace(".", "");
const sorted = (a: { order: number }, b: { order: number }) =>
  a.order - b.order;
const Icon = ({
  i,
  label,
  click,
}: {
  i: string;
  label: string;
  click: () => void;
}) => (
  <Button
    variant="ghost"
    size="small"
    icon={i}
    ariaLabel={label}
    title={label}
    onClick={click}
  />
);
const Primary = ({
  children,
  click,
}: {
  children: React.ReactNode;
  click?: () => void;
}) => (
  <Button variant="primary" type={click ? "button" : "submit"} onClick={click}>
    {children}
  </Button>
);
function App() {
  const [me, M] = state<User | null>(),
    [data, D] = state<Board | null>(),
    [{ sid, activeId, mine }, setLocation] = state(readLocation),
    [modal, O] = state<{ type: string; row: Draft } | null>(),
    [error, E] = state(""),
    [q, Q] = state(""),
    [project, setProject] = state(""),
    [peopleQuery, searchPeople] = state(""),
    [boardTable, setBoardTable] = state(localStorage.boardView === "table"),
    [mineTable, setMineTable] = state(localStorage.mineView !== "kanban"),
    [filter, F] = state<{
      tag?: string;
      person?: string;
      due?: string;
      status?: string;
    }>({}),
    [busy, W] = state(false);
  const requested = data?.files.find(
    (x) => x.id === activeId && x.type !== "folder",
  );
  const space =
    data?.spaces.find((x) => x.id === (requested?.space || sid)) ||
    data?.spaces[0];
  const files =
    data?.files.filter((x) => x.space === space?.id && x.type !== "folder") ||
    [];
  const file =
    mine || activeId === ""
      ? undefined
      : requested || files.find((x) => x.type === "board") || files[0];
  effect(() => {
    if (!mine || mineTable) return;
    const mobile = matchMedia("(max-width: 720px)");
    function revealTasks() {
      if (mobile.matches) {
        document.querySelector(".board .column:has(.card)")?.scrollIntoView({
          block: "nearest",
          inline: "start",
        });
      }
    }
    revealTasks();
    mobile.addEventListener("change", revealTasks);
    return () => mobile.removeEventListener("change", revealTasks);
  }, [mine, mineTable, project, q, filter]);
  effect(() => {
    if (!me || me.mustChange || !data) return;
    const trace = (e: MouseEvent) => {
      const el =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>(
              "button,[role=button],input,textarea,a,[role=option],tr[data-id],th.is-sortable",
            )
          : null;
      if (!el || el.closest(".journal")) return;
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll(".swk-icon").forEach((i) => i.remove());
      const target =
        el.dataset.target ||
        data.tasks.find((t) => t.id === el.dataset.id)?.title ||
        el.getAttribute("aria-label") ||
        el.title ||
        el.getAttribute("name") ||
        el.getAttribute("placeholder") ||
        copy.textContent?.trim() ||
        el.tagName;
      const contextSpace =
        modal?.row.space ||
        data.tasks.find((t) => t.id === el.dataset.id)?.space ||
        space?.id;
      const board =
        data.spaces.find((x) => x.id === contextSpace) || data.spaces[0];
      const context = [
        board?.name,
        modal?.row.board || file?.id,
        modal?.type,
        modal?.row.title || modal?.row.login || modal?.row.name,
        modal?.row.id,
        el.dataset.id,
      ]
        .filter(Boolean)
        .join(" / ");
      api("click", { target, context, space: board?.id }).catch(() => {});
    };
    document.addEventListener("click", trace, true);
    return () => document.removeEventListener("click", trace, true);
  }, [me, data, space?.id, file?.id, modal]);
  function open(type?: string, row: Draft = {}) {
    if (type === "team") searchPeople("");
    O(type ? { type, row } : null);
    E("");
  }
  const latest = React.useRef(0);
  const refresh = React.useCallback(async () => {
    const request = ++latest.current;
    const board = await api("board");
    if (request === latest.current) D(board);
  }, []);
  function navigate(
    spaceId: string,
    fileId?: string,
    personal = false,
    push = true,
  ) {
    const params = new URLSearchParams();
    if (spaceId) params.set("space", spaceId);
    if (fileId !== undefined) params.set("file", fileId);
    if (personal) params.set("mine", "1");
    const hash = "#" + params.toString();
    if (push && location.hash !== hash) history.pushState(null, "", hash);
    localStorage.space = spaceId;
    setLocation({ sid: spaceId, activeId: fileId, mine: personal });
    setProject("");
    Q("");
    F({});
    open();
  }
  effect(() => {
    const restore = () => {
      const { sid, activeId, mine } = readLocation();
      navigate(sid, activeId, mine, false);
    };
    window.addEventListener("hashchange", restore);
    return () => window.removeEventListener("hashchange", restore);
  }, []);
  effect(() => {
    document.title =
      (mine
        ? "Мои задачи"
        : file?.name || space?.name || "Рабочее пространство") + " · tetsu";
  }, [mine, file?.name, space?.name]);
  effect(() => {
    if (!data || !modal) return;
    if (
      (modal.row.board && !data.files.some((x) => x.id === modal.row.board)) ||
      (modal.type === "tasks" &&
        modal.row.id &&
        !data.tasks.some((t) => t.id === modal.row.id))
    )
      open();
  }, [data, modal]);

  effect(() => {
    api("me")
      .catch(() => (sessionStorage.demoExit ? null : api("demo", {})))
      .then(M)
      .catch(() => M(null));
  }, []);
  effect(() => {
    if (!me || me.mustChange) return;
    const update = () =>
      refresh().catch((e) => {
        if (e.message.includes("Войдите")) {
          M(null);
          D(null);
          O(null);
        }
        E(e.message);
      });
    update();
    let id = setInterval(update, 6000);
    return () => clearInterval(id);
  }, [me]);
  effect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") open();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    W(true);
    E("");
    try {
      await fn();
    } catch (e) {
      E((e as Error).message);
    } finally {
      W(false);
    }
  }
  const submit =
    (
      fn: (
        b: Record<string, string>,
        fd: FormData,
        f: HTMLFormElement,
      ) => unknown,
    ) =>
    (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const f = e.currentTarget,
        fd = new FormData(f);
      run(async () =>
        fn(Object.fromEntries(fd) as Record<string, string>, fd, f),
      );
    };
  const err = error && <p role="alert">{error}</p>;
  if (me === undefined || (me && !me.mustChange && !data))
    return <center>tetsu {err}</center>;
  const logo = (
    <strong className="logo row">
      <Brand />
    </strong>
  );
  if (!me || me.mustChange)
    return (
      <main className="login">
        <form
          onSubmit={submit(async (b) => {
            M(await api(me ? "password" : "login", b));
          })}
        >
          {logo}
          <h2>{me ? "Смените временный пароль" : "Вход в аккаунт"}</h2>
          {!me ? (
            <label>
              Логин
              <Input name="login" required autoFocus />
            </label>
          ) : (
            <label>
              Текущий пароль
              <Input
                name="current"
                type="password"
                required
                autoFocus
                maxLength={256}
              />
            </label>
          )}
          <label>
            {me ? "Новый пароль, минимум 10 символов" : "Пароль"}
            <Input
              name="password"
              type="password"
              required
              minLength={me ? 10 : 1}
            />
          </label>
          {err}
          <Primary>{me ? "Сохранить пароль" : "Войти"}</Primary>
          {!me && sessionStorage.demoExit && (
            <Button
              type="button"
              onClick={() => {
                sessionStorage.removeItem("demoExit");
                location.reload();
              }}
            >
              Вернуться в демо
            </Button>
          )}
        </form>
      </main>
    );
  const { spaces, users, comments, keys } = data!;
  const current = users.find((u) => u.id === me.id) || me;
  const { type: k = "", row: r = {} } = modal || {},
    path = k + (r.id ? "/" + r.id : "");
  const s = space || { id: "", name: "Нет доступных пространств" };
  const boardById = new Map(
    data!.files.filter((x) => x.type === "board").map((x) => [x.id, x]),
  );
  const activeSpace = r.space || s.id;
  const activeBoard = r.board ? boardById.get(r.board) : file;
  const has = (flag: Flag) => {
    if (/^(task|column|comments)/.test(flag))
      return !!activeBoard && canAt(current, flag, activeBoard);
    if (/^(tag|spaceEdit|spaceDelete)/.test(flag))
      return canAt(
        current,
        flag,
        spaces.find((x) => x.id === activeSpace),
      );
    return can(current, flag);
  };
  const cols = data!.columns.filter((x) => x.board === file?.id).sort(sorted),
    tags = data!.tags.filter((x) => x.space === s.id),
    tasks = data!.tasks.filter((x) => x.board === file?.id).sort(sorted),
    people = users.filter(
      (u) => !u.disabled && file && u.boardIds?.includes(file.id),
    );
  const user = (id: string) =>
    users.find((x) => x.id === id) || {
      ...me,
      id,
      login: "Недоступный пользователь",
    };
  const avatar = (u: User) => (
    <span title={u.login} key={u.id}>
      <Badge
        size="small"
        shape="chamfer"
        variant={variants[(users.indexOf(u) + 1) % 6]}
      >
        {u.login
          .split(/\s+/)
          .slice(0, 2)
          .map((x) => x[0])
          .join("")
          .toUpperCase()}
      </Badge>
    </span>
  );
  const tag = (t: Tag) => (
    <Badge key={t.id} size="medium" variant={variants[t.color]}>
      {t.name}
    </Badge>
  );
  function select(id: string) {
    navigate(id);
  }
  async function save(b: object) {
    const result = await api(path, b, r.id ? "PATCH" : "POST");
    await refresh();
    if (k === "spaces") navigate(result.id, r.id ? file?.id : undefined);
    else if (result.temporary || result.token) open("secret", result);
    else
      open(
        new Map(
          Object.entries({ keys: "api", users: "team", tags: "labels" }),
        ).get(k),
      );
  }
  function del(kind: string, row: Draft) {
    if (
      confirm(
        "Удалить «" +
          (row.title || row.name || row.text) +
          "»" +
          (kind === "spaces" ? " со всеми файлами и сообщениями" : "") +
          "?",
      )
    )
      run(async () => {
        await api(kind + "/" + row.id, {}, "DELETE");
        await refresh();
        if (kind === "spaces") select("");
        else
          open(
            new Map(
              Object.entries({
                keys: "api",
                tags: "labels",
                comments: "tasks",
              }),
            ).get(kind),
            r,
          );
      });
  }
  const destroy = r.id && k !== "users" && has(flagFor(k, "DELETE")) && (
    <Icon i={Trash2} label="Удалить" click={() => del(k, r)} />
  );
  const name = (
    <label>
      Название
      <Input
        name="name"
        required
        maxLength={80}
        defaultValue={r.name}
        autoFocus
      />
    </label>
  );
  const apply = (!r.id || has(flagFor(k, "PATCH"))) && (
    <Primary>{r.id ? "Сохранить" : "Создать"}</Primary>
  );
  const count = Object.values(filter).filter(Boolean).length;
  const options = (
    rows: { id: string; name?: string; login?: string }[],
    value: string | undefined,
    field: string,
    empty?: string,
  ) => (
    <Select
      name={field}
      defaultValue={value}
      options={[
        ...(empty ? [{ value: "", label: empty }] : []),
        ...rows.map((x) => ({ value: x.id, label: x.name || x.login || "" })),
      ]}
    />
  );
  const titles: Record<string, string> = {
    audit: "Журнал действий",
    tasks: r.id ? "Задача" : "Новая задача",
    spaces: r.id ? "Пространство" : "Новое пространство",
    columns: r.id ? "Колонка" : "Новая колонка",
    tags: r.id ? "Изменить тег" : "Новый тег",
    team: "Пользователи",
    workspace: "Пространства",
    users: r.id ? "Права пользователя" : "Новый аккаунт",
    labels: "Теги",
    api: "Ключи API",
    keys: "Новый ключ",
    secret: r.token ? "Ключ API" : "Временный пароль",
    filters: "Фильтры",
    profile: me.login,
  };
  const addTask = (column: string) =>
    open("tasks", {
      column,
      board: file?.id,
      space: s.id,
      assignees: mine ? [me.id] : [],
    });
  function card(t: Task) {
    const n = comments.filter((c) => c.task === t.id).length;
    const done = statuses.get(t.column)?.done;
    return (
      <Card
        shape="chamfer"
        hover
        size="medium"
        variant="elevated"
        className="card"
        key={t.id}
        role="button"
        tabIndex={0}
        data-target={t.title}
        data-id={t.id}
        draggable={canAt(current, "taskEdit", boardById.get(t.board))}
        onDragStart={(e: React.DragEvent) =>
          e.dataTransfer.setData("text/plain", t.id)
        }
        onKeyDown={(e: React.KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            open("tasks", t);
          }
        }}
        onClick={() => open("tasks", t)}
        title={t.title}
        headerActions={<SymbolIcon name="more_horiz" />}
        footer={
          <div className="row meta">
            {t.due && (
              <span
                className={
                  done
                    ? "done"
                    : new Date(t.due + "T23:59:59") < new Date()
                      ? "late"
                      : ""
                }
              >
                <SymbolIcon name="calendar_month" size={15} />
                {date(t.due)}
              </span>
            )}
            {n > 0 && (
              <span>
                <SymbolIcon name="chat_bubble" size={15} />
                {n}
              </span>
            )}
            <div className="stack end">
              {t.assignees.slice(0, 3).map((id) => avatar(user(id)))}
              {t.assignees.length > 3 && "+" + (t.assignees.length - 3)}
            </div>
          </div>
        }
      >
        <div className="row tags">
          {mine && (
            <Label icon="folder">
              {projects.get(t.space)} / {boardById.get(t.board)?.name}
            </Label>
          )}
          {data!.tags.filter((x) => t.tags.includes(x.id)).map(tag)}
        </div>
        {t.description && (
          <p>
            {t.description
              .slice(0, 600)
              .replace(
                /\[\[([^\[\]|]+)(?:\|([^\[\]]+))?\]\]/g,
                (_, target, label) =>
                  label ||
                  String(target)
                    .split("#")[0]
                    .split("/")
                    .pop()!
                    .replace(/\.md$/i, ""),
              )
              .replace(/!?\[([^\[\]]*)\]\([^()]*\)/g, "$1")
              .replace(/[*#_`~]/g, "")}
          </p>
        )}
      </Card>
    );
  }

  const personal = [
    ...(has("logs") && has("view")
      ? [{ id: "audit", label: "Журнал действий", icon: "history" }]
      : []),
    ...(has("keys") ? [{ id: "api", label: "Ключи API", icon: "key" }] : []),
    { id: "team", label: "Пользователи", icon: "groups" },
  ];
  const editTask = !r.id || has("taskEdit");
  const taskCols = data!.columns
    .filter((c) => c.board === activeBoard?.id)
    .sort(sorted);
  const taskTags = data!.tags.filter((t) => t.space === activeSpace);
  const normalize = (value: string) =>
    value.toLowerCase().replaceAll("ё", "е").trim();
  const matches = (value: string, query: string) =>
    normalize(query)
      .split(/\s+/)
      .every((word) => normalize(value).includes(word));
  const projects = new Map(spaces.map((x) => [x.id, x.name]));
  const statuses = new Map(data!.columns.map((c) => [c.id, c]));
  const tagById = new Map(data!.tags.map((t) => [t.id, t]));
  const scopeTasks = mine
    ? data!.tasks.filter(
        (t) => t.assignees.includes(me.id) && (!project || t.space === project),
      )
    : tasks;
  const filterTags = mine
    ? data!.tags
        .filter((t) => !project || t.space === project)
        .map((t) => ({
          ...t,
          name: t.name + (project ? "" : " · " + projects.get(t.space)),
        }))
    : tags;
  const texts = new Map<string, string[]>();
  if (q)
    for (const c of comments)
      texts.set(c.task, [...(texts.get(c.task) || []), c.text]);
  const results = scopeTasks.filter((t) => {
    const col = statuses.get(t.column);
    return (
      (!filter.tag || t.tags.includes(filter.tag)) &&
      (!filter.person || t.assignees.includes(filter.person)) &&
      (!filter.status || col?.name === filter.status) &&
      (!filter.due ||
        (filter.due === "late"
          ? t.due && !col?.done && new Date(t.due + "T23:59:59") < new Date()
          : filter.due === "none"
            ? !t.due
            : t.due)) &&
      (!q ||
        matches(
          [
            t.title,
            t.description,
            t.id,
            projects.get(t.space),
            boardById.get(t.board)?.name,
            col?.name,
            t.due,
            ...t.tags.map((id) => tagById.get(id)?.name),
            ...t.assignees.map((id) => user(id).login),
            ...(texts.get(t.id) || []),
          ].join(" "),
          q,
        ))
    );
  });
  const team = users.filter((u) => matches(u.login, peopleQuery));
  const table = mine ? mineTable : boardTable;
  function setTable(value: boolean) {
    if (mine) setMineTable(value);
    else setBoardTable(value);
    localStorage.setItem(
      mine ? "mineView" : "boardView",
      value ? "table" : "kanban",
    );
  }
  const filteredColumns = mine
    ? data!.columns.filter((c) => !project || c.space === project)
    : cols;

  // Match the nth occurrence of each status across projects.
  const groups = new Map<string, typeof cols>();
  const occurrences = new Map<string, number>();
  const assignedBoards = new Set(scopeTasks.map((t) => t.board));
  for (const column of [...filteredColumns].sort(sorted)) {
    if (mine && !assignedBoards.has(column.board)) continue;
    const name = column.name.trim().toLowerCase();
    const key = column.board + ":" + name;
    const index = occurrences.get(key) ?? 0;
    occurrences.set(key, index + 1);
    const id = mine ? index + ":" + name : column.id;
    groups.set(id, [...(groups.get(id) || []), column]);
  }

  const fileLinks = {
    files: data!.files,
    currentFile: file,
    openFile: (target: WorkspaceFile) => navigate(target.space, target.id),
  };
  const content = (
    <div className="shell">
      <Workspace
        key={me.id}
        data={data!}
        space={space}
        file={file}
        mine={mine}
        me={current}
        open={open}
        refresh={refresh}
        api={api}
        navigate={navigate}
      >
        {file?.type === "doc" ? (
          <React.Suspense
            fallback={<div className="docLoading">Открываем документ…</div>}
          >
            <Document
              key={file.id}
              file={file}
              users={users}
              me={current}
              api={api}
            />
          </React.Suspense>
        ) : (
          <main className="boardMain">
            <section className="row tools">
              {mine ? (
                <div className="row workspace personalTasks">
                  <h1>Мои задачи</h1>
                  <Select
                    className="projectSelect"
                    value={project}
                    options={[
                      { value: "", label: "Все проекты" },
                      ...spaces.map((x) => ({ value: x.id, label: x.name })),
                    ]}
                    onChange={(v) => {
                      setProject(v);
                      F({});
                    }}
                  />
                </div>
              ) : (
                <h1 className="boardTitle" title={file?.name}>
                  {file?.name}
                </h1>
              )}
              {s.id && (
                <>
                  <Search
                    placeholder="Поиск по задачам, тегам, людям"
                    value={q}
                    onChange={Q}
                  />
                  <Button icon="filter_list" onClick={() => open("filters")}>
                    Фильтры {count || ""}
                  </Button>
                  <ButtonGroup>
                    <Button
                      selected={!table}
                      icon="view_kanban"
                      title="Канбан"
                      ariaLabel="Канбан"
                      onClick={() => setTable(false)}
                    />
                    <Button
                      selected={table}
                      icon="table_rows"
                      title="Таблица"
                      ariaLabel="Таблица"
                      onClick={() => setTable(true)}
                    />
                  </ButtonGroup>
                  {!mine && has("columnCreate") && (
                    <Button
                      icon="add_column_right"
                      onClick={() => open("columns", { board: file?.id })}
                    >
                      Колонка
                    </Button>
                  )}
                  {!mine && cols.length > 0 && has("taskCreate") && (
                    <Button
                      variant="primary"
                      icon="add"
                      onClick={() => addTask(cols[0].id)}
                    >
                      Новая задача
                    </Button>
                  )}
                </>
              )}
            </section>
            {!s.id && (
              <p>
                {has("spaceCreate") && has("view") ? (
                  <Button icon="add" onClick={() => open("spaces")}>
                    Создать пространство
                  </Button>
                ) : (
                  "Обратитесь к администратору за доступом к доске."
                )}
              </p>
            )}
            {!k && err}
            {(q || count > 0 || mine) && (
              <div className="row resultline">
                Найдено задач · {results.length}
                {(q || count > 0) && (
                  <Button
                    size="small"
                    variant="ghost"
                    icon="close"
                    onClick={() => {
                      Q("");
                      F({});
                    }}
                  >
                    Сбросить
                  </Button>
                )}
              </div>
            )}
            {table ? (
              <div className="tablePane">
                {results.length ? (
                  <Table
                    selectable
                    onSelectRow={(row) => open("tasks", row)}
                    rows={results.map((t) => ({
                      ...t,
                      projectName: projects.get(t.space) || "",
                      boardName: boardById.get(t.board)?.name || "",
                      status: statuses.get(t.column)?.name || "",
                    }))}
                    columns={[
                      {
                        key: "title",
                        header: "Задача",
                        sortable: true,
                        render: (_, t) => <strong>{t.title}</strong>,
                      },
                      ...(mine
                        ? [
                            {
                              key: "projectName" as const,
                              header: "Проект",
                              sortable: true,
                            },
                            {
                              key: "boardName" as const,
                              header: "Доска",
                              sortable: true,
                            },
                          ]
                        : []),
                      { key: "status", header: "Колонка", sortable: true },
                      {
                        key: "tags",
                        header: "Теги",
                        render: (_, t) => (
                          <div className="row tags">
                            {data!.tags
                              .filter((x) => t.tags.includes(x.id))
                              .map(tag)}
                          </div>
                        ),
                      },
                      {
                        key: "assignees",
                        header: "Исполнители",
                        render: (_, t) =>
                          t.assignees.map((x) => user(x).login).join(", ") ||
                          "—",
                      },
                      {
                        key: "due",
                        header: "Срок",
                        sortable: true,
                        render: (_, t) => (t.due ? date(t.due) : "—"),
                      },
                    ]}
                  />
                ) : (
                  <Placeholder
                    icon="task_alt"
                    title={
                      q || count ? "По запросу ничего не найдено" : "Задач нет"
                    }
                  />
                )}
              </div>
            ) : (
              <div className="board">
                {!groups.size && mine && (
                  <Placeholder icon="task_alt" title="Задач нет" />
                )}
                {[...groups.values()].map((group, i) => {
                  const c = group[0];
                  const status =
                    [
                      "radio_button_unchecked",
                      "pending",
                      "rate_review",
                      "check_circle",
                    ][i] || "view_column";
                  const rows = results
                    .filter((t) => group.some((item) => item.id === t.column))
                    .sort(sorted);
                  return (
                    <section
                      className="column"
                      key={c.id}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.currentTarget.classList.add("over");
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node))
                          e.currentTarget.classList.remove("over");
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.currentTarget.classList.remove("over");
                        const id = e.dataTransfer.getData("text/plain");
                        const task = results.find((t) => t.id === id);
                        if (
                          !task ||
                          !canAt(current, "taskEdit", boardById.get(task.board))
                        )
                          return;
                        const target = group.find(
                          (item) => item.board === task.board,
                        );
                        if (!target) {
                          E("На доске этой задачи нет такой колонки");
                          return;
                        }
                        if (target.id !== task.column)
                          run(async () => {
                            await api(
                              "tasks/" + id,
                              { column: target.id, order: Date.now() },
                              "PATCH",
                            );
                            await refresh();
                          });
                      }}
                    >
                      <div className="row head">
                        <SymbolIcon
                          name={status}
                          color={colors[[1, 0, 3, 2][i] ?? 1]}
                        />
                        <b>{c.name}</b>
                        <Badge size="small" variant="default">
                          {rows.length}
                        </Badge>
                        <div className="end" />
                        {!mine && has("taskCreate") && (
                          <Icon
                            i={Plus}
                            label={"Добавить в " + c.name}
                            click={() => addTask(c.id)}
                          />
                        )}
                        {!mine &&
                          (has("columnEdit") || has("columnDelete")) && (
                            <Icon
                              i={Ellipsis}
                              label={"Настроить " + c.name}
                              click={() => open("columns", c)}
                            />
                          )}
                      </div>
                      {rows.map(card)}
                      {!mine && has("taskCreate") && (
                        <Button
                          variant="ghost"
                          icon="add"
                          className="add"
                          onClick={() => addTask(c.id)}
                        >
                          Добавить задачу
                        </Button>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </main>
        )}
      </Workspace>
      <Modal
        className={
          k === "tasks" ? "taskModal" : k === "team" ? "teamModal" : ""
        }
        open={!!k}
        title={titles[k]}
        onClose={() => open()}
        size={
          k === "audit" || k === "users" || k === "team" || k === "tasks"
            ? "large"
            : "default"
        }
      >
        <div
          className={"dialogBody " + (k === "tasks" && r.id ? "split" : "")}
          key={k}
        >
          {k === "audit" && has("logs") && (
            <Journal refresh={refresh} undoAllowed={has("undo")} />
          )}
          {k === "workspace" && (
            <>
              <Nav
                activeId={s.id}
                items={spaces.map((x) => ({
                  id: x.id,
                  label: x.name,
                  icon: "folder",
                  badge: data!.tasks.filter((t) => t.space === x.id).length,
                }))}
                onSelect={select}
              />
              {has("spaceCreate") && has("view") && (
                <Button icon="add" onClick={() => open("spaces")}>
                  Новое пространство
                </Button>
              )}
            </>
          )}
          {err}
          {["columns", "spaces", "tags", "keys"].includes(k) && (
            <form
              onSubmit={submit((b) =>
                save({
                  ...b,
                  space: s.id,
                  board: k === "columns" ? file?.id : undefined,
                  color: Number(b.color),
                  done: !!b.done,
                }),
              )}
            >
              {name}
              {k === "tags" && (
                <div className="row">
                  <TagColor initial={r.color ?? 0} />{" "}
                </div>
              )}
              {k === "columns" && (
                <Checkbox
                  name="done"
                  defaultChecked={r.done}
                  label="Выполненные задачи"
                />
              )}
              <div className="row">
                {apply}
                {destroy}
              </div>
            </form>
          )}
          {k === "tasks" && (
            <>
              {editTask ? (
                <form
                  onSubmit={submit((b, fd) =>
                    save({
                      ...b,
                      space: activeSpace,
                      board: activeBoard?.id,
                      tags: fd.getAll("tags"),
                      newTags: fd.getAll("newTags"),
                      assignees: fd.getAll("assignees"),
                    }),
                  )}
                >
                  <label>
                    Название
                    <Input
                      required
                      autoFocus={!r.id}
                      maxLength={200}
                      name="title"
                      defaultValue={r.title}
                    />
                  </label>
                  <Editor initial={r.description} existing={!!r.id} />
                  <div className="pair">
                    <label>
                      Колонка{options(taskCols, r.column, "column")}
                    </label>
                    <label>
                      Срок
                      <Input type="date" name="due" defaultValue={r.due} />
                    </label>
                  </div>
                  <MultiSearch
                    create={has("tagCreate")}
                    field="tags"
                    initial={r.tags}
                    options={taskTags.map((t) => ({
                      value: t.id,
                      label: t.name,
                    }))}
                  />
                  <MultiSearch
                    field="assignees"
                    initial={r.assignees}
                    options={users
                      .filter(
                        (u) =>
                          (!u.disabled &&
                            activeBoard &&
                            u.boardIds?.includes(activeBoard.id)) ||
                          r.assignees?.includes(u.id),
                      )
                      .map((u) => ({ value: u.id, label: u.login }))}
                  />
                  <div className="row">
                    {apply}
                    {destroy}
                  </div>
                </form>
              ) : (
                <div className="journal">
                  <h2>{r.title}</h2>
                  <Description text={r.description || ""} />
                  <p>
                    {taskCols.find((c) => c.id === r.column)?.name} · {r.due}
                  </p>
                  <div className="row tags">
                    {taskTags.filter((t) => r.tags?.includes(t.id)).map(tag)}
                  </div>
                  {r.assignees?.map((id) => (
                    <span key={id}>{user(id).login}</span>
                  ))}
                  {destroy}
                </div>
              )}
              {r.id && (
                <section className="discussion">
                  <h3>Комментарии</h3>
                  {!comments.some((x) => x.task === r.id) && (
                    <Placeholder icon="forum" title="Пока нет комментариев" />
                  )}
                  {comments
                    .filter((x) => x.task === r.id)
                    .sort((a, b) => a.created.localeCompare(b.created))
                    .map((x) => (
                      <Comment
                        key={x.id}
                        author={user(x.author).login}
                        meta={new Date(x.created).toLocaleString("ru")}
                        actions={
                          has("comments") &&
                          (activeBoard?.role === "owner" ||
                            me.id === x.author) && (
                            <Icon
                              i={Trash2}
                              label="Удалить комментарий"
                              click={() => del("comments", x)}
                            />
                          )
                        }
                      >
                        {x.text}
                      </Comment>
                    ))}
                  {has("comments") && (
                    <form
                      onSubmit={submit(async (b, fd, f) => {
                        await api("comments", { ...b, task: r.id });
                        f.reset();
                        await refresh();
                      })}
                    >
                      <Textarea
                        required
                        name="text"
                        placeholder="Написать комментарий"
                      />
                      <Primary>Отправить</Primary>
                    </form>
                  )}
                </section>
              )}
            </>
          )}
          {k === "filters" && (
            <form
              onSubmit={submit((b) => {
                F(b);
                open();
              })}
            >
              <label>
                Тег{options(filterTags, filter.tag, "tag", "Все теги")}
              </label>
              <label>
                Колонка
                {options(
                  [...new Set(filteredColumns.map((c) => c.name))].map(
                    (name) => ({ id: name, name }),
                  ),
                  filter.status,
                  "status",
                  "Все колонки",
                )}
              </label>
              <label>
                Срок
                {options(
                  [
                    { id: "late", name: "Просрочено" },
                    { id: "yes", name: "Есть срок" },
                    { id: "none", name: "Без срока" },
                  ],
                  filter.due,
                  "due",
                  "Любой",
                )}
              </label>
              {!mine && (
                <label>
                  Исполнитель
                  {options(people, filter.person, "person", "Все участники")}
                </label>
              )}
              {!mine &&
                (has("tagCreate") || has("tagEdit") || has("tagDelete")) && (
                  <Button
                    variant="ghost"
                    icon="label"
                    onClick={() => open("labels")}
                  >
                    Управление тегами
                  </Button>
                )}
              <div className="row">
                <Primary>Применить</Primary>
                <Button
                  type="button"
                  onClick={() => {
                    F({});
                    open();
                  }}
                >
                  Сбросить
                </Button>
              </div>
            </form>
          )}
          {k === "team" && (
            <>
              <Search
                placeholder="Поиск по логину"
                value={peopleQuery}
                onChange={searchPeople}
              />
              <Table
                rows={team}
                columns={[
                  {
                    key: "login",
                    header: "Участник",
                    sortable: true,
                    render: (_, u) => (
                      <div className="row">
                        {avatar(u)}
                        {u.login}
                      </div>
                    ),
                  },
                  {
                    key: "disabled",
                    header: "Статус",
                    render: (_, u) =>
                      u.disabled
                        ? "Отключён"
                        : u.admin
                          ? "Админ"
                          : u.mustChange
                            ? "Первый вход"
                            : "Активен",
                  },
                  ...(current.admin
                    ? [
                        {
                          key: "id" as const,
                          header: "Действия",
                          align: "right" as const,
                          render: (_: unknown, u: User) => (
                            <div className="row rowActions">
                              {" "}
                              {current.admin && u.id !== me.id && (
                                <>
                                  <Button
                                    className="end"
                                    icon="admin_panel_settings"
                                    onClick={() => open("users", u)}
                                  >
                                    Права
                                  </Button>
                                  <Button
                                    onClick={() =>
                                      run(async () => {
                                        await api(
                                          "users/" + u.id,
                                          { disabled: !u.disabled },
                                          "PATCH",
                                        );
                                        await refresh();
                                      })
                                    }
                                  >
                                    {u.disabled ? "Включить" : "Отключить"}
                                  </Button>
                                  <Button
                                    onClick={() =>
                                      confirm(
                                        "Сбросить пароль и отозвать ключи?",
                                      ) &&
                                      run(async () =>
                                        open(
                                          "secret",
                                          await api(
                                            "users/" + u.id,
                                            { reset: true },
                                            "PATCH",
                                          ),
                                        ),
                                      )
                                    }
                                  >
                                    Сброс пароля
                                  </Button>
                                </>
                              )}
                            </div>
                          ),
                        },
                      ]
                    : []),
                ]}
              />
              {!team.length && <p>Нет совпадений</p>}
              {has("userCreate") && (
                <Primary click={() => open("users")}>
                  <SymbolIcon name="add" />
                  Создать аккаунт
                </Primary>
              )}
            </>
          )}
          {k === "users" && (
            <form
              onSubmit={submit((b, fd) =>
                save({
                  login: b.login,
                  ...(current.admin ? { admin: fd.has("admin") } : {}),
                  permissions: fd.getAll("permissions"),
                  access: fd.getAll("access").includes("*")
                    ? "*"
                    : fd.getAll("access"),
                }),
              )}
            >
              <label>
                Логин
                <Input
                  required
                  maxLength={60}
                  name="login"
                  autoFocus
                  defaultValue={r.login}
                />
              </label>
              <AccountPermissions
                account={r}
                spaces={spaces}
                current={current}
              />
              <Primary>{r.id ? "Сохранить права" : "Создать аккаунт"}</Primary>
            </form>
          )}
          {k === "labels" && (
            <>
              {tags.map((t) => (
                <div className="row item" key={t.id}>
                  {tag(t)}
                  {(has("tagEdit") || has("tagDelete")) && (
                    <Icon
                      i={Pencil}
                      label="Редактировать"
                      click={() => open("tags", t)}
                    />
                  )}
                </div>
              ))}
              {has("tagCreate") && (
                <Primary click={() => open("tags")}>Новый тег</Primary>
              )}
            </>
          )}
          {k === "api" && (
            <>
              <a href="https://cryals.github.io/tetsu/api/" target="_blank">
                Документация API
              </a>
              {keys.map((t) => (
                <div className="row item" key={t.id}>
                  {t.name}
                  <Icon
                    i={Trash2}
                    label="Отозвать"
                    click={() => del("keys", t)}
                  />
                </div>
              ))}
              <Primary click={() => open("keys")}>Создать ключ</Primary>
            </>
          )}
          {k === "secret" && (
            <>
              <p>
                {r.login || r.name} · Скопируйте сейчас. Повторно посмотреть не
                получится.
              </p>
              <Input
                readOnly
                value={r.token || r.temporary}
                onFocus={(e) => e.target.select()}
              />
              <Primary
                click={() =>
                  run(async () => {
                    await navigator.clipboard.writeText(
                      r.token || r.temporary!,
                    );
                    open();
                  })
                }
              >
                <SymbolIcon name="content_copy" />
                Скопировать
              </Primary>
            </>
          )}
          {k === "profile" && (
            <>
              {personal.map((item) => (
                <Button
                  key={item.id}
                  icon={item.icon}
                  onClick={() => open(item.id)}
                >
                  {item.label}
                </Button>
              ))}
              <Button
                onClick={() =>
                  run(async () => {
                    await api("logout", {});
                    if (me.demo) sessionStorage.demoExit = "1";
                    location.reload();
                  })
                }
              >
                <SymbolIcon name="logout" />
                Выйти
              </Button>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
  return <FileLinksProvider value={fileLinks}>{content}</FileLinksProvider>;
}
const siteFlags: Flag[] = [
  "view",
  "spaceCreate",
  "userCreate",
  "keys",
  "logs",
  "undo",
];
function AccountPermissions({
  account,
  spaces,
  current,
}: {
  account: Draft;
  spaces: Board["spaces"];
  current: User;
}) {
  const [admin, setAdmin] = state(!!account.admin);
  const available = spaces.filter(
    (s) => current.admin || s.owner === current.id,
  );
  const selection =
    account.access === "*" || (account.id && account.access === undefined)
      ? ["*"]
      : account.access?.filter((id) => available.some((s) => s.id === id)) ||
        [];
  const group = (site: boolean) => (
    <div className="permissions">
      {(Object.keys(flags) as Flag[])
        .filter((f) => siteFlags.includes(f) === site && can(current, f))
        .map((flag) => (
          <Checkbox
            key={flag}
            label={flag === "view" ? "Доступ к платформе" : flags[flag]}
            name="permissions"
            value={flag}
            defaultChecked={(account.permissions || defaults).includes(flag)}
          />
        ))}
    </div>
  );
  return (
    <>
      {current.admin && (
        <Checkbox
          name="admin"
          label="Администратор платформы"
          checked={admin}
          onChange={setAdmin}
        />
      )}
      {admin && (
        <p className="accessNote">
          Полный доступ ко всем пространствам, файлам и настройкам платформы.
        </p>
      )}
      <div hidden={admin}>
        <section className="accessGroup">
          <h3>Права на сайте</h3>
          {group(true)}
        </section>
        <section className="accessGroup">
          <MultiSearch
            field="access"
            initial={selection}
            create={!!current.admin}
            options={available.map((x) => ({ value: x.id, label: x.name }))}
          />
          <p className="accessNote">
            Можно оставить поле пустым. Владелец сможет пригласить пользователя
            в пространство или к отдельному файлу.
          </p>
          <details>
            <summary>Базовые права в выбранных пространствах</summary>
            <p className="accessNote">
              Роли, заданные владельцем пространства или файла, имеют приоритет.
            </p>
            {group(false)}
          </details>
        </section>
      </div>
    </>
  );
}
function Brand() {
  return <img className="wordmark" src={wordmark} alt="tetsu" />;
}
function Footer() {
  return (
    <footer className="siteFooter">
      <Brand />
      <a href="/privacy" target="_blank" rel="noopener">
        Политика конфиденциальности
      </a>
      <a href="/terms" target="_blank" rel="noopener">
        Пользовательское соглашение
      </a>
      <a
        href="https://cryals.github.io/tetsu/api/"
        target="_blank"
        rel="noopener"
      >
        Документация API
      </a>
      <a href="mailto:als@stopco.ru">als@stopco.ru</a>
    </footer>
  );
}
createRoot(document.getElementById("root")!).render(
  <>
    <App />
    <Footer />
  </>,
);

function Journal({
  refresh,
  undoAllowed,
}: {
  refresh: () => Promise<void>;
  undoAllowed: boolean;
}) {
  const [events, setEvents] = state<Entry[]>([]),
    [query, setQuery] = state(""),
    [category, setCategory] = state(""),
    [offset, setOffset] = state(0),
    [version, reload] = state(0),
    [error, setError] = state("");
  effect(() => {
    let active = true;
    const timer = setTimeout(
      () =>
        api(
          "audit?" +
            new URLSearchParams({ q: query, category, offset: String(offset) }),
        )
          .then((rows) => {
            if (active) setEvents(rows);
          })
          .catch((e) => setError(e.message)),
      150,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, category, offset, version]);
  async function undo(e: Entry) {
    if (
      !confirm(
        "Отменить действие «" + e.action + "»? Объектов: " + e.changes.length,
      )
    )
      return;
    try {
      await api("audit/" + e.id + "/undo", {});
      await refresh();
      setError("");
      setOffset(0);
      setQuery("");
      setCategory("change");
      reload((v) => v + 1);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <div className="journal">
      <div className="row">
        <Search
          value={query}
          onChange={(v) => {
            setQuery(v);
            setOffset(0);
          }}
          placeholder="Логин, объект или действие"
        />
        <Button
          icon="refresh"
          ariaLabel="Обновить"
          onClick={() => reload((v) => v + 1)}
        />
      </div>
      <div className="row">
        {Object.entries({
          "": "Все",
          change: "Изменения",
          click: "Клики",
          access: "Доступ",
        }).map(([v, title]) => (
          <Button
            size="small"
            key={v}
            selected={category === v}
            onClick={() => {
              setCategory(v);
              setOffset(0);
            }}
          >
            {title}
          </Button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {!events.length && <p>Записей нет</p>}
      {events.map((e) => (
        <article key={e.id}>
          <div className="row">
            <b>{e.actor}</b>
            <Label>{e.source}</Label>
            <small>{new Date(e.at).toLocaleString("ru")}</small>
            {undoAllowed && e.reversible && (
              <Button
                size="small"
                className="end"
                icon="undo"
                onClick={() => undo(e)}
              >
                Откатить
              </Button>
            )}
          </div>
          <p>
            {e.action} · {e.context}
          </p>
          {!!e.changes.length && (
            <details>
              <summary>До и после ({e.changes.length})</summary>
              <pre>{JSON.stringify(e.changes, null, 2)}</pre>
            </details>
          )}
        </article>
      ))}
      <div className="row">
        <Button disabled={!offset} onClick={() => setOffset(offset - 50)}>
          Назад
        </Button>
        <Button
          disabled={events.length < 50}
          onClick={() => setOffset(offset + 50)}
        >
          Далее
        </Button>
      </div>
    </div>
  );
}

function TagColor({ initial }: { initial: number }) {
  const [color, pick] = state(String(initial));
  return (
    <div className="picks">
      {["Индиго", "Синий", "Зелёный", "Жёлтый", "Золотой", "Красный"].map(
        (name, i) => (
          <Radio
            key={i}
            name="color"
            label={name}
            checked={color === String(i)}
            value={String(i)}
            onChange={pick}
          />
        ),
      )}
    </div>
  );
}
