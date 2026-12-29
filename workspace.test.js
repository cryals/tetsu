import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { openStore } from "./storage.ts";
import { migrate } from "./workspaceApi.ts";

function temp() {
  const dir = mkdtempSync(join(tmpdir(), "tetsu-files-"));

  return dir;
}

test("pre-files data migrates once and keeps its original task and column ids", async (t) => {
  const dir = temp();
  const store = await openStore(dir, null);
  t.after(async () => {
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  store.commit(
    { kind: "users", id: "a", admin: true },
    { kind: "users", id: "u" },
    { kind: "spaces", id: "s", name: "Design" },
    { kind: "columns", id: "c", space: "s" },
    { kind: "tasks", id: "t", space: "s", column: "c" },
    {
      id: "log:1",
      actorId: "u",
      action: "Создание",
      changes: [{ after: { id: "s" } }],
    },
  );
  migrate(store);
  migrate(store);
  const files = [...store.data.values()].filter((x) => x.kind === "files");
  assert.equal(files.length, 1);
  assert.equal(files[0].owner, "u");
  assert.equal(store.data.get("s").owner, "u");
  assert.equal(store.data.get("c").board, files[0].id);
  assert.equal(store.data.get("t").board, files[0].id);
});

test("workspace inheritance, file-only access, notifications and revocation", async (t) => {
  const env = {
    ...process.env,
    PORT: "0",
    HOST: "127.0.0.1",
    DATA_DIR: temp(),
    MYSQL_HOST: "",
    ADMIN_PASSWORD: "start-testing",
  };
  const proc = spawn(process.execPath, ["server.ts"], { env });
  t.after(async () => {
    if (proc.kill()) await once(proc, "exit");
    rmSync(env.DATA_DIR, { recursive: true, force: true });
  });
  const port = (await once(proc.stdout, "data"))[0]
    .toString()
    .trim()
    .split(" ")
    .pop();
  function client() {
    let cookie = "";
    return async (method, path, body, status = 200) => {
      const response = await fetch(
        "http://127.0.0.1:" + port + "/api/" + path,
        {
          method,
          headers: {
            cookie,
            "X-Board": "1",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        },
      );
      if (response.headers.has("set-cookie"))
        cookie = response.headers.get("set-cookie").split(";")[0];
      const result = await response.json();
      assert.equal(
        response.status,
        status,
        method + " " + path + " " + JSON.stringify(result),
      );
      return result;
    };
  }
  const admin = client(),
    guest = client();
  await admin("POST", "login", {
    login: "admin",
    password: env.ADMIN_PASSWORD,
  });
  await admin("POST", "password", {
    current: env.ADMIN_PASSWORD,
    password: "new-secret-123",
  });
  const user = await admin(
    "POST",
    "users",
    { login: "guest", permissions: ["view", "logs", "undo", "userCreate"] },
    201,
  );
  await guest("POST", "login", { login: "guest", password: user.temporary });
  await guest("POST", "password", {
    current: user.temporary,
    password: "my-password",
  });
  assert.deepEqual((await guest("GET", "board")).spaces, []);
  const initial = await admin("GET", "board");
  const space = initial.spaces[0].id;
  const create = (name, type, parent = "") =>
    admin("POST", "files", { space, name, type, parent }, 201);
  const folder = await create("Private", "folder");
  const board = await create("Sprint", "board", folder.id);
  const doc = await create("Notes", "doc", folder.id);
  const second = await create("Child", "folder", folder.id);
  await admin("PATCH", "files/" + folder.id, { parent: second.id }, 400);
  await admin("DELETE", "files/" + folder.id, {}, 409);
  const column = (await admin("GET", "columns?board=" + board.id))[0].id;
  const hidden = await admin(
    "POST",
    "tasks",
    { title: "HiddenTitle", space, column: initial.columns[0].id },
    201,
  );
  await admin("POST", "chat/" + space, { text: "private" }, 201);
  const share = (id, role) =>
    admin("POST", "access/" + id, { user: user.id, role });
  await share(board.id, "comment");
  const limited = await guest("GET", "board");
  assert.deepEqual(
    limited.spaces.map((x) => x.role),
    ["none"],
  );
  assert.deepEqual(
    limited.files.map((x) => x.id),
    [board.id],
  );
  assert.equal(limited.files[0].parent, "");
  assert.equal(limited.columns.length, 4);
  assert.deepEqual(limited.tasks, []);
  assert.equal(JSON.stringify(limited).includes(folder.id), false);
  await guest("GET", "tasks/" + hidden.id, undefined, 404);
  await guest("GET", "chat/" + space, undefined, 403);
  await guest("POST", "tasks", { title: "create", column, space }, 403);
  await guest("POST", "users", { login: "other", access: [space] }, 403);
  await guest(
    "POST",
    "access/" + board.id,
    { user: user.id, role: "edit" },
    403,
  );
  const task = await admin(
    "POST",
    "tasks",
    { title: "VisibleTitle", space, column, assignees: [user.id] },
    201,
  );
  await guest("POST", "comments", { text: "ok", task: task.id }, 201);
  assert.equal((await guest("GET", "notifications")).length, 2);
  await guest("POST", "notifications/read", {});
  assert.ok((await guest("GET", "notifications")).every((x) => x.read));
  await share(board.id, null);
  await share(folder.id, "edit");
  assert.equal((await guest("GET", "files/" + doc.id)).role, "edit");
  await guest("PATCH", "tasks/" + task.id, { title: "Changed" });
  await guest(
    "PATCH",
    "tasks/" + task.id,
    { column: initial.columns[0].id },
    400,
  );
  await guest("PATCH", "tasks/" + hidden.id, { column }, 403);
  await share(space, "comment");
  await guest("POST", "chat/" + space, { text: "hello" }, 201);
  await admin("POST", "chat/" + space, { text: "@guest welcome" }, 201);
  assert.ok((await guest("GET", "notifications")).some((x) => !x.read));
  await share(board.id, "none");
  await guest("GET", "files/" + board.id, undefined, 404);
  await guest("GET", "tasks/" + task.id, undefined, 404);
  await guest("POST", "comments", { task: task.id, text: "revoked" }, 403);
  const history = JSON.stringify(await guest("GET", "audit"));
  assert.equal(history.includes(task.id), false);
  assert.ok(
    (await guest("GET", "notifications")).every((x) => x.file !== board.id),
  );
  const owned = await guest(
    "POST",
    "files",
    { name: "Mine", space, parent: folder.id, type: "doc" },
    201,
  );
  await guest("PUT", "documents/" + owned.id, {
    version: 0,
    text: "SecretDocBody",
  });
  // Non-admin file owner cannot enumerate unrelated users via GET /api/access/:id
  const hiddenUser = await admin(
    "POST",
    "users",
    { login: "stranger", permissions: ["view"] },
    201,
  );
  const ownedMembers = await guest("GET", "access/" + owned.id);
  assert.equal(
    ownedMembers.some((m) => m.id === hiddenUser.id),
    false,
  );
  // Non-admin cannot distinguish admin accounts from nonexistent logins via POST /api/access/:id
  const errAdmin = await guest(
    "POST",
    "access/" + owned.id,
    { login: "admin", role: "view" },
    404,
  );
  const errMissing = await guest(
    "POST",
    "access/" + owned.id,
    { login: "no-such-user", role: "view" },
    404,
  );
  assert.equal(errAdmin.error, errMissing.error);
  // Reorder skips files hidden from the caller
  const hiddenBefore = await admin("GET", "files/" + board.id);
  await guest("POST", "files/reorder", {
    space,
    parent: folder.id,
    ids: [owned.id, doc.id],
  });
  const hiddenAfter = await admin("GET", "files/" + board.id);
  assert.equal(hiddenAfter.order, hiddenBefore.order);
  assert.equal(hiddenAfter.updated, hiddenBefore.updated);
  // Non-space-owner cannot invite an outsider without access to the space
  await guest(
    "POST",
    "access/" + owned.id,
    { login: "stranger", role: "view" },
    404,
  );
  // Space owner/admin can invite by exact login
  const invitedList = await admin("POST", "access/" + owned.id, {
    login: "stranger",
    role: "view",
  });
  assert.ok(invitedList.some((m) => m.id === hiddenUser.id && m.role === "view"));
  // Revoking folder and space access revokes access even to files created by guest
  await share(folder.id, "none");
  await share(space, "none");
  assert.deepEqual((await guest("GET", "board")).files, []);
  assert.deepEqual((await guest("GET", "board")).spaces, []);
  await guest("GET", "access/" + owned.id, undefined, 403);
  await guest("PUT", "documents/" + owned.id, { version: 1, text: "nope" }, 403);
  await guest("DELETE", "files/" + owned.id, {}, 403);
  // Deleting a document does not leak its body into the audit log
  await admin("DELETE", "files/" + owned.id, {});
  const auditAfterDelete = JSON.stringify(await admin("GET", "audit"));
  assert.equal(auditAfterDelete.includes("SecretDocBody"), false);
});
