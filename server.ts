import { legalPage } from "./legal.ts";

import { can, canAt, defaults, flags, type Flag } from "./permissions.ts";
import type { Stored, User } from "./models.ts";
import type { Request, Response, NextFunction } from "express";
import { audit } from "./audit.ts";
import { collaboration } from "./collaboration.ts";
import {
  migrate,
  check,
  str,
  rights,
  canChange,
  pub,
  remove,
  workspace,
  notice,
} from "./workspaceApi.ts";
declare global {
  namespace Express {
    interface Request {
      user: User;
      sid?: string;
      keyName?: string;
    }
  }
}
import express from "express";
import { rateLimit } from "express-rate-limit";
import { randomBytes, createHash, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { openStore } from "./storage.ts";
import { make, space, sample } from "./seed.ts";
const env = process.env,
  demo = process.argv.includes("--demo"),
  app = express();
const store = await openStore(
  demo ? env.DEMO_DATA_DIR || "demo-data" : env.DATA_DIR || "data",
  !demo && env.MYSQL_HOST
    ? {
        host: env.MYSQL_HOST,
        user: env.MYSQL_USER,
        password: env.MYSQL_PASSWORD,
        database: env.MYSQL_DATABASE,
        charset: "utf8mb4",
      }
    : null,
);
const { data, commit, close } = store;
const events = audit(store);
const { record, change, routes } = events;
const all = (k: string) => [...data.values()].filter((r) => r.kind === k);
const random = () => randomBytes(32).toString("base64url");
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const hash = async (p: string, salt = random()) =>
  salt +
  "." +
  ((await promisify(scrypt)(p, salt, 64)) as Buffer).toString("hex");
if (!data.size) {
  if (
    !demo &&
    !(
      env.ADMIN_PASSWORD &&
      env.ADMIN_PASSWORD.length >= 10 &&
      env.ADMIN_PASSWORD.length <= 256
    )
  )
    throw Error("Set ADMIN_PASSWORD (10+ characters)");
  const admin = make("users", {
    login: demo ? "Алексей Лебедев" : "admin",
    admin: true,
    disabled: false,
    mustChange: !demo,
    password: await hash(demo ? random() : env.ADMIN_PASSWORD!),
  });
  commit(...(demo ? sample(admin) : [admin, ...space("Основное", admin.id)]));
}
migrate(store);
const sessions = new Map();
setInterval(() => {
  for (const [id, s] of sessions) if (s.until < Date.now()) sessions.delete(id);
}, 600000).unref();
function get(id: string, k: string) {
  const r = data.get(id);
  check(r?.kind === k, "Объект не найден", 404);
  return r;
}
function revoke(u: Stored) {
  for (const [k, v] of sessions) if (v.user === u.id) sessions.delete(k);
}
function start(res: Response, u: Stored) {
  const token = random();
  sessions.set(token, { user: u.id, until: Date.now() + 86400000 });
  res.cookie("sid", token, {
    httpOnly: true,
    sameSite: "strict",
    secure: !demo && env.SECURE_COOKIE === "true",
    maxAge: 86400000,
  });
  return res.json({ ...pub(u), demo });
}
if (env.TRUST_PROXY === "1" && !demo) app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use("/api/documents", express.json({ limit: "2mb" }));
app.use("/api", express.json({ limit: "128kb" }), (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (req.method !== "GET")
    check(
      req.get("X-Board") === "1" || req.get("Authorization"),
      "Нужен X-Board: 1",
      403,
    );
  req.body ??= {};
  check(typeof req.body === "object" && !Array.isArray(req.body));
  next();
});
app.post(
  "/api/login",
  rateLimit({ windowMs: 60000, limit: 30 }),
  async (req, res) => {
    const { login, password } = req.body;
    const u = all("users").find((r) => r.login === login);
    check(
      typeof password === "string" &&
        u?.password &&
        !u.disabled &&
        timingSafeEqual(
          Buffer.from(await hash(password, u.password!.split(".")[0])),
          Buffer.from(u.password),
        ) &&
        data.get(u.id) === u,
      "Неверный логин или пароль",
      401,
    );
    req.user = u as User;
    record(req, "Вход");
    start(res, u);
  },
);
if (demo)
  app.post("/api/demo", (req, res) =>
    start(
      res,
      all("users").find((u) => u.admin)!,
    ),
  );
app.use("/api", (req, res, next) => {
  const sid = req.headers.cookie?.match(/(?:^|; *)sid=([^;]+)/)?.[1],
    session = sessions.get(sid),
    auth = req.get("Authorization");
  const u = data.get(
    auth
      ? all("keys").find(
          (k) =>
            auth.startsWith("Bearer ") && k.secret === digest(auth.slice(7)),
        )?.owner
      : session?.until > Date.now()
        ? session.user
        : null,
  );
  check(
    u && !u.disabled && (!auth || can(u, "keys")),
    "Войдите в аккаунт",
    401,
  );
  req.user = u as User;
  if (auth) {
    req.keyName = all("keys").find(
      (k) => k.secret === digest(auth.slice(7)),
    )?.name;
    if (req.method === "GET" && !req.path.startsWith("/audit"))
      record(req, "Чтение", [], req.path.slice(0, 200));
  }
  req.sid = sid;
  if (u.mustChange)
    check(
      ["/password", "/me", "/logout"].includes(req.path),
      "Смените пароль",
      403,
    );
  next();
});
routes(app);
workspace(app, store, events);
collaboration(app, store, record, (u, id) => {
  const doc = data.get(id);
  return doc?.kind === "files" && doc.type === "doc"
    ? rights(data, u, doc).role
    : "none";
});
app.get("/api/me", (req, res) => res.json({ ...pub(req.user), demo }));
app.post("/api/logout", (req, res) => {
  record(req, "Выход");
  sessions.delete(req.sid);
  res.clearCookie("sid").json({ ok: true });
});
app.post("/api/password", async (req, res) => {
  const { body: b, headers } = req;
  const u = get(req.user.id, "users");
  check(
    !headers.authorization &&
      typeof b.password === "string" &&
      b.password.length >= 10 &&
      b.password.length <= 256,
    "Пароль от 10 до 256 символов",
  );
  check(
    (await hash(b.password, u.password!.split(".")[0])) !== u.password,
    "Выберите другой пароль",
  );
  const updated = { ...u, password: await hash(b.password), mustChange: false };
  check(data.get(u.id) === u);
  record(req, "Смена пароля", [
    updated,
    ...all("keys")
      .filter((k) => k.owner === u.id)
      .map(remove),
  ]);
  revoke(u);
  start(res, updated);
});
const kinds = [
  "spaces",
  "columns",
  "tags",
  "tasks",
  "comments",
  "users",
  "keys",
];
function snapshot(u: User) {
  const files = all("files").filter((f) => rights(data, u, f).role !== "none");
  const fileIds = new Set(files.map((f) => f.id));
  const roots = new Set(files.map((f) => f.space));
  const memberSpaces = all("spaces").filter(
    (s) => rights(data, u, s).role !== "none",
  );
  const spaces = new Set(memberSpaces.map((s) => s.id));
  const tasks = all("tasks").filter((t) => fileIds.has(t.board!));
  const taskIds = new Set(tasks.map((t) => t.id));
  const tagIds = new Set(tasks.flatMap((t) => t.tags ?? []));
  const users = all("users").flatMap((x) => {
    const memberOf = memberSpaces
      .filter((s) => rights(data, x, s).role !== "none")
      .map((s) => s.id);
    const shared = files.filter((f) => rights(data, x, f).role !== "none");
    const boardIds = shared.filter((f) => f.type === "board").map((f) => f.id);
    if (u.admin || x.id === u.id) return [{ ...pub(x), memberOf, boardIds }];
    return memberOf.length || shared.length
      ? [{ id: x.id, login: x.login, disabled: x.disabled, memberOf, boardIds }]
      : [];
  });
  return {
    spaces: all("spaces")
      .filter((s) => spaces.has(s.id) || roots.has(s.id))
      .map((s) => ({ ...pub(s), ...rights(data, u, s) })),
    files: files.map((f) => ({
      ...pub(f),
      parent: fileIds.has(f.parent!) ? f.parent : "",
      ...rights(data, u, f),
    })),
    tasks,
    columns: all("columns").filter((c) => fileIds.has(c.board!)),
    comments: all("comments").filter((c) => taskIds.has(c.task!)),
    tags: all("tags").filter((t) => spaces.has(t.space!) || tagIds.has(t.id)),
    users,
    keys: can(u, "keys")
      ? all("keys")
          .filter((k) => k.owner === u.id)
          .map(pub)
      : [],
  };
}
app.get("/api/board", (req, res) => res.json(snapshot(req.user)));
app.get("/api/:kind{/:id}", ({ params: { kind, id }, user, query }, res) => {
  check(kinds.includes(kind) || kind === "files", "Нет ресурса", 404);
  const items: Record<string, Stored[]> = snapshot(user);
  const rows = items[kind].filter(
    (r) =>
      (!query.space || r.space === query.space) &&
      (!query.board || r.board === query.board) &&
      (!query.task || r.task === query.task),
  );
  if (!id) return res.json(rows);
  const r = rows.find((r) => r.id === id);
  check(r, "Нет объекта", 404);
  res.json(r);
});
app.all("/api/:kind{/:id}", async (req, res) => {
  const {
    params: { kind: k, id },
    user: u,
    method,
    body: b,
  } = req;
  check(
    kinds.includes(k) &&
      ((method === "POST" && !id) ||
        (id && ["PATCH", "DELETE"].includes(method))),
    "Нет метода",
    405,
  );
  const prev = id ? get(id, k) : null;
  const r = prev ? { ...prev } : make(k, {});
  const name = () => str(b.name ?? r.name, 80);

  if (k === "users") {
    check(
      u.admin || (!prev && !b.admin),
      "Только администратор может менять права",
      403,
    );
  }
  if (!prev) {
    if (k === "comments") r.task = b.task;
    if (k === "tags" || k === "columns" || k === "tasks") r.space = b.space;
    if (k === "tasks") r.board = get(b.column, "columns").board;
    if (k === "columns")
      r.board =
        b.board ??
        all("files").find(
          (f) =>
            f.type === "board" &&
            f.space === b.space &&
            rights(data, u, f).role !== "none",
        )?.id;
  }
  if (k === "columns" || k === "tasks") {
    const board = data.get(r.board!);
    check(
      board?.kind === "files" &&
        board.type === "board" &&
        board.space === r.space &&
        (b.board === undefined || b.board === board.id),
      "Другая доска",
    );
  }
  check(canChange(data, u, r, method), "Нет права на это действие", 403);
  if (k === "keys")
    check(
      !req.headers.authorization && (!prev || r.owner === u.id),
      "Нужна личная сессия",
      403,
    );
  if (method === "DELETE") {
    check(k !== "users", "Отключите аккаунт через PATCH");
    if (k === "columns")
      check(
        !all("tasks").some((t) => t.column === id) &&
          all(k).filter((c) => c.board === r.board).length > 1,
        "Оставьте хотя бы одну колонку и перенесите задачи",
      );
    let changes: Stored[] = [remove(r)];
    if (k === "spaces") {
      check(all(k).length > 1, "Оставьте хотя бы одно пространство");
      check(
        all("files")
          .filter((f) => f.space === id)
          .every((f) => rights(data, u, f).role !== "none"),
        "Нельзя удалить пространство с недоступными файлами",
        403,
      );
      changes.push(
        ...[...data.values()].filter((t) => t.space === id).map(remove),
      );
    }
    if (k === "spaces" || k === "tasks")
      changes.push(
        ...all("comments")
          .filter((c) => c.task === id || data.get(c.task!)?.space === id)
          .map(remove),
      );
    if (k === "tags") {
      check(
        all("tasks")
          .filter((t) => t.tags?.includes(id!))
          .every((t) => canChange(data, u, t, "PATCH")),
        "Тег используется в задачах, которые нельзя редактировать",
        403,
      );
      changes.push(
        ...all("tasks")
          .filter((t) => t.tags!.includes(id!))
          .map((t) => ({ ...t, tags: t.tags!.filter((x) => x !== id) })),
      );
    }
    change(req, ...changes);
    return res.json({ ok: true });
  }
  let token,
    temporary,
    extra: Stored[] = [];
  if (k === "users") {
    check(!prev || r.id !== u.id, "Нельзя изменить себя");
    if (!prev || b.reset === true) {
      temporary = random().slice(0, 18);
      r.password = await hash(temporary);
      r.mustChange = true;
      check(
        data.get(u.id) === u && (!prev || data.get(id!) === prev),
        "Повторите запрос",
        409,
      );
    }
    r.login = str(b.login ?? r.login, 60);
    check(
      !all(k).some(
        (x) => x.id !== id && x.login!.toLowerCase() === r.login!.toLowerCase(),
      ),
      "Логин занят",
      409,
    );

    if (!prev || b.permissions !== undefined) {
      const grants = b.permissions ?? defaults.filter((p) => can(u, p));
      check(
        Array.isArray(grants) &&
          grants.every((p) => typeof p === "string" && Object.hasOwn(flags, p)),
        "Неизвестные права",
      );
      check(
        grants.every((p) => can(u, p)),
        "Нельзя передавать отсутствующие права",
        403,
      );
      r.permissions = [...new Set<Flag>(grants)];
    }
    if (!prev || b.access !== undefined) {
      const ids = b.access ?? [];
      check(
        ids === "*" ||
          (Array.isArray(ids) &&
            ids.every(
              (id) => typeof id === "string" && data.get(id)?.kind === "spaces",
            )),
        "Укажите существующие пространства",
      );
      check(
        u.admin ||
          (Array.isArray(ids) &&
            ids.every((id) => data.get(id)?.owner === u.id)),
        "Нельзя передать доступ к чужой доске",
        403,
      );
      r.access = ids === "*" ? "*" : [...new Set<string>(ids)];
    }
    r.admin = b.admin ?? r.admin ?? false;
    r.disabled = b.disabled ?? r.disabled ?? false;
    check(typeof r.admin === "boolean" && typeof r.disabled === "boolean");
    if (temporary || r.disabled || prev?.admin !== r.admin) {
      revoke(r);
      extra = all("keys")
        .filter((t) => t.owner === id)
        .map(remove);
    }
  } else if (k === "keys") {
    r.name = name();
    r.owner = u.id;
    if (!prev) {
      token = "tetsu_" + random();
      r.secret = digest(token);
    }
  } else if (k === "spaces") {
    r.name = name();
    if (!prev) {
      const [s, ...cols] = space(r.name, u.id);
      change(req, s, ...cols);
      return res.status(201).json({ ...pub(s), ...rights(data, u, s) });
    }
  } else if (k === "comments") {
    r.task = get(r.task ?? b.task, "tasks").id;
    r.text = str(b.text, 5000);
    r.author ??= u.id;
    r.created ??= new Date().toISOString();
  } else {
    r.space = get(r.space ?? b.space, "spaces").id;
    if (k !== "tasks") r.name = name();
    if (k === "columns") {
      r.done = b.done ?? r.done ?? false;
      check(typeof r.done === "boolean");
    }
    if (k === "tags") {
      check(
        !all("tags").some(
          (t) =>
            t.id !== id &&
            t.space === r.space &&
            t.name?.toLowerCase() === r.name?.toLowerCase(),
        ),
        "Тег уже существует",
        409,
      );
      r.color = b.color ?? r.color ?? 0;
      check(
        typeof r.color === "number" &&
          Number.isInteger(r.color) &&
          r.color >= 0 &&
          r.color < 6,
      );
    } else {
      r.order = b.order ?? r.order ?? Date.now();
      check(Number.isFinite(r.order));
    }
    if (k === "tasks") {
      r.title = str(b.title ?? r.title, 200);
      r.description = str(b.description ?? r.description ?? "", 20000, 0);
      r.column = get(b.column ?? r.column, "columns").id;
      check(data.get(r.column)!.board === r.board, "Другая доска");
      for (const field of ["tags", "assignees"] as const) {
        const arr = b[field] ?? r[field] ?? [];
        check(Array.isArray(arr) && arr.length <= 100);
        r[field] = [...new Set(arr)];
        for (const x of r[field]) {
          const v = get(x, field === "tags" ? "tags" : "users");
          check(
            field === "tags"
              ? v.space === r.space &&
                  (rights(data, u, data.get(r.space)).role !== "none" ||
                    all("tasks").some(
                      (t) => t.board === r.board && t.tags?.includes(x),
                    ))
              : (!v.disabled &&
                  rights(data, v, data.get(r.board!)).role !== "none") ||
                  prev?.assignees?.includes(x),
          );
        }
      }
      r.due = b.due ?? r.due ?? "";
      check(
        typeof r.due === "string" &&
          (!r.due ||
            (/^\d{4}-\d\d-\d\d$/.test(r.due) &&
              Number.isFinite(Date.parse(r.due)) &&
              new Date(r.due).toISOString().startsWith(r.due))),
        "Неверная дата",
      );
      if (b.newTags !== undefined) {
        check(Array.isArray(b.newTags) && b.newTags.length <= 100);
        if (b.newTags.length)
          check(
            rights(data, u, data.get(r.space)).role !== "none",
            "Нет доступа к тегам",
            403,
          );
        for (const raw of b.newTags) {
          const name = str(raw, 80);
          let tag = [...all("tags"), ...extra].find(
            (t) =>
              t.space === r.space &&
              t.name?.toLowerCase() === name.toLowerCase(),
          );
          if (!tag) {
            check(
              canAt(u, "tagCreate", rights(data, u, data.get(r.space))),
              "Нет права на создание тегов",
              403,
            );
            tag = make("tags", { name, space: r.space, color: 0 });
            extra.push(tag);
          }
          if (!r.tags!.includes(tag.id)) r.tags!.push(tag.id);
        }
        check(r.tags!.length <= 100);
      }
    }
  }
  if (k === "tasks" || k === "comments") {
    const task = k === "tasks" ? r : get(r.task!, "tasks");
    const notify =
      task.assignees?.filter(
        (id) =>
          id !== u.id &&
          (k === "comments" ? !prev : !prev?.assignees?.includes(id)),
      ) || [];
    for (const id of notify)
      extra.push(
        notice(
          id,
          task.space!,
          u.login +
            (k === "tasks"
              ? " назначил вам задачу «"
              : " оставил комментарий к «") +
            task.title +
            "»",
          task.board,
        ),
      );
  }
  change(req, r, ...extra);
  res
    .status(prev ? 200 : 201)
    .json({
      ...pub(r),
      ...(k === "spaces" ? rights(data, u, r) : {}),
      token,
      temporary,
    });
});
app.use("/api", (_, res) => res.sendStatus(404));
app.get("/privacy", (_, res) => res.type("html").send(legalPage("privacy")));
app.get("/terms", (_, res) => res.type("html").send(legalPage("terms")));
app.use("/brand", express.static("docs/assets"));
app.get("/api.md", (_, res) =>
  res.redirect("https://cryals.github.io/tetsu/api/"),
);
app.use(express.static("dist"));
app.use(
  (
    e: { status?: number; message: string; type?: string },
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({
      error: e.status
        ? e.type
          ? "Проверьте JSON и размер запроса"
          : e.message
        : "Ошибка сервера",
    });
  },
);
const server = app.listen(
  Number(env.PORT || 3000),
  demo ? "127.0.0.1" : env.HOST || "127.0.0.1",
  () =>
    console.log(
      "Listening",
      (server.address() as import("node:net").AddressInfo).port,
    ),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () =>
    server.close(async () => {
      await close();
      process.exit();
    }),
  );
