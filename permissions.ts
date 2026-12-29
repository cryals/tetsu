import type { Scope } from "./models.ts";
export const flags = {
  view: "Просмотр",
  taskCreate: "Создание карточек",
  taskEdit: "Редактирование карточек",
  taskDelete: "Удаление карточек",
  comments: "Комментарии",
  chatDelete: "Удаление чужих сообщений в чате",
  tagCreate: "Создание тегов",
  tagEdit: "Редактирование тегов",
  tagDelete: "Удаление тегов",
  columnCreate: "Создание колонок",
  columnEdit: "Редактирование колонок",
  columnDelete: "Удаление колонок",
  spaceCreate: "Создание пространств",
  spaceEdit: "Переименование пространств",
  spaceDelete: "Удаление пространств",
  userCreate: "Создание пользователей",
  logs: "Чтение логов",
  undo: "Откат изменений",
  keys: "Личные ключи API",
};
export type Flag = keyof typeof flags;
export type Access = {
  admin?: boolean;
  permissions?: Flag[];
  access?: "*" | string[];
};
export const defaults: Flag[] = ["view", "taskCreate", "taskEdit", "comments"];
export function can(u: Access, flag: Flag) {
  return !!u.admin || (u.permissions ?? defaults).includes(flag);
}
export function canAt(u: Access, flag: Flag, target?: Scope) {
  if (!target || !can(u, "view") || target.role === "none") return false;
  if (u.admin || flag === "view") return true;
  if (target.legacy) return can(u, flag);
  if (target.role === "owner") return true;
  if (flag === "spaceEdit" || flag === "spaceDelete") return false;
  if (flag === "chatDelete") return can(u, "chatDelete");
  return (
    target.role === "edit" || (target.role === "comment" && flag === "comments")
  );
}
export function allowed(u: Access, id: string | undefined) {
  return (
    can(u, "view") &&
    !!id &&
    (u.admin ||
      u.access === undefined ||
      u.access === "*" ||
      u.access.includes(id))
  );
}
export function flagFor(kind: string, method: string): Flag {
  if (kind === "keys") return "keys";
  if (kind === "users") return "userCreate";
  if (kind === "comments") return "comments";
  return (kind.slice(0, -1) +
    (method === "POST"
      ? "Create"
      : method === "PATCH"
        ? "Edit"
        : "Delete")) as Flag;
}
