import { describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { playOutcome } from "../src/analytics/common";
import { step, type Observation, type Snapshot } from "../src/ingest/live/observe";
import { Watcher } from "../src/ingest/live/watcher";
import { getJobState } from "../src/jobs/state";
import { runJob } from "../src/jobs/scheduler";
import { PlayerApi } from "../src/player/api";
import { SpotifyAuth } from "../src/spotify/auth";
import { SpotifyClient } from "../src/spotify/client";
import type { PlaybackState } from "../src/spotify/types";
import { importExport } from "../src/ingest/export/import";
import { connectSpotify, jsonResponse, noContent, routeFetch, testConfig, testDb, uri, testSettings } from "./helpers";

const STALE = 150_000;
const A = uri("a");
const B = uri("b");

const snap = (trackUri: string, progressMs: number, extra: Partial<Snapshot> = {}): Snapshot => ({
  trackUri,
  durationMs: 200_000,
  progressMs,
  isPlaying: true,
  shuffle: false,
  deviceName: "iPhone",
  deviceType: "Smartphone",
  contextUri: "spotify:playlist:p",
  ...extra,
});

function run(sequence: [number, Snapshot | null][]) {
  let current: Observation | null = null;
  const finished = [];
  for (const [at, s] of sequence) {
    const r = step(current, s, at, STALE);
    current = r.current;
    finished.push(...r.finished);
  }
  return { current, finished };
}

describe("watcher state machine", () => {
  test("a track played to the end is a finished, not skipped, play", () => {
    const { finished, current } = run([
      [0, snap(A, 0)],
      [15_000, snap(A, 15_000)],
      [195_000, snap(A, 195_000)],
      [210_000, snap(B, 10_000)],
    ]);
    expect(finished).toHaveLength(1);
    expect(finished[0]).toMatchObject({ trackUri: A, skipped: false, reasonEnd: "trackdone", msPlayed: 200_000, endedAt: 200_000, startedAt: 0 });
    expect(current).toMatchObject({ trackUri: B, reasonStart: "trackdone", startedAt: 200_000 });
  });

  test("a track changed before 90% is a skip, and the next track starts as fwdbtn", () => {
    const { finished, current } = run([
      [0, snap(A, 0)],
      [15_000, snap(A, 15_000)],
      [30_000, snap(B, 5_000)],
    ]);
    expect(finished[0]).toMatchObject({ trackUri: A, skipped: true, reasonEnd: "fwdbtn", msPlayed: 25_000, endedAt: 25_000 });
    expect(current?.reasonStart).toBe("fwdbtn");
  });

  test("changing in the outro is flagged like Spotify's next but counts as played through", () => {
    const { finished } = run([
      [0, snap(A, 170_000)],
      [15_000, snap(A, 185_000)],
      [16_000, snap(B, 0)],
    ]);

    expect(playOutcome(finished[0]!)).toBe("through");
  });

  test("pause and resume count only progress that was played", () => {
    const { finished } = run([
      [0, snap(A, 0)],
      [15_000, snap(A, 15_000)],
      [75_000, snap(A, 20_000, { isPlaying: false })],
      [135_000, snap(A, 20_000, { isPlaying: false })],
      [150_000, snap(A, 35_000)],
      [165_000, snap(B, 0)],
    ]);
    expect(finished).toHaveLength(1);
    expect(finished[0]).toMatchObject({ trackUri: A, msPlayed: 50_000, skipped: true });
  });

  test("a repeated track becomes two plays", () => {
    const { finished, current } = run([
      [0, snap(A, 0)],
      [190_000, snap(A, 190_000)],
      [205_000, snap(A, 5_000)],
    ]);
    expect(finished).toHaveLength(1);
    expect(finished[0]).toMatchObject({ trackUri: A, skipped: false, reasonEnd: "trackdone", msPlayed: 200_000 });
    expect(current).toMatchObject({ trackUri: A, reasonStart: "trackdone", startedAt: 200_000 });
  });

  test("seeking back inside a track is not a repeat", () => {
    const { finished, current } = run([
      [0, snap(A, 0)],
      [60_000, snap(A, 60_000)],
      [75_000, snap(A, 10_000)],
    ]);
    expect(finished).toHaveLength(0);
    expect(current?.playedMs).toBe(60_000);
  });

  test("moving playback to another device keeps one play and records the new device", () => {
    const { finished, current } = run([
      [0, snap(A, 0)],
      [15_000, snap(A, 15_000)],
      [30_000, snap(A, 30_000, { deviceName: "Kitchen", deviceType: "Speaker" })],
    ]);
    expect(finished).toHaveLength(0);
    expect(current).toMatchObject({ trackUri: A, deviceType: "Speaker", playedMs: 30_000 });
  });

  test("playback stopping ends the play without calling it a skip", () => {
    const { finished, current } = run([
      [0, snap(A, 0)],
      [15_000, snap(A, 15_000, { isPlaying: false })],
      [75_000, null],
    ]);
    expect(current).toBeNull();
    expect(finished[0]).toMatchObject({ skipped: false, reasonEnd: "endplay", msPlayed: 15_000 });
  });

  test("a gap longer than the stale limit leaves the end unknown", () => {
    const { finished } = run([
      [0, snap(A, 0)],
      [15_000, snap(A, 15_000)],
      [15_000 + STALE + 1, snap(B, 30_000)],
    ]);
    expect(finished[0]).toMatchObject({ trackUri: A, skipped: null, reasonEnd: null, msPlayed: 15_000 });
  });

  describe("podcasts and audiobooks", () => {
    const MIN = 60_000;
    const E = "spotify:episode:" + "e".repeat(22);
    const talk = (progressMs: number, extra: Partial<Snapshot> = {}) => snap(E, progressMs, { durationMs: 60 * MIN, spoken: { kind: "episode", name: "Ep", show: "Show" }, ...extra });

    test("a resumed episode counts the time since the last look, not everything before it", () => {
      const first = step(null, talk(40 * MIN), 10 * MIN, STALE, 60_000);
      expect(first.current).toMatchObject({ playedMs: 60_000, startedAt: 9 * MIN });
      const next = step(first.current, talk(40 * MIN + 15_000), 10 * MIN + 15_000, STALE);
      expect(step(next.current, null, 10 * MIN + 15_000, STALE).finished[0]).toMatchObject({ msPlayed: 75_000, reasonEnd: "endplay" });
    });

    test("one started from the beginning counts from its start", () => {
      expect(step(null, talk(8_000), 10 * MIN, STALE, 60_000).current).toMatchObject({ playedMs: 8_000, startedAt: 10 * MIN - 8_000 });
    });

    test("one found paused, or by a watcher that just started, counts nothing yet", () => {
      expect(step(null, talk(40 * MIN, { isPlaying: false }), 10 * MIN, STALE, 60_000).current?.playedMs).toBe(0);
      expect(step(null, talk(40 * MIN), 10 * MIN, STALE).current?.playedMs).toBe(0);
    });

    test("resuming an episode after a song does not stretch or shorten either", () => {
      const { finished, current } = run([
        [0, snap(A, 0)],
        [15_000, snap(A, 15_000)],
        [30_000, talk(40 * MIN)],
      ]);
      expect(finished[0]).toMatchObject({ trackUri: A, msPlayed: 15_000 });
      expect(current).toMatchObject({ trackUri: E, playedMs: 15_000 });
    });

    test("faster playback and seeking forward count time on the clock", () => {
      const { finished } = run([
        [0, talk(0)],
        [15_000, talk(22_500)],
        [30_000, talk(30 * MIN)],
        [30_000, null],
      ]);
      expect(finished[0]!.msPlayed).toBe(30_000);
    });
  });
});

const state = (trackUri: string | null, progressMs: number, isPlaying = true): PlaybackState => ({
  device: { id: "d1", is_active: true, is_restricted: false, name: "iPhone", type: "Smartphone", volume_percent: 50 },
  shuffle_state: true,
  repeat_state: "off",
  timestamp: 0,
  progress_ms: progressMs,
  is_playing: isPlaying,
  currently_playing_type: "track",
  item: trackUri
    ? { id: trackUri.split(":")[2]!, uri: trackUri, name: `Song ${trackUri.slice(-1)}`, duration_ms: 200_000, artists: [{ id: "ar1", name: "Artist", uri: "spotify:artist:ar1" }], album: { id: "al", name: "Album", images: [{ url: "https://img/a", width: 640, height: 640 }] } }
    : null,
  context: { uri: "spotify:playlist:p", type: "playlist" },
});

function setup(responses: (Response | (() => Response))[]) {
  const db = testDb();
  const config = testConfig();
  const settings = testSettings(db, config);
  connectSpotify(db);
  let clock = 1_000_000_000_000;
  const now = () => clock;
  const queue = [...responses];
  const { fn, calls } = routeFetch(() => {
    const next = queue.shift();
    return typeof next === "function" ? next() : next;
  });
  const spotify = new SpotifyClient(db, new SpotifyAuth(db, config, settings, fn, now), settings, fn, now);
  const make = () => new Watcher(db, new PlayerApi(spotify), settings, now);
  return { db, config: settings.get(), calls, make, advance: (ms: number) => (clock += ms), now };
}

describe("watcher service", () => {
  test("idles at the idle cadence when nothing plays and polls faster while playing", async () => {
    const { make, calls, config } = setup([noContent(), jsonResponse(state(A, 1000))]);
    const watcher = make();
    expect(await watcher.tick()).toMatchObject({ playing: false, inserted: 0 });
    expect(watcher.nextDelayMs()).toBe(config.watcherIdleMs);
    await watcher.tick();
    expect(watcher.nextDelayMs()).toBe(config.watcherActiveMs);
    expect(calls.map((c) => c.url)).toEqual(Array(2).fill("https://api.spotify.com/v1/me/player?additional_types=track,episode"));
  });

  test("backs off on 429 and does not call Spotify while the gate is closed", async () => {
    const { make, calls, advance, config } = setup([jsonResponse({}, 429, { "retry-after": "120" })]);
    const watcher = make();
    expect(await watcher.tick()).toMatchObject({ skipped: "spotify_paused" });
    expect(watcher.nextDelayMs()).toBe(120_000);
    advance(60_000);
    expect(await watcher.tick()).toMatchObject({ skipped: "spotify_paused" });
    expect(calls).toHaveLength(1);
    expect(watcher.nextDelayMs()).toBeGreaterThanOrEqual(Math.min(config.watcherBackoffMaxMs, config.watcherActiveMs * 4));
  });

  test("stores a live play with device, shuffle and context, and survives a restart mid-track", async () => {
    const { db, make, advance } = setup([jsonResponse(state(A, 0)), jsonResponse(state(A, 30_000)), jsonResponse(state(B, 5_000))]);
    const first = make();
    await runJob(db, { name: "watch", intervalMs: () => 1, run: () => first.tick() });
    advance(30_000);
    const restarted = make();
    expect(restarted.observation()?.trackUri).toBe(A);
    await runJob(db, { name: "watch", intervalMs: () => 1, run: () => restarted.tick() });
    advance(15_000);
    await runJob(db, { name: "watch", intervalMs: () => 1, run: () => restarted.tick() });
    const rows = db.all(sql`select track_uri, ms_played, skipped, shuffle, device, source, context_uri, reason_end from plays`);
    expect(rows).toEqual([{ track_uri: A, ms_played: 40_000, skipped: 1, shuffle: 1, device: "ios", source: "live", context_uri: "spotify:playlist:p", reason_end: "fwdbtn" }]);
    expect((getJobState(db, "watch")?.data as { current: Observation }).current.trackUri).toBe(B);
  });

  describe("podcasts and audiobooks", () => {
    const id = (c: string) => c.repeat(22);
    const talking = (item: { uri: string; name: string; show: { name: string; total_episodes: number | null } }, progressMs: number): PlaybackState => ({
      ...state(null, progressMs),
      currently_playing_type: "episode",
      item: { id: item.uri.split(":")[2]!, uri: item.uri, name: item.name, duration_ms: 3_600_000, show: { id: id("s"), uri: `spotify:show:${id("s")}`, ...item.show } },
      context: null,
    });
    const listen = async (item: Parameters<typeof talking>[0], prepare?: (db: ReturnType<typeof setup>["db"]) => void) => {
      const { db, make, advance } = setup([jsonResponse(talking(item, 0)), jsonResponse(talking(item, 45_000)), noContent()]);
      prepare?.(db);
      const watcher = make();
      await watcher.tick();
      expect((await watcher.nowPlaying(60_000)).track).toBeNull();
      advance(45_000);
      await watcher.tick();
      advance(1_000);
      await watcher.tick();
      return db.all(sql`select kind, track_uri, episode_uri, episode_name, show_name, ms_played, source from plays where source = 'live'`);
    };
    const chapter = { uri: `spotify:episode:${id("c")}`, name: "Chapter 1", show: { name: "Book", total_episodes: null } };

    test("an episode is stored as a podcast play with its show", async () => {
      const uri = `spotify:episode:${id("e")}`;
      expect(await listen({ uri, name: "Ep 1", show: { name: "Show", total_episodes: 12 } })).toEqual([
        { kind: "episode", track_uri: null, episode_uri: uri, episode_name: "Ep 1", show_name: "Show", ms_played: 46_000, source: "live" },
      ]);
    });

    test("a show without an episode count is an audiobook", async () => {
      expect(await listen(chapter)).toMatchObject([{ kind: "audiobook", episode_uri: chapter.uri, episode_name: "Chapter 1", show_name: "Book" }]);
    });

    test.each([
      ["audiobook", { audiobook_title: "Book", audiobook_uri: `spotify:show:${id("b")}`, audiobook_chapter_uri: `spotify:episode:${id("d")}`, audiobook_chapter_title: "Chapter 0" }, 12],
      ["episode", { episode_name: "Ep 0", episode_show_name: "Book", spotify_episode_uri: `spotify:episode:${id("d")}` }, null],
    ])("what the export filed as %s decides over the guess", async (kind, fields, total) => {
      const rows = await listen({ ...chapter, show: { name: "Book", total_episodes: total } }, (db) => {
        const content = JSON.stringify([{ ts: "2001-01-01T00:00:00Z", ms_played: 60_000, ...fields }]);
        expect(importExport(db, [{ name: "Streaming_History_Audio_2001.json", content }], { timezone: "UTC" }).inserted).toBe(1);
      });
      expect(rows).toMatchObject([{ kind }]);
    });
  });

  test("now playing is served from the cache without another Spotify call", async () => {
    const { make, calls, advance } = setup([jsonResponse(state(A, 10_000))]);
    const watcher = make();
    await watcher.tick();
    advance(5_000);
    const now = await watcher.nowPlaying(60_000);
    expect(now).toMatchObject({ playing: true, progressMs: 15_000, track: { uri: A, name: "Song a", albumArtUrl: "https://img/a" }, device: { name: "iPhone" } });
    expect(calls).toHaveLength(1);
  });

  test("a pause the owner sent shows at once, with the progress frozen where it was", async () => {
    const { make, calls, advance } = setup([jsonResponse(state(A, 10_000))]);
    const watcher = make();
    await watcher.tick();
    advance(5_000);

    watcher.applied({ playing: false });
    advance(3_000);

    expect(await watcher.nowPlaying(60_000)).toMatchObject({ playing: false, progressMs: 15_000 });
    expect(calls).toHaveLength(1);
  });

  test("a shuffle change the owner sent shows at once", async () => {
    const { make } = setup([jsonResponse(state(A, 10_000))]);
    const watcher = make();
    await watcher.tick();

    watcher.applied({ shuffle: false });

    expect((await watcher.nowPlaying(60_000)).shuffle).toBe(false);
  });

  test("after a command that changes the song, now playing reads Spotify again", async () => {
    const { make, calls, advance } = setup([jsonResponse(state(A, 10_000)), jsonResponse(state(B, 0))]);
    const watcher = make();
    await watcher.tick();

    watcher.applied();
    advance(1_500);

    expect((await watcher.nowPlaying(60_000)).track?.uri).toBe(B);
    expect(calls).toHaveLength(2);
  });
});
