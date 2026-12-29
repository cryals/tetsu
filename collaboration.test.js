import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import {
  collab,
  sendableUpdates,
  getSyncedVersion,
  receiveUpdates,
} from "@codemirror/collab";
import { EditorState, ChangeSet } from "@codemirror/state";
import { collaboration, newDocument } from "./collaboration.ts";

test("simultaneous edits converge, selected comments follow changes, grants are checked on each call", async (t) => {
  const file = {
    id: "doc",
    kind: "files",
    space: "s",
    type: "doc",
    owner: "a",
  };
  const doc = newDocument(file, "text");
  const data = new Map([
    [file.id, file],
    [doc.id, doc],
    ["a", { id: "a", kind: "users" }],
    ["c", { id: "c", kind: "users" }],
  ]);
  const grants = { a: "owner", b: "edit", c: "comment", d: "view" };
  const app = express();
  app.use(express.json(), (req, res, next) => {
    const id = req.get("user");
    req.user = { id, login: id };
    next();
  });
  collaboration(
    app,
    {
      data,
      commit(...rows) {
        for (const row of rows) data.set(row.id, row);
      },
    },
    () => {},
    (u) => grants[u.id] ?? "none",
  );
  app.use((err, req, res, next) =>
    res.status(err.status ?? 500).json({ error: err.message }),
  );
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  async function send(user, method, path, body, status = 200) {
    const res = await fetch(
      "http://127.0.0.1:" + server.address().port + "/api/documents/doc" + path,
      {
        method,
        headers: { "Content-Type": "application/json", user },
        body: JSON.stringify(body),
      },
    );
    const result = await res.json();
    assert.equal(
      res.status,
      status,
      method + path + " " + JSON.stringify(result),
    );
    return result;
  }
  const thread = await send("c", "POST", "/comments", {
    from: 0,
    to: 4,
    text: "review",
    version: 0,
  });
  assert.equal(thread.quote, "text");
  assert.deepEqual(
    [...data.values()]
      .filter((r) => r.kind === "notices")
      .map((r) => [r.owner, r.file]),
    [["a", "doc"]],
  );
  const client = "test-client";
  function edit(user, from, insert) {
    const state = EditorState.create({
      doc: "text",
      extensions: [collab({ clientID: user + "/" + client })],
    });
    return state.update({ changes: { from, insert } }).state;
  }
  const sync = (user, state, status) =>
    send(
      user,
      "POST",
      "/sync",
      {
        client,
        version: getSyncedVersion(state),
        updates: sendableUpdates(state).map((d) => d.changes.toJSON()),
        head: 1,
        anchor: 2,
      },
      status,
    );
  const accept = (state, reply) =>
    receiveUpdates(
      state,
      reply.updates.map((u) => ({
        ...u,
        changes: ChangeSet.fromJSON(u.changes),
      })),
    ).state;
  let a = edit("a", 0, "A"),
    b = edit("b", 4, "B");
  const first = await sync("a", a);
  // A lost response must be safe to repeat.
  assert.deepEqual((await sync("a", a)).updates, first.updates);
  a = accept(a, first);
  const conflict = await sync("b", b);
  assert.equal(conflict.peers[0].login, "a");
  b = accept(b, conflict);
  b = accept(b, await sync("b", b));
  a = accept(a, await sync("a", a));
  assert.equal(a.doc.toString(), "AtextB");
  assert.equal(a.doc.toString(), b.doc.toString());
  const current = await send("d", "GET", "");
  assert.equal(current.text, "AtextB");
  assert.deepEqual([current.threads[0].from, current.threads[0].to], [1, 5]);
  await send("a", "PUT", "", { version: 0, text: "old" }, 409);
  await send("c", "PUT", "", { version: 2, text: "bad" }, 403);
  await send(
    "d",
    "POST",
    "/comments",
    { version: 2, text: "bad", from: 0, to: 0 },
    403,
  );
  await new Promise((resolve) => setTimeout(resolve, 1550));
  await send("c", "POST", "/comments", {
    version: 2,
    thread: thread.id,
    text: "reply",
  });
  const done = await send("c", "POST", "/comments", {
    version: 2,
    thread: thread.id,
    resolved: true,
  });
  assert.equal(done.resolved, true);
  assert.equal(done.replies.length, 2);
  grants.b = "view";
  await sync("b", b.update({ changes: { from: 0, insert: "no" } }).state, 403);
  grants.b = "none";
  await sync("b", b, 403);
  await send("b", "GET", "", undefined, 403);
  const updated = await send("a", "PUT", "", {
    version: 2,
    text: "New\r\nAtextB",
  });
  assert.equal(updated.text, "New\nAtextB");
  assert.equal(updated.threads[0].from, 5);
});
