import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIVE_LAG_MS, remember, type RememberOptions } from "../src/analytics/remember";
import { addAlias } from "../src/artists/aliases";
import { createSession } from "../src/auth/sessions";
import { openDb, type Db } from "../src/db/client";
import { blocks } from "../src/db/schema";
import { restorePlays, trashPlays } from "../src/plays/trash";
import { play, seed, testApp, testDb, track, uri } from "./helpers";

const song = track("a", "Song", "Artist", "Album");
const exported = (at: string) => play(at, uri("a"), 200_000);
const live = (at: string) => play(at, uri("a"), 200_000, { source: "live" });

/** Counts how often the work is done, with a clock the test moves. */
function counter(db: Db, options: Partial<RememberOptions> = {}) {
  let runs = 0;
  return { runs: () => runs, ask: (now = 0) => remember(db, "key", { now, ...options }, () => ++runs) };
}

function seeded() {
  const db = testDb();
  seed(db, [song], [exported("2026-01-01T10:00:00Z")]);
  return db;
}

describe("remembered results", () => {
  test("are kept while nothing changes, however long that is", () => {
    const c = counter(seeded());
    c.ask(0);
    expect(c.ask(LIVE_LAG_MS * 100)).toBe(1);
  });

  test("show imports, deletes, restores and aliases at once", () => {
    const db = seeded();
    const c = counter(db);
    c.ask();
    seed(db, [song], [exported("2026-01-02T10:00:00Z")]);
    expect(c.ask()).toBe(2);
    trashPlays(db, [1]);
    expect(c.ask()).toBe(3);
    restorePlays(db, [1]);
    expect(c.ask()).toBe(4);
    seed(db, [track("b", "Other", "Artist B", null)], [play("2026-01-03T10:00:00Z", uri("b"), 200_000)]);
    c.ask();
    const before = c.runs();
    addAlias(db, "Artist B", "Artist");
    expect(c.ask()).toBe(before + 1);
  });

  test("miss a live play for at most the lag", () => {
    const db = seeded();
    const c = counter(db);
    c.ask(0);
    seed(db, [song], [live("2026-01-02T10:00:00Z")]);
    expect(c.ask(LIVE_LAG_MS - 1)).toBe(1);
    expect(c.ask(LIVE_LAG_MS)).toBe(2);
  });

  test("without a lag show a live play at once", () => {
    const db = seeded();
    const c = counter(db, { lagMs: 0 });
    c.ask();
    expect(c.ask()).toBe(1);
    seed(db, [song], [live("2026-01-02T10:00:00Z")]);
    expect(c.ask()).toBe(2);
  });

  test("follow blocks and the like only when they depend on them", () => {
    const db = seeded();
    const stats = counter(db);
    let runs = 0;
    const list = () => remember(db, "list", { now: 0, choices: true }, () => ++runs);
    stats.ask();
    list();
    db.insert(blocks).values({ kind: "song", key: "k", label: "l", reason: "r", createdAt: 0 }).run();
    expect(stats.ask()).toBe(1);
    expect(list()).toBe(2);
  });

  test("notice a change made by another process", () => {
    const dir = mkdtempSync(join(tmpdir(), "encore-"));
    try {
      const path = join(dir, "encore.db");
      const db = openDb(path);
      seed(db, [song], [exported("2026-01-01T10:00:00Z")]);
      const c = counter(db);
      c.ask();
      expect(c.ask()).toBe(1);
      const other = new Database(path);
      other.run("delete from plays");
      other.close();
      expect(c.ask()).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("statistics over HTTP", () => {
  test("a repeated question gets the same answer, and an import and a changed setting a new one", async () => {
    const { db, request, settings } = testApp();
    seed(db, [song], [exported("2026-01-01T22:30:00Z")]);
    const headers = { cookie: `encore_session=${createSession(db)}` };
    const get = async (path: string) => (await request(path, { headers })).json() as Promise<Record<string, unknown>>;
    const first = await get("/api/stats/overview");
    expect(first.plays).toBe(1);
    expect(await get("/api/stats/overview")).toEqual(first);
    seed(db, [song], [exported("2026-01-02T10:00:00Z")]);
    expect((await get("/api/stats/overview")).plays).toBe(2);
    expect((await get("/api/stats/overview?to=2026-01-01")).plays).toBe(0);
    const skips = JSON.stringify(await get("/api/stats/skips?minPlays=1"));
    settings.update({ weekendDays: [1] });
    expect(JSON.stringify(await get("/api/stats/skips?minPlays=1"))).not.toBe(skips);
  });

  test("are not given to someone without a session", async () => {
    const { db, request } = testApp();
    seed(db, [song], [exported("2026-01-01T10:00:00Z")]);
    await request("/api/stats/overview", { headers: { cookie: `encore_session=${createSession(db)}` } });
    expect((await request("/api/stats/overview")).status).toBe(401);
  });
});
