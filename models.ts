import type { Access } from "./permissions.ts";
export type Entity = Access & {
  id: string;
  kind: string;
  name: string;
  login: string;
  admin: boolean;
  disabled: boolean;
  mustChange: boolean;
  space: string;
  order: number;
  done: boolean;
  color: number;
  title: string;
  description: string;
  due: string;
  column: string;
  tags: string[];
  assignees: string[];
  task: string;
  author: string;
  created: string;
  text: string;
  owner: string;
};
export type User = Pick<
  Entity,
  "id" | "login" | "admin" | "disabled" | "mustChange"
> &
  Access & { demo?: boolean; memberOf?: string[] };
export type Task = Pick<
  Entity,
  | "id"
  | "title"
  | "description"
  | "space"
  | "column"
  | "order"
  | "due"
  | "tags"
  | "assignees"
>;
export type Tag = Pick<Entity, "id" | "name" | "color" | "space">;
export type Named = { id: string; name: string };
export type Board = {
  users: User[];
  tasks: Task[];
  tags: Tag[];
  columns: (Named & Pick<Entity, "space" | "order" | "done">)[];
  spaces: Named[];
  keys: Named[];
  comments: Pick<Entity, "id" | "task" | "author" | "created" | "text">[];
};
export type Draft = Partial<Entity> & { temporary?: string; token?: string };
export type Stored = Partial<Entity> & {
  id: string;
  password?: string;
  secret?: string;
  deleted?: boolean;
};
export type Change = {
  id: string;
  before: Stored | null;
  after: Stored | null;
};
export type Entry = {
  space?: string;
  id: string;
  at: string;
  actor: string;
  actorId: string;
  source: string;
  action: string;
  context: string;
  category: string;
  changes: Change[];
  reversible: boolean;
  search: string;
};
