import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Board, User, Space, WorkspaceFile, Notice } from "./models";
import { can, canAt } from "./permissions";
import { Button } from "./kit/components/button";
import { Icon } from "./kit/components/icons";
import { Input } from "./kit/components/forms";
import { Modal } from "./kit/components/overlays";
import {
  AccessPanel,
  Chat,
  Notifications,
  roles,
  type Api,
} from "./WorkspacePanels";
import wordmark from "./docs/assets/tetsu-texted.svg";
import "./workspace.css";

interface Props {
  data: Board;
  me: User;
  space?: Space;
  file?: WorkspaceFile;
  mine: boolean;
  navigate: (spaceId: string, fileId: string, mine?: boolean) => void;
  open: (kind: string, row?: any) => void;
  api: Api;
  refresh: () => Promise<unknown>;
  children: React.ReactNode;
}
type Kind = WorkspaceFile["type"];
type Command = {
  icon: string;
  label: string;
  run: () => void;
  danger?: boolean;
};
type Menu = { x: number; y: number; items: Command[] };
type FileAction =
  | { action: "create"; type: Kind; parent: string }
  | { action: "rename" | "delete" | "move"; file: WorkspaceFile };
const icons = { board: "view_kanban", doc: "description", folder: "folder" };
const labels = {
  board: "Новая доска",
  doc: "Новый документ",
  folder: "Новая папка",
};
const orderings = [
  "По имени от А до Я",
  "По имени от Я до А",
  "Сначала изменённые",
  "Сначала созданные",
  "Вручную",
];
const mime = "application/x-tetsu-file";
const tabMime = "application/x-tetsu-tab";
const DEFAULT_SIDE_WIDTH = 268;
const MIN_SIDE_WIDTH = 200;
const MAX_SIDE_WIDTH = 520;
const clampSideWidth = (w: number) =>
  Math.max(MIN_SIDE_WIDTH, Math.min(MAX_SIDE_WIDTH, Math.round(w)));
function getSideWidth() {
  const saved = Number(localStorage.explorerWidth);
  return Number.isFinite(saved) && saved >= MIN_SIDE_WIDTH
    ? clampSideWidth(saved)
    : DEFAULT_SIDE_WIDTH;
}
const editable = (s?: Space) => s?.role === "owner" || s?.role === "edit";
const first = (files: WorkspaceFile[], sid: string) =>
  files.find((f) => f.space === sid && f.type !== "folder")?.id || "";
function getIds(key: string): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(ids)) return ids.filter((id) => typeof id === "string");
  } catch {}
  return [];
}
function Tool({
  icon,
  label,
  click,
  selected,
}: {
  icon: string;
  label: string;
  click: (e: React.MouseEvent<HTMLButtonElement>) => void;
  selected?: boolean;
}) {
  return (
    <Button
      variant="ghost"
      size="small"
      selected={selected}
      icon={icon}
      ariaLabel={label}
      onClick={click}
    />
  );
}
function Popup({ menu, close }: { menu: Menu; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.style.left =
      Math.max(6, Math.min(menu.x, innerWidth - el.offsetWidth - 6)) + "px";
    el.style.top =
      Math.max(6, Math.min(menu.y, innerHeight - el.offsetHeight - 6)) + "px";
    el.querySelector("button")?.focus({ preventScroll: true });
  }, [menu]);
  useEffect(() => {
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", close);
    };
  }, [close]);
  return (
    <div
      className="ws-menu"
      ref={ref}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const nodes = Array.from(e.currentTarget.querySelectorAll("button"));
          const index = nodes.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          nodes
            .at((index + (e.key === "ArrowDown" ? 1 : -1)) % nodes.length)
            ?.focus();
        }
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
          close();
      }}
    >
      {menu.items.map((item) => (
        <Button
          variant="ghost"
          key={item.label}
          icon={item.icon}
          className={item.danger ? "ws-danger" : ""}
          onClick={() => {
            close();
            item.run();
          }}
        >
          {item.label}
        </Button>
      ))}
    </div>
  );
}
function parents(f: WorkspaceFile, files: WorkspaceFile[]) {
  const path: WorkspaceFile[] = [];
  let p = files.find((t) => t.id === f.parent);
  while (p && !path.includes(p)) {
    path.unshift(p);
    const id = p.parent;
    p = files.find((t) => t.id === id);
  }
  return path;
}
function FileModal({
  draft,
  space,
  files,
  close,
  submit,
  error,
  busy,
}: {
  draft: FileAction;
  space: Space;
  files: WorkspaceFile[];
  close: () => void;
  submit: (name: string, parent: string) => void;
  error: string;
  busy: boolean;
}) {
  const f = draft.action === "create" ? null : draft.file;
  const [name, change] = useState(f?.name || "");
  const [parent, move] = useState(
    draft.action === "create" ? draft.parent : draft.file.parent,
  );
  const title =
    draft.action === "create"
      ? labels[draft.type]
      : { rename: "Переименовать", delete: "Удалить", move: "Переместить" }[
          draft.action
        ] +
        " · " +
        draft.file.name;
  const destination = files.find((x) => x.id === parent);
  const folders = files.filter(
    (d) =>
      d.type === "folder" &&
      editable(d) &&
      d.id !== f?.id &&
      !parents(d, files).some((p) => p.id === f?.id),
  );
  return (
    <Modal open onClose={close} title={title} className="ws-modal">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(name.trim(), parent);
        }}
      >
        {draft.action === "delete" ? (
          <p>
            {f?.type === "board"
              ? "Доска будет удалена вместе с карточками и обсуждениями."
              : f?.type === "folder"
                ? "Будет удалена пустая папка."
                : "Документ будет удалён вместе с комментариями."}
          </p>
        ) : draft.action === "move" ? (
          <>
            <p>Права доступа могут измениться при переносе в другую папку.</p>
            <div className="ws-members">
              {[
                ...(editable(space) ? [{ id: "", name: space.name }] : []),
                ...folders.map((d) => ({
                  id: d.id,
                  name: [...parents(d, files), d]
                    .map((x) => x.name)
                    .join(" / "),
                })),
              ].map((d) => (
                <button
                  type="button"
                  className="ws-member"
                  key={d.id}
                  aria-pressed={d.id === parent}
                  onClick={() => move(d.id)}
                >
                  <Icon name={d.id ? "folder" : "layers"} />
                  <span className="ws-label">{d.name}</span>
                  {d.id === parent && <Icon name="check" />}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            {draft.action === "create" && (
              <div className="ws-line">
                <Icon name={destination ? "folder" : "layers"} />
                <span className="ws-label">
                  {destination?.name ?? space.name}
                </span>
              </div>
            )}
            <label>
              Название
              <Input
                required
                autoFocus
                value={name}
                onChange={change}
                maxLength={100}
                onFocus={(e) => e.target.select()}
              />
            </label>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="ws-line ws-end">
          <Button variant="ghost" onClick={close}>
            Отмена
          </Button>
          <Button
            loading={busy}
            variant={draft.action === "delete" ? "danger" : "primary"}
            type="submit"
            disabled={
              draft.action === "move"
                ? parent === f?.parent
                : draft.action !== "delete" && !name.trim()
            }
          >
            {
              {
                create: "Создать",
                rename: "Сохранить",
                move: "Переместить",
                delete: "Удалить",
              }[draft.action]
            }
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Workspace({
  data,
  me,
  space,
  file,
  mine,
  navigate,
  open,
  api,
  refresh,
  children,
}: Props) {
  const sid = space?.id ?? "";
  const active = mine ? "mine" : file?.id || "";
  const tabsKey = "tetsu:tabs:" + me.id;
  const pinnedKey = "tetsu:pinned-tabs:" + me.id;
  const collapsedKey = "tetsu:folders:" + me.id;
  const [tabIds, setTabs] = useState(() => getIds(tabsKey));
  const [pinnedIds, setPinned] = useState(() => getIds(pinnedKey));
  const [folded, setFolded] = useState(() => getIds(collapsedKey));
  const [hidden, hide] = useState(localStorage.explorerClosed === "1");
  const [mobile, drawer] = useState(false);
  const [search, showSearch] = useState(false);
  const [query, filter] = useState("");
  const [sort, setSort] = useState(() => {
    const raw = localStorage.fileSort;
    if (raw === undefined || raw === "") return 4;
    const n = Number(raw);
    return Number.isFinite(n) ? n : 4;
  });
  const [sideWidth, setSideWidth] = useState(getSideWidth);
  const [resizing, setResizing] = useState(false);
  const [menu, popup] = useState<Menu>();
  const [sharing, share] = useState<Space | WorkspaceFile>();
  const [draft, dialog] = useState<FileAction>();
  const [busy, working] = useState(false);
  const [error, fail] = useState("");
  const [message, tell] = useState("");
  const [dropping, drag] = useState<string>();
  const [fileDrop, setFileDrop] = useState<{
    id: string;
    mode: "before" | "after" | "inside";
  }>();
  const [tabDrop, setTabDrop] = useState<{
    id: string;
    side: "before" | "after";
  }>();
  const draggingTab = useRef<string>("");
  const draggingFile = useRef<string>("");
  const tabBar = useRef<HTMLDivElement>(null);
  const explorer = useRef<HTMLElement>(null);

  const byManual = (a: WorkspaceFile, b: WorkspaceFile) => {
    const ao = typeof a.order === "number" ? a.order : Number.MAX_SAFE_INTEGER;
    const bo = typeof b.order === "number" ? b.order : Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    if (a.type === "folder" && b.type !== "folder") return -1;
    if (a.type !== "folder" && b.type === "folder") return 1;
    return a.name.localeCompare(b.name, "ru", { numeric: true });
  };
  const files = data.files
    .filter((f) => f.space === sid)
    .sort((a, b) => {
      if (sort === 4) return byManual(a, b);
      if (a.type === "folder" && b.type !== "folder") return -1;
      if (a.type !== "folder" && b.type === "folder") return 1;
      if (sort >= 2) {
        const field = sort === 2 ? "updated" : "created";
        return b[field].localeCompare(a[field]);
      }
      return (
        (sort === 1 ? -1 : 1) *
        a.name.localeCompare(b.name, "ru", { numeric: true })
      );
    });
  const openIds = tabIds.filter(
    (id) =>
      id === "mine" ||
      data.files.some((f) => f.id === id && f.type !== "folder"),
  );
  if (active && !openIds.includes(active)) openIds.push(active);
  const pinnedSet = new Set(pinnedIds.filter((id) => openIds.includes(id)));
  const orderedTabs = [
    ...openIds.filter((id) => pinnedSet.has(id)),
    ...openIds.filter((id) => !pinnedSet.has(id)),
  ];
  const parentsOfFile = file ? parents(file, files) : [];
  const canCreate = editable(space);
  const createSpace = can(me, "view") && can(me, "spaceCreate");
  const folders = files.filter((f) => f.type === "folder");
  const contents = new Map<string, WorkspaceFile[]>();
  for (const f of files) {
    if (!contents.has(f.parent)) contents.set(f.parent, []);
    contents.get(f.parent)!.push(f);
  }
  const canMove = (f: WorkspaceFile) =>
    f.role === "owner" &&
    f.space === sid &&
    ((!!f.parent && canCreate) ||
      folders.some(
        (d) =>
          editable(d) &&
          d.id !== f.parent &&
          d.id !== f.id &&
          (f.type !== "folder" || !parents(d, files).includes(f)),
      ));
  const canReorderIn = (parentId: string) =>
    parentId ? editable(folders.find((d) => d.id === parentId)) : canCreate;
  const canDragFile = (f: WorkspaceFile) => canReorderIn(f.parent) || canMove(f);
  useEffect(() => {
    if (tabIds.join() !== openIds.join()) setTabs(openIds);
    localStorage.setItem(tabsKey, JSON.stringify(openIds));
  }, [tabsKey, tabIds, data.files, active]);
  useEffect(() => {
    const valid = pinnedIds.filter((id) => openIds.includes(id));
    if (valid.join() !== pinnedIds.join()) setPinned(valid);
    localStorage.setItem(pinnedKey, JSON.stringify(valid));
  }, [pinnedKey, pinnedIds, openIds.join()]);
  useEffect(() => {
    localStorage.setItem(collapsedKey, JSON.stringify(folded));
  }, [folded, collapsedKey]);
  useEffect(() => {
    setFolded((current) =>
      current.filter((id) => !parentsOfFile.some((f) => f.id === id)),
    );
    tabBar.current
      ?.querySelector("[aria-current]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    drawer(false);
    popup(undefined);
  }, [active, sid, file?.parent]);
  useEffect(() => {
    explorer.current?.querySelector(".ws-tree [aria-current]")?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [active, sid, mobile, hidden, folded]);
  useEffect(() => {
    filter("");
    showSearch(false);
  }, [sid]);
  function findFile() {
    hide(false);
    drawer(matchMedia("(max-width: 900px)").matches);
    showSearch(true);
    requestAnimationFrame(() =>
      explorer.current?.querySelector("input")?.focus(),
    );
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !draft && !sharing && !menu) drawer(false);
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k" &&
        !document.querySelector('[role="dialog"]')
      ) {
        e.preventDefault();
        findFile();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [draft, sharing, menu]);
  useEffect(() => {
    if (message) {
      const id = setTimeout(() => tell(""), 3500);
      return () => clearTimeout(id);
    }
  }, [message]);
  function go(id: string) {
    const destination = data.files.find((f) => f.id === id);
    drawer(false);
    navigate(destination?.space ?? sid, destination?.id || "", id === "mine");
  }
  function closeTab(id: string) {
    const ids = orderedTabs.filter((x) => x !== id);
    setTabs(ids);
    setPinned((cur) => cur.filter((x) => x !== id));
    if (id === active) go(ids[Math.max(0, orderedTabs.indexOf(id) - 1)] || "");
  }
  function togglePin(id: string) {
    setPinned((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id],
    );
  }
  function tabMenu(e: React.MouseEvent, id: string, f?: WorkspaceFile) {
    const isPinned = pinnedSet.has(id);
    const items: Command[] = [
      {
        icon: "push_pin",
        label: isPinned ? "Открепить вкладку" : "Закрепить вкладку",
        run: () => togglePin(id),
      },
      {
        icon: "close",
        label: "Закрыть вкладку",
        run: () => closeTab(id),
      },
    ];
    if (f) {
      items.push({
        icon: "link",
        label: "Копировать ссылку",
        run: () => copy(f),
      });
      if (f.role === "owner")
        items.push({
          icon: "person_add",
          label: "Пригласить и настроить доступ",
          run: () => share(f),
        });
      if (editable(f))
        items.push({
          icon: "edit",
          label: "Переименовать",
          run: () => manage({ action: "rename", file: f }),
        });
      if (canMove(f))
        items.push({
          icon: "drive_file_move",
          label: "Переместить",
          run: () => manage({ action: "move", file: f }),
        });
      if (f.role === "owner")
        items.push({
          icon: "delete",
          label: "Удалить",
          danger: true,
          run: () => manage({ action: "delete", file: f }),
        });
    }
    menuAt(e, items);
  }
  function visit(n: Notice) {
    const f = data.files.find((f) => f.id === n.file);
    if (f) {
      if (f.type === "folder") {
        setFolded((current) => current.filter((id) => id !== f.id));
        navigate(f.space, "");
      } else go(f.id);
    } else if (data.spaces.some((s) => s.id === n.space))
      navigate(n.space, first(data.files, n.space));
    else tell("Пространство больше недоступно");
  }
  function legacy(kind: string, row?: Space) {
    drawer(false);
    open(kind, row);
  }
  function menuAt(e: React.MouseEvent, items: Command[]) {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const rightClick = e.type === "contextmenu";
    popup({
      x: rightClick ? e.clientX : rect.left,
      y: rightClick ? e.clientY : rect.bottom + 3,
      items,
    });
  }
  function manage(d: FileAction) {
    fail("");
    dialog(d);
  }
  function create(type: Kind, parent = "") {
    manage({ action: "create", type, parent });
  }
  function creation(parent = ""): Command[] {
    return (["doc", "board", "folder"] as const).map((type) => ({
      label: labels[type],
      icon: type === "folder" ? "create_new_folder" : icons[type],
      run: () => create(type, parent),
    }));
  }
  async function copy(f: WorkspaceFile) {
    try {
      await navigator.clipboard.writeText(
        location.origin +
          location.pathname +
          "#file=" +
          encodeURIComponent(f.id),
      );
      tell("Ссылка скопирована");
    } catch {
      tell("Не удалось скопировать ссылку");
    }
  }
  function options(e: React.MouseEvent, f: WorkspaceFile) {
    const items: Command[] = [];
    if (f.type === "folder") {
      items.push({
        icon: "folder_open",
        label: folded.includes(f.id) ? "Раскрыть" : "Свернуть",
        run: () => toggle(f),
      });
      if (editable(f)) items.push(...creation(f.id));
    } else {
      if (active !== f.id)
        items.push({
          icon: icons[f.type],
          label: "Открыть",
          run: () => go(f.id),
        });
      items.push({
        icon: "link",
        label: "Копировать ссылку",
        run: () => copy(f),
      });
    }
    if (f.role === "owner")
      items.push({
        icon: "person_add",
        label: "Пригласить и настроить доступ",
        run: () => share(f),
      });
    if (editable(f))
      items.push({
        icon: "edit",
        label: "Переименовать",
        run: () => manage({ action: "rename", file: f }),
      });
    if (canMove(f))
      items.push({
        icon: "drive_file_move",
        label: "Переместить",
        run: () => manage({ action: "move", file: f }),
      });
    if (f.role === "owner")
      items.push({
        icon: "delete",
        label: "Удалить",
        danger: true,
        run: () => manage({ action: "delete", file: f }),
      });
    menuAt(e, items);
  }
  function spaceMenu(e: React.MouseEvent) {
    const items: Command[] = [
      {
        label: "Сменить пространство",
        icon: "layers",
        run: () => legacy("workspace"),
      },
    ];
    if (space?.role === "owner")
      items.push({
        label: "Доступ к пространству",
        icon: "group_add",
        run: () => share(space),
      });
    if (
      space &&
      (canAt(me, "spaceEdit", space) || canAt(me, "spaceDelete", space))
    )
      items.push({
        label: "Настройки пространства",
        icon: "settings",
        run: () => legacy("spaces", space),
      });
    if (createSpace)
      items.push({
        label: "Новое пространство",
        icon: "add",
        run: () => legacy("spaces"),
      });
    menuAt(e, items);
  }
  function sortMenu(e: React.MouseEvent) {
    const items: Command[] = orderings.map((label, i) => ({
      label,
      icon: i === sort ? "check" : i < 2 ? "sort_by_alpha" : "schedule",
      run: () => {
        setSort(i);
        localStorage.fileSort = i;
      },
    }));
    if (folders.length)
      items.push({
        label: "Свернуть все папки",
        icon: "unfold_less",
        run: () =>
          setFolded([
            ...folded.filter((id) => !folders.some((f) => f.id === id)),
            ...folders.map((f) => f.id),
          ]),
      });
    menuAt(e, items);
  }
  async function submit(name: string, parent: string) {
    if (!draft || busy) return;
    working(true);
    fail("");
    try {
      if (draft.action === "create") {
        const created: WorkspaceFile = await api("files", {
          name,
          space: sid,
          type: draft.type,
          parent,
        });
        await refresh();
        setFolded((ids) => ids.filter((id) => id !== parent));
        filter("");
        if (created.type !== "folder") {
          navigate(sid, created.id);
        }
      } else {
        const f = draft.file;
        if (draft.action === "delete") {
          await api("files/" + f.id, undefined, "DELETE");
          if (openIds.includes(f.id)) closeTab(f.id);
        } else {
          await api(
            "files/" + f.id,
            draft.action === "move" ? { parent } : { name },
            "PATCH",
          );
          if (draft.action === "move")
            setFolded((ids) => ids.filter((id) => id !== parent));
        }
        await refresh();
      }
      dialog(undefined);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      working(false);
    }
  }
  function clearFileDrag() {
    drag(undefined);
    setFileDrop(undefined);
    draggingFile.current = "";
  }
  function dropTarget(parent: string, enabled: boolean) {
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes(mime)) return;
        e.stopPropagation();
        if (!enabled) {
          drag(undefined);
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setFileDrop(undefined);
        drag(parent);
      },
      onDrop: async (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes(mime)) return;
        e.preventDefault();
        e.stopPropagation();
        const sourceId =
          e.dataTransfer.getData(mime) || draggingFile.current;
        clearFileDrag();
        if (!enabled) return;
        const f = files.find((t) => t.id === sourceId);
        const folder = folders.find((d) => d.id === parent);
        if (
          !f ||
          parent === f.id ||
          parent === f.parent ||
          (folder && parents(folder, files).includes(f))
        )
          return;
        try {
          await api("files/" + f.id, { parent }, "PATCH");
          setFolded((ids) => ids.filter((id) => id !== parent));
          await refresh();
        } catch (e) {
          tell((e as Error).message);
        }
      },
    };
  }
  function fileNodeDropHandlers(targetFile: WorkspaceFile) {
    const isFolder = targetFile.type === "folder";
    const canDropInside = isFolder && editable(targetFile);
    const canDropSibling = !query && canReorderIn(targetFile.parent);
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes(mime)) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = rect.height
          ? (e.clientY - rect.top) / rect.height
          : 0.5;
        let mode: "before" | "after" | "inside" | undefined;
        if (canDropInside && (!canDropSibling || (ratio > 0.28 && ratio < 0.72)))
          mode = "inside";
        else if (canDropSibling) mode = ratio < 0.5 ? "before" : "after";
        if (!mode) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        drag(undefined);
        setFileDrop({ id: targetFile.id, mode });
      },
      onDragLeave: (e: React.DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setFileDrop((cur) => (cur?.id === targetFile.id ? undefined : cur));
      },
      onDrop: async (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes(mime)) return;
        e.preventDefault();
        e.stopPropagation();
        const sourceId =
          e.dataTransfer.getData(mime) || draggingFile.current;
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = rect.height
          ? (e.clientY - rect.top) / rect.height
          : 0.5;
        let mode: "before" | "after" | "inside" | undefined;
        if (canDropInside && (!canDropSibling || (ratio > 0.28 && ratio < 0.72)))
          mode = "inside";
        else if (canDropSibling) mode = ratio < 0.5 ? "before" : "after";
        clearFileDrag();
        if (!mode) return;
        const source = files.find((t) => t.id === sourceId);
        if (!source || source.id === targetFile.id) return;
        if (mode === "inside") {
          if (
            targetFile.id === source.parent ||
            parents(targetFile, files).includes(source)
          )
            return;
          try {
            await api("files/" + source.id, { parent: targetFile.id }, "PATCH");
            setFolded((ids) => ids.filter((id) => id !== targetFile.id));
            await refresh();
          } catch (e) {
            tell((e as Error).message);
          }
          return;
        }
        const targetParent = targetFile.parent;
        const targetFolder = folders.find((d) => d.id === targetParent);
        if (
          targetFolder &&
          parents(targetFolder, files).includes(source)
        )
          return;
        const siblings = (contents.get(targetParent) || []).filter(
          (x) => x.id !== source.id,
        );
        const targetIndex = siblings.findIndex((x) => x.id === targetFile.id);
        if (targetIndex < 0) return;
        const insertAt = mode === "before" ? targetIndex : targetIndex + 1;
        siblings.splice(insertAt, 0, source);
        const ids = siblings.map((x) => x.id);
        try {
          if (source.parent !== targetParent) {
            await api("files/" + source.id, { parent: targetParent }, "PATCH");
            setFolded((cur) => cur.filter((id) => id !== targetParent));
          }
          await api("files/reorder", {
            space: sid,
            parent: targetParent,
            ids,
          });
          setSort(4);
          localStorage.fileSort = "4";
          await refresh();
        } catch (e) {
          tell((e as Error).message);
        }
      },
    };
  }
  function startResize(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = sideWidth;
    setResizing(true);
    let current = startWidth;
    const move = (ev: PointerEvent) => {
      current = clampSideWidth(startWidth + (ev.clientX - startX));
      setSideWidth(current);
    };
    const up = () => {
      setResizing(false);
      localStorage.explorerWidth = String(current);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }
  function reorderTabs(
    sourceId: string,
    targetId: string,
    side: "before" | "after",
  ) {
    if (!sourceId || !targetId || sourceId === targetId) return;
    if (pinnedSet.has(sourceId) !== pinnedSet.has(targetId)) return;
    const next = orderedTabs.filter((id) => id !== sourceId);
    const targetIndex = next.indexOf(targetId);
    if (targetIndex < 0) return;
    next.splice(side === "before" ? targetIndex : targetIndex + 1, 0, sourceId);
    setTabs(next);
    if (pinnedSet.has(sourceId)) {
      setPinned(next.filter((id) => pinnedSet.has(id)));
    }
  }
  function toggle(f: WorkspaceFile) {
    if (f.type !== "folder") {
      go(f.id);
      return;
    }
    if (query) {
      filter("");
      setFolded((ids) =>
        ids.filter(
          (id) => id !== f.id && !parents(f, files).some((x) => x.id === id),
        ),
      );
      return;
    }
    setFolded((ids) =>
      ids.includes(f.id) ? ids.filter((id) => id !== f.id) : [...ids, f.id],
    );
  }
  function renderFile(f: WorkspaceFile): React.ReactNode {
    const folder = f.type === "folder";
    const expanded = folder && !folded.includes(f.id);
    const dropState = fileDrop?.id === f.id ? fileDrop.mode : undefined;
    return (
      <li key={f.id}>
        <div
          className={
            "ws-line ws-node ws-" +
            f.type +
            (active === f.id ? " is-current" : "") +
            (dropState === "inside" || dropping === f.id ? " ws-drop" : "") +
            (dropState === "before" ? " ws-drop-before" : "") +
            (dropState === "after" ? " ws-drop-after" : "")
          }
          onContextMenu={(e) => options(e, f)}
          draggable={canDragFile(f)}
          onDragStart={(e) => {
            draggingFile.current = f.id;
            e.dataTransfer.setData(mime, f.id);
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={clearFileDrag}
          {...fileNodeDropHandlers(f)}
        >
          <button
            className="ws-name"
            type="button"
            title={f.name}
            aria-expanded={folder ? expanded : undefined}
            aria-current={active === f.id ? "page" : undefined}
            onClick={() => toggle(f)}
          >
            {folder && (
              <Icon
                name={expanded ? "expand_more" : "chevron_right"}
                size={14}
              />
            )}
            <Icon name={expanded ? "folder_open" : icons[f.type]} size={17} />
            <span className="ws-label">{f.name}</span>
          </button>
          <Tool
            label={"Действия · " + f.name}
            icon="more_horiz"
            click={(e) => options(e, f)}
          />
        </div>
        {expanded && !query && <ul>{contents.get(f.id)?.map(renderFile)}</ul>}
      </li>
    );
  }
  const list = files.filter((f) =>
    query
      ? f.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
      : !f.parent,
  );
  const done = new Set(data.columns.filter((c) => c.done).map((c) => c.id));
  const myCount = data.tasks.filter(
    (t) => t.assignees.includes(me.id) && !done.has(t.column),
  ).length;

  return (
    <div
      className={
        "ws-shell" +
        (hidden ? " ws-hidden" : "") +
        (mobile ? " ws-mobile" : "") +
        (resizing ? " is-resizing" : "")
      }
      style={{ "--ws-side-w": sideWidth + "px" } as React.CSSProperties}
    >
      {mobile && <div className="ws-backdrop" onClick={() => drawer(false)} />}
      <aside className="ws-side" ref={explorer} aria-label="Обозреватель">
        <div className="ws-line ws-brand">
          <img className="wordmark" src={wordmark} alt="tetsu" />
          <Tool
            icon="search"
            label="Поиск файлов (Ctrl+K)"
            selected={search}
            click={() => {
              showSearch(!search);
              filter("");
            }}
          />
          <Tool
            icon="left_panel_close"
            label="Скрыть панель"
            click={() => {
              if (matchMedia("(max-width: 900px)").matches) drawer(false);
              else {
                localStorage.explorerClosed = "1";
                hide(true);
              }
            }}
          />
        </div>
        <div className="ws-quick">
          <button
            type="button"
            className={"ws-name" + (mine ? " is-current" : "")}
            onClick={() => go("mine")}
          >
            <Icon name="task_alt" size={18} />
            <span className="ws-label">Мои задачи</span>
            {myCount > 0 && <span className="ws-count">{myCount}</span>}
          </button>
        </div>
        <div className="ws-line ws-files-head">
          <span className="ws-label">Файлы</span>
          {canCreate && (
            <>
              <Tool
                icon="note_add"
                label={labels.doc}
                click={() => create("doc")}
              />
              <Tool
                icon="view_kanban"
                label={labels.board}
                click={() => create("board")}
              />
              <Tool
                icon="create_new_folder"
                label={labels.folder}
                click={() => create("folder")}
              />
            </>
          )}
          <Tool icon="sort" label="Сортировка файлов" click={sortMenu} />
        </div>
        {search && (
          <div className="ws-search">
            <Input
              autoFocus
              icon="search"
              value={query}
              placeholder="Найти файл…"
              onChange={filter}
            />
          </div>
        )}
        <div
          className={"ws-tree" + (dropping === "" ? " ws-drop" : "")}
          {...dropTarget("", canCreate)}
          onContextMenu={(e) => {
            if (canCreate && !e.defaultPrevented) menuAt(e, creation());
          }}
        >
          <ul>{list.map(renderFile)}</ul>
          {!list.length && (
            <p>{query ? "Ничего не найдено" : "Нет доступных файлов"}</p>
          )}
        </div>
        {space && space.role !== "none" && (
          <Chat key={sid} space={space} users={data.users} api={api} me={me} />
        )}
        <div className="ws-line ws-space" onContextMenu={spaceMenu}>
          <button
            type="button"
            className="ws-name"
            title="Пространства"
            onClick={() => legacy("workspace")}
          >
            <Icon name="layers" size={19} />
            <span className="ws-label">{space?.name || "Пространства"}</span>
            <Icon name="unfold_more" />
          </button>
          {space?.role === "owner" && (
            <Tool
              icon="group_add"
              label="Доступ к пространству"
              click={() => share(space)}
            />
          )}
          <Tool icon="more_horiz" label="Меню пространства" click={spaceMenu} />
        </div>
        <div className="ws-line ws-account">
          <button
            type="button"
            className="ws-name"
            title="Аккаунт"
            onClick={() => legacy("profile")}
          >
            <span className="ws-initial">
              {me.login[0]?.toLocaleUpperCase()}
            </span>
            <span className="ws-label">{me.login}</span>
          </button>
          <Notifications api={api} visit={visit} me={me} users={data.users} />
          <Tool
            icon="settings"
            label="Настройки аккаунта"
            click={() => legacy("profile")}
          />
        </div>
      </aside>
      <div
        className="ws-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Изменить ширину боковой панели"
        title="Потяните, чтобы изменить ширину (двойной клик - сброс)"
        onPointerDown={startResize}
        onDoubleClick={() => {
          setSideWidth(DEFAULT_SIDE_WIDTH);
          localStorage.explorerWidth = String(DEFAULT_SIDE_WIDTH);
        }}
      />
      <div className="ws-body">
        <div className="ws-line ws-tabs">
          <Button
            className="ws-reopen"
            icon="left_panel_open"
            variant="ghost"
            ariaLabel="Открыть панель"
            onClick={() => {
              if (matchMedia("(max-width: 900px)").matches) drawer(true);
              else {
                localStorage.explorerClosed = "0";
                hide(false);
              }
            }}
          />
          <div className="ws-tabs-scroll" ref={tabBar}>
            {orderedTabs.map((id) => {
              const f = data.files.find((t) => t.id === id);
              const name = f?.name ?? "Мои задачи";
              const project = data.spaces.find((s) => s.id === f?.space);
              const isPinned = pinnedSet.has(id);
              const dropSide = tabDrop?.id === id ? tabDrop.side : undefined;
              return (
                <div
                  key={id}
                  className={
                    "ws-tab ws-line" +
                    (id === active ? " is-active" : "") +
                    (isPinned ? " is-pinned" : "") +
                    (dropSide === "before" ? " is-drop-before" : "") +
                    (dropSide === "after" ? " is-drop-after" : "")
                  }
                  draggable
                  onDragStart={(e) => {
                    draggingTab.current = id;
                    e.dataTransfer.setData(tabMime, id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes(tabMime)) return;
                    if (
                      draggingTab.current &&
                      pinnedSet.has(draggingTab.current) !== isPinned
                    )
                      return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const side =
                      e.clientX < rect.left + rect.width / 2
                        ? "before"
                        : "after";
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    setTabDrop({ id, side });
                  }}
                  onDragLeave={(e) => {
                    if (
                      !e.currentTarget.contains(e.relatedTarget as Node | null)
                    )
                      setTabDrop((cur) => (cur?.id === id ? undefined : cur));
                  }}
                  onDrop={(e) => {
                    if (!e.dataTransfer.types.includes(tabMime)) return;
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const side =
                      e.clientX < rect.left + rect.width / 2
                        ? "before"
                        : "after";
                    const sourceId =
                      e.dataTransfer.getData(tabMime) || draggingTab.current;
                    draggingTab.current = "";
                    setTabDrop(undefined);
                    reorderTabs(sourceId, id, side);
                  }}
                  onDragEnd={() => {
                    draggingTab.current = "";
                    setTabDrop(undefined);
                  }}
                  onContextMenu={(e) => tabMenu(e, id, f)}
                  onAuxClick={(e) => {
                    if (e.button === 1) closeTab(id);
                  }}
                >
                  <button
                    type="button"
                    className="ws-name"
                    aria-current={id === active ? "page" : undefined}
                    aria-label={isPinned ? name : undefined}
                    title={project ? project.name + " / " + name : name}
                    onClick={() => go(id)}
                  >
                    <Icon name={f ? icons[f.type] : "task_alt"} size={16} />
                    {!isPinned && <span className="ws-label">{name}</span>}
                  </button>
                  {!isPinned && (
                    <Tool
                      icon="close"
                      label={"Закрыть · " + name}
                      click={() => closeTab(id)}
                    />
                  )}
                </div>
              );
            })}
          </div>
          {canCreate && (
            <Tool
              icon="add"
              label="Создать"
              click={(e) => menuAt(e, creation())}
            />
          )}
        </div>
        <div className="ws-line ws-path">
          <div className="ws-history">
            <Tool
              icon="arrow_back"
              label="Назад"
              click={() => history.back()}
            />
            <Tool
              icon="arrow_forward"
              label="Вперёд"
              click={() => history.forward()}
            />
          </div>
          <div className="ws-breadcrumb">
            {mine ? (
              <span>Мои задачи</span>
            ) : (
              <>
                <button type="button" onClick={() => legacy("workspace")}>
                  {space?.name || "Пространства"}
                </button>
                {parentsOfFile.map((p) => (
                  <React.Fragment key={p.id}>
                    <Icon name="chevron_right" size={14} />
                    <span>{p.name}</span>
                  </React.Fragment>
                ))}
                {file && (
                  <>
                    <Icon name="chevron_right" size={14} />
                    <strong>{file.name}</strong>
                  </>
                )}
              </>
            )}
          </div>
          {file && !mine && (
            <>
              {file.role === "owner" ? (
                <Button
                  variant="ghost"
                  size="small"
                  className="ws-share"
                  ariaLabel="Поделиться"
                  icon="person_add"
                  onClick={() => share(file)}
                >
                  Поделиться
                </Button>
              ) : (
                <span className="ws-role">{roles[file.role]}</span>
              )}
              <Tool
                icon="more_horiz"
                label="Меню файла"
                click={(e) => options(e, file)}
              />
            </>
          )}
        </div>
        {file || mine ? (
          children
        ) : (
          <div className="ws-empty">
            <Icon name="folder_open" size={38} />
            <h2>{space?.name || "Нет доступных пространств"}</h2>
            {!space && !createSpace && (
              <p>Попросите владельца пригласить вас.</p>
            )}
            {space && files.some((f) => f.type !== "folder") && (
              <Button variant="ghost" icon="folder" onClick={findFile}>
                Открыть файл
              </Button>
            )}
            {canCreate &&
              creation().map((item) => (
                <Button
                  key={item.label}
                  variant="ghost"
                  icon={item.icon}
                  onClick={item.run}
                >
                  {item.label}
                </Button>
              ))}
            {!space && createSpace && (
              <Button
                variant="primary"
                icon="add"
                onClick={() => legacy("spaces")}
              >
                Новое пространство
              </Button>
            )}
          </div>
        )}
      </div>
      {menu && <Popup menu={menu} close={() => popup(undefined)} />}
      {draft && space && (
        <FileModal
          draft={draft}
          space={space}
          files={files}
          close={() => dialog(undefined)}
          submit={submit}
          busy={busy}
          error={error}
        />
      )}
      {sharing && (
        <AccessPanel
          target={sharing}
          api={api}
          refresh={refresh}
          close={() => share(undefined)}
        />
      )}
      {message && (
        <div className="ws-toast" role="status">
          {message}
        </div>
      )}
    </div>
  );
}
