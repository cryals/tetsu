import { can, allowed, flagFor } from "./permissions.ts";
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
};
function safe(row?: Stored) {
  if (!row || row.deleted) return null;
  const { password, secret, ...rest } = row;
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
          allowed(u, req.body.space)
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
      rateLimit({ limit: 300, windowMs: 60000 }),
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
    app.get("/api/audit", (req, res) => {
      const { q = "", category = "", offset = 0 } = req.query;
      res.json(
        history(
          "",
          String(q).slice(0, 150),
          String(category),
          Math.max(0, Number(offset) | 0),
          !req.user.admin && Array.isArray(req.user.access)
            ? req.user.access
            : null,
        ),
      );
    });
    app.post("/api/audit/:id/undo", (req, res) => {
      const entry: Entry | null = history(req.params.id);
      if (
        !can(req.user, "undo") ||
        (!req.user.admin &&
          (!allowed(req.user, entry?.space) ||
            entry?.changes.some(
              (c) =>
                !can(
                  req.user,
                  flagFor(
                    (c.before || c.after)!.kind!,
                    !c.before ? "DELETE" : !c.after ? "POST" : "PATCH",
                  ),
                ),
            )))
      )
        return res.status(403).json({ error: "Нет права на откат" });
      if (!entry?.reversible)
        return res.status(400).json({ error: "Действие нельзя отменить" });
      const conflict = () =>
        res
          .status(409)
          .json({
            error: "Состояние изменилось. Сначала отмените связанные действия.",
          });
      const next = new Map(data);
      const rows: Stored[] = [];
      for (const c of entry.changes) {
        if (!isDeepStrictEqual(safe(data.get(c.id)), c.after))
          return conflict();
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
        if (x.kind === "columns" && x.space) hasColumn.add(x.space);
        if (x.kind === "comments" && next.get(x.task!)?.kind !== "tasks")
          return conflict();
        if (
          x.kind === "tasks" &&
          (next.get(x.column!)?.space !== x.space ||
            x.tags!.some((id) => next.get(id)?.space !== x.space))
        )
          return conflict();
      }
      for (const x of next.values())
        if (x.kind === "spaces") {
          spaces++;
          if (!hasColumn.has(x.id)) return conflict();
        }
      if (!spaces) return conflict();
      res.json(record(req, "Откат", rows, entry.id, "change"));
    });
  }
  return { record, change, routes };
}
