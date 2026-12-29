import type { Stored, Entry } from "./models.ts";
import type { Pool, PoolOptions, RowDataPacket } from "mysql2/promise";
import { DatabaseSync } from "node:sqlite";
import mysql from "mysql2/promise";
import { mkdirSync } from "node:fs";

export async function openStore(dir: string, config: PoolOptions | null) {
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(dir + "/board.db");
  db.exec(
    "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY, body TEXT, dirty INTEGER, seq INTEGER);",
  );
  const pending = db.prepare("SELECT * FROM items WHERE dirty=1 LIMIT 100");
  const save = db.prepare(
    "INSERT INTO items VALUES(?,?,1,1) ON CONFLICT(id) DO UPDATE SET body=excluded.body,dirty=1,seq=seq+1",
  );
  const ack = db.prepare("UPDATE items SET dirty=0 WHERE id=? AND seq=?");
  function transaction(fn: () => void) {
    db.exec("BEGIN");
    try {
      fn();
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  let pool: Pool | undefined;
  if (config) {
    pool = mysql.createPool({ ...config, connectionLimit: 1 });
    await pool.query(
      "CREATE TABLE IF NOT EXISTS board_items (id VARCHAR(40) PRIMARY KEY, body JSON NULL) ENGINE=InnoDB",
    );
    if (!db.prepare("SELECT 1 FROM items LIMIT 1").get()) {
      const [rows] = await pool.query<RowDataPacket[]>(
        "SELECT id,body FROM board_items WHERE body IS NOT NULL",
      );
      const insert = db.prepare("INSERT INTO items VALUES(?,?,0,0)");
      transaction(() =>
        rows.forEach((r) => insert.run(r.id, JSON.stringify(r.body))),
      );
    }
  }
  const data = new Map<string, Stored>(
    db
      .prepare(
        "SELECT * FROM items WHERE body IS NOT NULL AND id NOT LIKE 'log:%'",
      )
      .all()
      .map((r) => [String(r.id), JSON.parse(String(r.body))]),
  );
  const keysBySecret = new Map<string, Stored>();
  for (const r of data.values()) {
    if (r.kind === "keys" && r.secret) keysBySecret.set(r.secret, r);
  }
  const maxLogs = Math.max(1000, Number(process.env.AUDIT_MAX_ENTRIES) || 50000);
  const maxNoiseLogs = Math.max(500, Math.min(10000, Math.floor(maxLogs / 5)));
  let logWrites = 0;
  const noiseCond =
    "(json_extract(body,'$.category')='click' OR json_extract(body,'$.action') IN ('Чтение','Сообщение в чате','Обсуждение закрыто','Обсуждение открыто','Порядок файлов','Удаление сообщения в чате'))";
  const pruneNoiseLogsStmt = pool
    ? db.prepare(
        `UPDATE items SET body = NULL, dirty = 1, seq = seq + 1 WHERE id IN (
          SELECT id FROM items WHERE id LIKE 'log:%' AND body IS NOT NULL AND ${noiseCond}
          ORDER BY json_extract(body,'$.at') DESC, id DESC
          LIMIT -1 OFFSET ?
        )`,
      )
    : db.prepare(
        `DELETE FROM items WHERE id IN (
          SELECT id FROM items WHERE id LIKE 'log:%' AND ${noiseCond}
          ORDER BY json_extract(body,'$.at') DESC, id DESC
          LIMIT -1 OFFSET ?
        )`,
      );
  const pruneCoreLogsStmt = pool
    ? db.prepare(
        `UPDATE items SET body = NULL, dirty = 1, seq = seq + 1 WHERE id IN (
          SELECT id FROM items WHERE id LIKE 'log:%' AND body IS NOT NULL AND NOT ${noiseCond}
          ORDER BY json_extract(body,'$.at') DESC, id DESC
          LIMIT -1 OFFSET ?
        )`,
      )
    : db.prepare(
        `DELETE FROM items WHERE id IN (
          SELECT id FROM items WHERE id LIKE 'log:%' AND NOT ${noiseCond}
          ORDER BY json_extract(body,'$.at') DESC, id DESC
          LIMIT -1 OFFSET ?
        )`,
      );
  const purgeAckedLogTombstones = db.prepare(
    "DELETE FROM items WHERE id LIKE 'log:%' AND body IS NULL AND dirty = 0",
  );
  function commit(...rows: (Stored | Entry)[]) {
    transaction(() =>
      rows.forEach((r) =>
        save.run(r.id, "deleted" in r && r.deleted ? null : JSON.stringify(r)),
      ),
    );
    let wroteLog = false;
    for (const r of rows) {
      if (r.id.startsWith("log:")) {
        wroteLog = true;
        continue;
      }
      const row = r as Stored;
      const prev = data.get(row.id);
      if (prev?.kind === "keys" && prev.secret) keysBySecret.delete(prev.secret);
      if (row.deleted) {
        data.delete(row.id);
      } else {
        data.set(row.id, row);
        if (row.kind === "keys" && row.secret) keysBySecret.set(row.secret, row);
      }
    }
    if (wroteLog && ++logWrites % 200 === 0) {
      pruneNoiseLogsStmt.run(maxNoiseLogs);
      pruneCoreLogsStmt.run(maxLogs);
    }
  }
  db.exec(
    "CREATE INDEX IF NOT EXISTS queue_dirty ON items(dirty); CREATE INDEX IF NOT EXISTS log_time ON items(json_extract(body,'$.at') DESC,id DESC) WHERE id LIKE 'log:%'; CREATE INDEX IF NOT EXISTS log_space_time ON items(json_extract(body,'$.space'),json_extract(body,'$.at') DESC,id DESC) WHERE id LIKE 'log:%'",
  );
  function history(
    id: string,
    search = "",
    category = "",
    offset = 0,
    spaces: string[] | null = null,
    visible?: (entry: Entry) => boolean,
  ) {
    if (id)
      return JSON.parse(
        String(
          db
            .prepare(
              "SELECT body FROM items WHERE id=? AND id LIKE 'log:%' AND body IS NOT NULL",
            )
            .get(id)?.body || "null",
        ),
      );
    const cappedOffset = Math.min(Math.max(0, offset), 10000);
    const maxScan = visible ? cappedOffset + 5000 : 50;
    const matching = db
      .prepare(
        `SELECT body FROM items WHERE id LIKE 'log:%' AND body IS NOT NULL
      AND (? IS NULL OR json_extract(body,'$.space') IN (SELECT value FROM json_each(?))) AND (?='' OR json_extract(body,'$.category')=?)
      AND (?='' OR instr(json_extract(body,'$.search'),?)>0)
      ORDER BY json_extract(body,'$.at') DESC,id DESC LIMIT ? OFFSET ?`,
      )
      .iterate(
        spaces ? JSON.stringify(spaces) : null,
        spaces ? JSON.stringify(spaces) : null,
        category,
        category,
        search,
        search.toLowerCase(),
        maxScan,
        visible ? 0 : cappedOffset,
      );
    const result: Entry[] = [];
    let skip = cappedOffset;
    for (const row of matching) {
      const entry = JSON.parse(String(row.body)) as Entry;
      if (visible && !visible(entry)) continue;
      if (visible && skip > 0) {
        skip--;
        continue;
      }
      result.push(entry);
      if (result.length >= 50) break;
    }
    return result;
  }
  let running: Promise<void> | null;
  async function flush() {
    if (running) return running;
    if (!pool) return;
    running = (async () => {
      let rows: ReturnType<typeof pending.all>;
      let prunedLogs = false;
      while ((rows = pending.all()).length) {
        if (rows.some((r) => String(r.id).startsWith("log:") && r.body === null))
          prunedLogs = true;
        await pool!.query(
          "INSERT INTO board_items (id,body) VALUES ? ON DUPLICATE KEY UPDATE body=VALUES(body)",
          [rows.map((r) => [r.id, r.body])],
        );
        transaction(() => rows.forEach((r) => ack.run(r.id, r.seq)));
      }
      if (prunedLogs) {
        await pool!.query(
          "DELETE FROM board_items WHERE id LIKE 'log:%' AND body IS NULL",
        );
        purgeAckedLogTombstones.run();
      }
    })();
    try {
      await running;
    } finally {
      running = null;
    }
  }
  const timer = setInterval(
    () => flush().catch((e) => console.error("MySQL sync", e.code)),
    2000,
  );
  return {
    data,
    keyBySecret: (secret: string) => keysBySecret.get(secret),
    history,
    creator(space: string) {
      return db
        .prepare(
          `SELECT json_extract(body,'$.actorId') AS actor FROM items
        WHERE id LIKE 'log:%' AND json_extract(body,'$.action')='Создание'
        AND json_extract(body,'$.changes[0].after.id')=?
        ORDER BY json_extract(body,'$.at') LIMIT 1`,
        )
        .get(space)?.actor as string | undefined;
    },
    commit,
    async close() {
      clearInterval(timer);
      try {
        await flush();
      } finally {
        await pool?.end();
        db.close();
      }
    },
  };
}
