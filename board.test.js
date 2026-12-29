import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import mysql from "mysql2/promise";
import { openStore } from "./storage.ts";
function dir(t) {
  const path = mkdtempSync(join(tmpdir(), "tetsu-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
test("batch, retry after restart, newer edits survive acknowledgement", async (t) => {
  const path = dir(t);
  let fail = true,
    store;
  const batches = [];
  t.mock.method(mysql, "createPool", () => ({
    end() {},
    async query(sql, args) {
      if (!args) return [[]];
      if (fail) throw Error("offline");
      batches.push(args[0]);
      if (batches.length === 1) store.commit({ id: "1", v: 99 });
    },
  }));
  store = await openStore(path, {});
  for (let i = 0; i < 105; i++) store.commit({ id: String(i), v: 1 });
  store.commit({ id: "0", v: 2 });
  await assert.rejects(store.close(), /offline/);
  fail = false;
  store = await openStore(path, {});
  assert.equal(store.data.get("0").v, 2);
  await store.close();
  assert.deepEqual(
    batches.map((b) => b.length),
    [100, 6],
  );
  assert.equal(JSON.parse(batches[1].find((x) => x[0] === "1")[1]).v, 99);
});
test("onboarding, API, board lifecycle and revocation", async (t) => {
  t.after(async () => {
    if (proc.kill()) await once(proc, "exit");
  });
  const proc = spawn(process.execPath, ["server.ts"], {
    env: {
      ...process.env,
      PORT: "0",
      HOST: "127.0.0.1",
      DATA_DIR: dir(t),
      MYSQL_HOST: "",
      ADMIN_PASSWORD: "start-testing",
    },
  });
  const port = (await once(proc.stdout, "data"))[0]
    .toString()
    .trim()
    .split(" ")
    .pop();
  let cookie = "",
    token = "";
  async function call(method, path, body, status = 200) {
    const res = await fetch("http://127.0.0.1:" + port + "/api/" + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token
          ? { Authorization: "Bearer " + token }
          : { cookie, "X-Board": "1" }),
      },
      body: JSON.stringify(body),
    });
    if (res.headers.has("set-cookie"))
      cookie = res.headers.get("set-cookie").split(";")[0];
    const value = await res.json();
    assert.equal(res.status, status, path + " " + JSON.stringify(value));
    return value;
  }
  const origin = "http://127.0.0.1:" + port;
  for (const [path, title] of [
    ["privacy", "Политика конфиденциальности"],
    ["terms", "Пользовательское соглашение"],
  ]) {
    const response = await fetch(origin + "/" + path);
    assert.equal(response.status, 200);
    const page = await response.text();
    assert.ok(
      page.includes(title) &&
        page.includes("als@stopco.ru") &&
        page.includes("2026-12-28"),
    );
  }
  assert.equal((await fetch(origin + "/docs/")).status, 404);
  await call("POST", "login", { login: "admin", password: "start-testing" });
  await call("GET", "board", undefined, 403);
  await call("POST", "password", { password: "new-secret-123" }, 401);
  await call(
    "POST",
    "password",
    { current: "wrong-pass", password: "new-secret-123" },
    401,
  );
  await call(
    "POST",
    "password",
    { current: "start-testing", password: "start-testing" },
    400,
  );
  await call("POST", "password", {
    current: "start-testing",
    password: "new-secret-123",
  });
  const admin = cookie;
  const integration = await call("POST", "keys", { name: "skills" }, 201);
  async function skill(method, path, input) {
    const cli = spawn(
      process.execPath,
      [
        "skills/tetsu-api/scripts/tetsu.mjs",
        method,
        path,
        ...(input ? ["--apply"] : []),
      ],
      {
        env: {
          ...process.env,
          TETSU_URL: origin,
          TETSU_TOKEN: integration.token,
        },
      },
    );
    let output = "",
      error = "";
    cli.stdout.setEncoding("utf8").on("data", (s) => (output += s));
    cli.stderr.on("data", (s) => (error += s));
    cli.stdin.end(JSON.stringify(input));
    const [exit] = await once(cli, "close");
    assert.equal(exit, 0, error);
    return JSON.parse(output);
  }
  const snapshot = await skill("GET", "board");
  const created = await skill("POST", "tasks", {
    title: "Проверка клиента",
    space: snapshot.spaces[0].id,
    column: snapshot.columns[0].id,
  });
  const [event] = await skill("GET", "audit?category=change&q=" + created.id);
  await skill("POST", "audit/" + event.id + "/undo", {});
  assert.equal((await skill("GET", "tasks")).length, 0);
  await call("DELETE", "keys/" + integration.id, {});
  const { temporary, id } = await call(
    "POST",
    "users",
    {
      login: "anna",
      permissions: [
        "view",
        "taskCreate",
        "taskEdit",
        "taskDelete",
        "keys",
        "spaceCreate",
        "spaceDelete",
        "columnCreate",
        "columnDelete",
        "comments",
        "tagCreate",
      ],
    },
    201,
  );
  await call("POST", "login", { login: "anna", password: temporary });
  await call("GET", "spaces", undefined, 403);
  await call("POST", "password", {
    current: temporary,
    password: "permanent123",
  });
  await call("POST", "users", { login: "bob" }, 403);
  token = (await call("POST", "keys", { name: "bot" }, 201)).token;
  const space = (await call("POST", "spaces", { name: "space" }, 201)).id;
  const cols = await call("GET", "columns?space=" + space);
  assert.equal(cols.length, 4);
  const column = (await call("POST", "columns", { space, name: "next" }, 201))
    .id;
  const tag = (await call("POST", "tags", { space, name: "tag" }, 201)).id;
  const task = (
    await call(
      "POST",
      "tasks",
      {
        space,
        column,
        title: "A",
        tags: [tag],
        assignees: [id],
        due: "2027-01-12",
      },
      201,
    )
  ).id;
  const updated = await call("PATCH", "tasks/" + task, {
    newTags: ["Тест", "тест", "TAG"],
  });
  assert.equal(updated.tags.length, 2);
  assert.equal((await call("GET", "tags?space=" + space)).length, 2);
  await call("DELETE", "columns/" + column, {}, 400);
  await call("PATCH", "tasks/" + task, { column: cols[0].id });
  await call("DELETE", "columns/" + column, {});
  await call("POST", "comments", { task, text: "ok" }, 201);
  await call("DELETE", "spaces/" + space, {});
  assert.deepEqual(await call("GET", "comments?task=" + task), []);
  const key = token;
  await call("GET", "audit", undefined, 403);
  token = "";
  cookie = admin;
  const entries = await call("GET", "audit?category=change&q=anna");
  const deleted = entries.find(
    (e) => e.action === "Удаление" && e.changes[0].id === space,
  );
  assert.ok(deleted.source.includes("bot"));
  const undo = await call("POST", "audit/" + deleted.id + "/undo", {});
  assert.equal((await call("GET", "comments?task=" + task))[0].text, "ok");
  await call("PATCH", "tasks/" + task, { title: "changed" });
  await call("POST", "audit/" + undo.id + "/undo", {}, 409);
  assert.equal((await call("GET", "tasks/" + task)).title, "changed");
  await call("POST", "click", { target: "Test", context: "board" });
  assert.equal((await call("GET", "audit?category=click"))[0].actor, "admin");
  const logs = JSON.stringify(await call("GET", "audit"));
  for (const s of [temporary, key, "start-testing", '"password":', '"secret":'])
    assert.equal(logs.includes(s), false);
  const other = (await call("POST", "spaces", { name: "Private" }, 201)).id;
  const privateColumn = (await call("GET", "columns?space=" + other))[0].id;
  // Anna owns this space. Legacy per-operation flags apply to a member,
  // while creator privileges survive a change of platform defaults.
  const limited = ["view", "logs", "keys", "taskCreate", "userCreate"];
  await call("PATCH", "users/" + id, { permissions: limited, access: [] });
  token = key;
  assert.equal((await call("GET", "spaces/" + space)).role, "owner");
  await call("PATCH", "tasks/" + task, { title: "owner edit" });
  token = "";
  const member = await call(
    "POST",
    "users",
    { login: "limited", permissions: limited, access: [space] },
    201,
  );
  await call("POST", "login", { login: "limited", password: member.temporary });
  await call("POST", "password", {
    current: member.temporary,
    password: "member-secret",
  });
  const scopedKey = (await call("POST", "keys", { name: "limited" }, 201))
    .token;
  cookie = admin;
  token = scopedKey;
  const board = await call("GET", "board");
  assert.deepEqual(
    board.spaces.map((s) => s.id),
    [space],
  );
  assert.ok(board.tasks.every((t) => t.space === space));
  await call("GET", "spaces/" + other, undefined, 404);
  await call(
    "POST",
    "tasks",
    { title: "X", space: other, column: privateColumn },
    403,
  );
  await call(
    "POST",
    "tasks",
    { title: "X", space, column: cols[0].id, newTags: ["no"] },
    403,
  );
  await call("POST", "tasks", { title: "X", space, column: cols[0].id }, 201);
  await call("POST", "comments", { task, text: "no" }, 403);
  await call("PATCH", "tasks/" + task, { title: "no" }, 403);
  await call("DELETE", "tasks/" + task, {}, 403);
  await call("POST", "users", { login: "no", admin: true }, 403);
  await call("POST", "users", { login: "no", access: "*" }, 403);
  await call("POST", "users", { login: "no", permissions: ["undo"] }, 403);
  const scoped = await call("GET", "audit");
  assert.ok(scoped.length && scoped.every((e) => e.space === space));
  await call("POST", "audit/" + deleted.id + "/undo", {}, 403);
  token = "";
  await call("PATCH", "users/" + member.id, {
    permissions: ["keys"],
    access: "*",
  });
  token = scopedKey;
  assert.equal((await call("GET", "board")).spaces.length, 0);
  token = "";
  await call("PATCH", "users/" + member.id, {
    permissions: ["keys", "view"],
    access: "*",
  });
  token = scopedKey;
  assert.equal((await call("GET", "board")).spaces.length, 3);
  token = "";
  await call("PATCH", "users/" + member.id, { disabled: true });
  token = scopedKey;
  await call("GET", "board", undefined, 401);
  // Security checks: headers, homograph login rejection, per-account login lockout
  token = "";
  cookie = admin;
  await call("POST", "users", { login: "\u0430dmin" }, 400);
  const home = await fetch(origin + "/");
  assert.equal(home.headers.get("x-frame-options"), "DENY");
  assert.equal(home.headers.get("x-content-type-options"), "nosniff");
  assert.equal(home.headers.get("referrer-policy"), "no-referrer");
  assert.ok(home.headers.get("content-security-policy")?.includes("frame-ancestors 'none'"));
  for (let i = 0; i < 10; i++) {
    await call("POST", "login", { login: "lockme", password: "bad-password" }, 401);
  }
  await call("POST", "login", { login: "lockme", password: "bad-password" }, 429);
  // Unauthenticated /api/documents rejects before parsing large JSON bodies
  const unauthDoc = await fetch(origin + "/api/documents/missing", {
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-Board": "1" },
    body: JSON.stringify({ text: "a".repeat(200_000) }),
  });
  assert.equal(unauthDoc.status, 401);
});

test("noisy audit entries prune separately from core audit entries", async (t) => {
  const prev = process.env.AUDIT_MAX_ENTRIES;
  process.env.AUDIT_MAX_ENTRIES = "1000";
  const path = mkdtempSync(join(tmpdir(), "tetsu-"));
  const store = await openStore(path, null);
  t.after(async () => {
    await store.close();
    rmSync(path, { recursive: true, force: true });
    if (prev === undefined) delete process.env.AUDIT_MAX_ENTRIES;
    else process.env.AUDIT_MAX_ENTRIES = prev;
  });
  store.commit({
    id: "log:core-1",
    at: "2026-01-01T00:00:00.000Z",
    actor: "admin",
    actorId: "u1",
    source: "Сайт",
    action: "Изменение",
    category: "change",
    context: "core",
    changes: [],
    reversible: false,
    search: "core",
  });
  const batch = [];
  for (let i = 0; i < 405; i++) {
    batch.push({
      id: "log:click-" + String(i).padStart(4, "0"),
      at: new Date(Date.UTC(2026, 0, 2, 0, 0, i)).toISOString(),
      actor: "u",
      actorId: "u2",
      source: "Сайт",
      action: "Клик · x",
      category: "click",
      context: "",
      changes: [],
      reversible: false,
      search: "click",
    });
  }
  store.commit(...batch);
  for (let i = 405; i < 605; i++) {
    store.commit({
      id: "log:click-" + String(i).padStart(4, "0"),
      at: new Date(Date.UTC(2026, 0, 2, 0, 0, i)).toISOString(),
      actor: "u",
      actorId: "u2",
      source: "Сайт",
      action: "Клик · x",
      category: "click",
      context: "",
      changes: [],
      reversible: false,
      search: "click",
    });
  }
  assert.ok(store.history("log:core-1"));
  assert.equal(store.history("log:click-0000"), null);
});
