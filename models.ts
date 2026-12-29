import type { Access } from "./permissions.ts";
export type Role = "none" | "view" | "comment" | "edit" | "owner";
export type Scope = { role: Role; legacy?: boolean };
export type Space = Named & Scope & { owner: string };
export type WorkspaceFile = Space & {
  space: string;
  parent: string;
  order?: number;
  created: string;
  updated: string;
  type: "doc" | "board" | "folder";
};
export type AccessMember = Scope & {
  id: string;
  login: string;
  admin: boolean;
  override: Role | null;
};
export type ChatMessage = {
  id: string;
  author: string;
  created: string;
  text: string;
  space: string;
  reactions?: Record<string, string[]>;
  readBy?: string[];
};
export type Notice = {
  id: string;
  text: string;
  space: string;
  file: string;
  created: string;
  read: boolean;
};
export type Entity = Access & {
  id: string;
  kind: string;
  name: string;
  login: string;
  admin: boolean;
  disabled: boolean;
  mustChange: boolean;
  space: string;
  board: string;
  file: string;
  read: boolean;
  type: WorkspaceFile["type"];
  parent: string;
  updated: string;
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
  Access & { demo?: boolean; memberOf?: string[]; boardIds?: string[] };
export type Task = Pick<
  Entity,
  | "id"
  | "title"
  | "description"
  | "space"
  | "board"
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
  columns: (Named & Pick<Entity, "space" | "board" | "order" | "done">)[];
  spaces: Space[];
  files: WorkspaceFile[];
  keys: Named[];
  comments: Pick<Entity, "id" | "task" | "author" | "created" | "text">[];
};
export type Draft = Partial<Entity> & { temporary?: string; token?: string };
export type Stored = Partial<Entity> & {
  grants?: Record<string, Role>;
  reactions?: Record<string, string[]>;
  readBy?: string[];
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
