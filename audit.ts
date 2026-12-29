import { can } from "./permissions.ts";
import { canChange, rights, boardId } from "./workspaceApi.ts";
import type { Request, Express } from "express";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Stored, Entry } from "./models.ts";
import type { openStore } from "./storage.ts";
import { rateLimit } from "express-rate-limit";
const labels: Record<string, string> = {
  users: "Аккаунт",
  keys: "Ключ API",
  tasks: "Задача",
  spaces: "Пространство",
  columns: "Колонка",
  tags: "Тег",
  comments: "Комментарий",
  files: "Файл",
  chat: "Чат",
  documents: "Документ",
};
function safe(row?: Stored): Stored | null {
  if (!row || row.deleted) return null;
  const { password, secret, ...rest } = row;
  if (rest.kind === "documents") {
    const { text: _t, updates: _u, threads: _th, ...meta } = rest as Stored & {
      text?: unknown;
      updates?: unknown;
      threads?: unknown;
    };
    return meta;
  }
  if (rest.kind === "chat") {
    const { text: _t, ...meta } = rest;
    return meta;
  }
  return rest;
}
export function audit(store: Awaited<ReturnType<typeof openStore>>) {
  const { data, commit, history } = store;
  function record(
    req: Request,
    action: string,
    rows: Stored[] = [],
    context = "",
    category = "access",
  ) {
    const u = req.user;
    const changes = rows.map((row) => ({
      id: row.id,
      before: safe(data.get(row.id)),
      after: safe(row),
    }));
    const item = changes[0]?.after || changes[0]?.before;
    if (item?.kind) {
      const parent = data.get(item.task || "");
      const board = data.get(item.space || parent?.space || "");
      context = [
        context,
        board?.name,
        parent?.title,
        labels[item.kind],
        item.title || item.name || item.login || item.text?.slice(0, 100),
      ]
        .filter(Boolean)
        .join(" / ");
      if (item.kind === "tasks" && item.column)
        context += " → " + (data.get(item.column)?.name || item.column);
    }
    const source = req.headers.authorization
      ? "API · " + (req.keyName || "Bearer")
      : "Сайт";
    const space =
      item?.kind === "spaces"
        ? item.id
        : item?.space ||
          data.get(item?.task || "")?.space ||
          (category === "click" &&
          typeof req.body.space === "string" &&
          rights(data, u, data.get(req.body.space)).role !== "none"
            ? req.body.space
            : undefined);
    const e: Entry = {
      space,
      id: "log:" + randomUUID(),
      at: new Date().toISOString(),
      actor: u.login,
      actorId: u.id,
      action,
      category,
      source,
      context,
      changes,
      reversible:
        category === "change" &&
        changes.length > 0 &&
        changes.every((c) => {
          const kind = (c.after || c.before)?.kind;
          return kind !== "documents" && kind !== "chat";
        }) &&
        changes.some((c) => !isDeepStrictEqual(c.before, c.after)),
      search: [
        u.login,
        u.id,
        source,
        action,
        context,
        ...changes.map((c) => c.id),
      ]
        .join(" ")
        .toLowerCase(),
    };
    commit(...rows, e);
    return e;
  }
  function change(req: Request, ...rows: Stored[]) {
    const action =
      req.method === "DELETE"
        ? "Удаление"
        : req.method === "POST"
          ? "Создание"
          : req.body.reset === true && req.params.kind === "users"
            ? "Сброс пароля"
            : "Изменение";
    record(
      req,
      action,
      rows,
      "",
      ["keys", "users"].includes(String(req.params.kind)) ? "access" : "change",
    );
  }
  function routes(app: Express) {
    app.post(
      "/api/click",
      rateLimit({
        limit: 120,
        windowMs: 60000,
        keyGenerator: (req) => req.user?.id || "anon",
      }),
      (req, res) => {
        const { target, context } = req.body;
        if (
          req.headers.authorization ||
          typeof target !== "string" ||
          typeof context !== "string"
        )
          return res.sendStatus(400);
        record(
          req,
          "Клик · " + target.slice(0, 140),
          [],
          context.slice(0, 250),
          "click",
        );
        res.json({ ok: true });
      },
    );
    app.use("/api/audit", (req, res, next) => {
      if (!can(req.user, "logs") || !can(req.user, "view"))
        return res.status(403).json({ error: "Нет доступа к журналу" });
      next();
    });
    // Never reveal historical bodies or title strings from a revoked file.
    function readable(u: Request["user"], entry: Entry) {
      if (u.admin) return true;
      if (entry.category === "click") return false;
      const scope = rights(data, u, data.get(entry.space!));
      if (scope.role === "none") return false;
      if (scope.role === "owner") return true;
      if (!entry.changes.length) return false;
      return entry.changes.every((c) => {
        const row = c.after || c.before;
        if (!row || row.grants || c.before?.grants) return false;
        if (row.kind === "chat" || row.kind === "tags") return true;
        if (row.kind === "notices") return row.owner === u.id;
        const id =
          row.kind === "files" ? row.id : row.file || boardId(data, row);
        return !!id && rights(data, u, data.get(id)).role !== "none";
      });
    }
    app.get("/api/audit", (req, res) => {
      const { q = "", category = "", offset = 0 } = req.query;
      const spaces = req.user.admin
        ? null
        : [...data.values()]
            .filter(
              (x) =>
                x.kind === "spaces" &&
                rights(data, req.user, x).role !== "none",
            )
            .map((x) => x.id);
      const page = history(
        "",
        String(q).slice(0, 150),
        String(category),
        Math.max(0, Number(offset) | 0),
        spaces,
        req.user.admin ? undefined : (e) => readable(req.user, e),
      );
      res.json(page);
    });
    app.post("/api/audit/:id/undo", (req, res) => {
      const entry: Entry | null = history(req.params.id);
      if (
        !entry ||
        !can(req.user, "undo") ||
        !readable(req.user, entry) ||
        (!req.user.admin &&
          rights(data, req.user, data.get(entry.space!)).role !== "owner" &&
          entry.changes.some((c) => {
            const row = c.before || c.after;
            return (
              !row ||
              !["tasks", "columns", "tags", "comments"].includes(row.kind!) ||
              (row.kind === "comments" && row.author !== req.user.id) ||
              !canChange(
                data,
                req.user,
                row,
                !c.before ? "DELETE" : !c.after ? "POST" : "PATCH",
              )
            );
          }))
      )
        return res.status(403).json({ error: "Нет права на откат" });
      if (!entry?.reversible)
        return res.status(400).json({ error: "Действие нельзя отменить" });
      const conflict = () =>
        res.status(409).json({
          error: "Состояние изменилось. Сначала отмените связанные действия.",
        });
      const next = new Map(data);
      const rows: Stored[] = [];
      for (const c of entry.changes) {
        const current = safe(data.get(c.id));
        if (current?.kind === "notices" && c.after) current.read = c.after.read;
        if (!isDeepStrictEqual(current, c.after)) return conflict();
        if (c.before) next.set(c.id, c.before);
        else next.delete(c.id);
        rows.push(c.before || { id: c.id, deleted: true });
      }
      const hasColumn = new Set<string>(),
        tagNames = new Set<string>();
      let spaces = 0;
      for (const x of next.values()) {
        if (x.space && next.get(x.space)?.kind !== "spaces") return conflict();
        if (x.kind === "tags") {
          const key = x.space + "/" + x.name?.toLowerCase();
          if (tagNames.has(key)) return conflict();
          tagNames.add(key);
        }
        if (x.kind === "files" && x.parent) {
          const seen = new Set<string>([x.id]);
          for (let parent = x.parent; parent;) {
            const f = next.get(parent);
            if (seen.has(parent) || f?.type !== "folder" || f.space !== x.space)
              return conflict();
            seen.add(parent);
            parent = f.parent || "";
          }
        }
        if (x.file && next.get(x.file)?.space !== x.space) return conflict();
        if (x.kind === "columns") {
          const board = next.get(x.board!);
          if (board?.type !== "board" || board.space !== x.space)
            return conflict();
          hasColumn.add(board.id);
        }
        if (x.kind === "comments" && next.get(x.task!)?.kind !== "tasks")
          return conflict();
        if (
          x.kind === "tasks" &&
          (next.get(x.column!)?.space !== x.space ||
            next.get(x.column!)?.board !== x.board ||
            x.tags!.some((id) => next.get(id)?.space !== x.space))
        )
          return conflict();
      }
      for (const x of next.values())
        if (x.kind === "spaces") spaces++;
        else if (
          x.kind === "files" &&
          x.type === "board" &&
          !hasColumn.has(x.id)
        )
          return conflict();
      if (!spaces) return conflict();
      res.json(record(req, "Откат", rows, entry.id, "change"));
    });
  }
  return { record, change, routes };
}
