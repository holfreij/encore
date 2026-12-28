import { describe, expect, test } from "bun:test";
import { createSession } from "../src/auth/sessions";
import { comebacks, discovery, loyalty, monthDiscoveries } from "../src/analytics/discovery";
import { LISTENING, topNames } from "../src/analytics/listening";
import { clock, devices } from "../src/analytics/overview";
import { milestones, records, streaks } from "../src/analytics/records";
import { eras } from "../src/analytics/top";
import { trips } from "../src/analytics/trips";
import { calendar, listeningSessions } from "../src/analytics/when";
import { play, seed, testApp, testDb, track, uri } from "./helpers";

const HOUR = 3_600_000;
const music = (at: string, ms = HOUR, extra = {}) => play(at, uri("a"), ms, extra);
const spoken = (kind: "episode" | "audiobook", at: string, show: string, name: string, ms = HOUR, extra = {}) =>
  play(at, null as unknown as string, ms, { kind, episodeUri: `spotify:episode:${name}`, episodeName: name, showName: show, ...extra });

/** One artist, a podcast of the same name, a book, and a podcast opened by accident. */
function db() {
  const d = testDb();
  seed(d, [track("a", "Song", "Same Name", "Album")], [
    music("2025-01-05T10:00:00Z"),
    music("2025-02-05T10:00:00Z"),
    spoken("episode", "2025-01-06T10:00:00Z", "Same Name", "e1", 2 * HOUR),
    spoken("episode", "2025-02-06T10:00:00Z", "Same Name", "e2", 2 * HOUR),
    spoken("episode", "2025-02-07T10:00:00Z", "New Show", "n1", HOUR),
    spoken("audiobook", "2025-02-08T10:00:00Z", "Book", "c1", 3 * HOUR),
    spoken("episode", "2025-02-09T10:00:00Z", "Accident", "x1", 60_000),
  ]);
  return d;
}
const names = (rows: { artist: string; medium?: string }[]) => rows.map((r) => (r.medium ? `${r.medium} ${r.artist}` : r.artist));

describe("what Patterns counts", () => {
  test("each choice counts its own plays, everything all of them, and a show under 5 minutes nowhere", () => {
    const d = db();
    const total = (of: (typeof LISTENING)[number]) => clock(d, { range: {}, of }).cells.reduce((sum, c) => sum + c.hours, 0);
    expect(LISTENING.map(total)).toEqual([2, 5, 3, 10]);
    expect(LISTENING.map((of) => devices(d, { range: {}, period: "year", of }).totals.reduce((sum, t) => sum + t.plays, 0))).toEqual([2, 3, 1, 6]);
    expect(LISTENING.map((of) => calendar(d, { of }).days.length)).toEqual([2, 3, 1, 6]);
    expect(LISTENING.map((of) => listeningSessions(d, { range: {}, of }).count)).toEqual([2, 3, 1, 6]);
  });

  test("without a choice every figure is about music, and names carry no medium", () => {
    const d = db();
    expect(clock(d, { range: {} })).toEqual(clock(d, { range: {}, of: "music" }));
    expect(eras(d, { range: {}, limit: 5 }).artists).toEqual([expect.objectContaining({ artist: "Same Name", hours: 2 })]);
    expect(eras(d, { range: {}, limit: 5 }).artists[0]).not.toHaveProperty("medium");
  });

  test("an artist and a podcast of one name stay apart", () => {
    const d = db();
    expect(names(topNames(d, { of: "all", range: {}, limit: 10 }))).toEqual(["podcast Same Name", "audiobook Book", "music Same Name", "podcast New Show"]);
    const e = eras(d, { range: {}, limit: 10, of: "all" });
    expect(names(e.artists)).toEqual(names(e.series));
    expect(e.series.map((s) => s.hours)).toEqual([[2, 2], [0, 3], [1, 1], [0, 1]]);
  });

  test("one hour of the week can be picked", () => {
    // 10:00 UTC on Thursday 6 Feb 2025 is 13:00 in Kuwait.
    expect(names(topNames(db(), { of: "podcasts", range: {}, limit: 10, weekday: 4, hour: 13 }))).toEqual(["podcast Same Name"]);
  });

  test("discovery: new shows per month and the share of time on them", () => {
    const d = db();
    const r = discovery(d, { range: {}, of: "podcasts" });
    expect(r.months).toEqual([{ month: "2025-02", hours: 3, newHours: 1, newShare: 0.333, newArtists: 1, newSongs: 2 }]);
    const feb = monthDiscoveries(d, { month: "2025-02", limit: 10, of: "all" });
    expect(names(feb.artists)).toEqual(["audiobook Book", "podcast New Show"]);
    expect(feb.artists[0]).toMatchObject({ firstDay: "2025-02-08", hours: 3, songs: 1, hoursSince: 3 });
    expect(feb.songs).toEqual([]);
  });

  test("loyal shows and comebacks", () => {
    const d = testDb();
    const months = ["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06", "2024-07", "2024-08", "2024-09", "2025-01"];
    seed(d, [], [
      ...months.map((m) => spoken("episode", `${m}-10T10:00:00Z`, "Always", `a${m}`, 2 * HOUR)),
      spoken("episode", "2024-01-11T10:00:00Z", "Back", "b1", 4 * HOUR),
      spoken("episode", "2025-01-11T10:00:00Z", "Back", "b2", 2 * HOUR),
    ]);
    expect(names(loyalty(d, { range: {}, limit: 5, of: "podcasts" }).items)).toEqual(["podcast Always", "podcast Back"]);
    expect(comebacks(d, { range: {}, limit: 5, of: "podcasts" }).items).toMatchObject([{ artist: "Back", medium: "podcast", returned: "2025-01-11", hoursSince: 2 }]);
    expect(comebacks(d, { range: {}, limit: 5 }).items).toEqual([]);
  });

  test("records, streaks and milestones", () => {
    const d = db();
    expect(records(d, { range: {}, of: "podcasts" })).toMatchObject({ day: { day: "2025-01-06", hours: 2 }, month: { month: "2025-02", hours: 3 }, songDay: null });
    expect(records(d, { range: {}, of: "all" })).toMatchObject({ day: { day: "2025-02-08", hours: 3 }, songDay: { song: { name: "Song" } } });
    expect(streaks(d, { range: {}, today: "2025-02-09", of: "all" }).longest).toEqual({ days: 4, from: "2025-02-05", to: "2025-02-08" });
    seed(d, [], [spoken("audiobook", "2025-03-01T10:00:00Z", "Book", "c2", 7 * HOUR)]);
    expect(milestones(d, { range: {}, limit: 5, of: "audiobooks" }).items).toEqual([{ kind: "artist", threshold: 10, day: "2025-03-01", artist: "Book", medium: "audiobook", imageUrl: null }]);
    expect(milestones(d, { range: { from: "2025-03-02" }, limit: 5, of: "audiobooks" }).items).toEqual([]);
  });

  test("the 5 minutes count over all time, and plays without a show name stand together", () => {
    const d = db();
    seed(d, [], [spoken("episode", "2025-03-09T10:00:00Z", "Accident", "x2", 5 * 60_000), spoken("episode", "2025-03-10T10:00:00Z", null as unknown as string, "z", HOUR)]);
    expect(names(topNames(d, { of: "podcasts", range: { from: "2025-02-09", to: "2025-02-09" }, limit: 5 }))).toEqual(["podcast Accident"]);
    expect(names(topNames(d, { of: "podcasts", range: { from: "2025-03-10" }, limit: 5 }))).toEqual(["podcast Unnamed show"]);
  });

  test("a trip counts the chosen listening, and is left out without any", () => {
    const d = testDb();
    const abroad = { connCountry: "NL" };
    seed(d, [track("a", "Song", "Artist", null)], [
      music("2025-01-01T10:00:00Z"),
      music("2025-01-02T10:00:00Z", HOUR, abroad),
      spoken("episode", "2025-01-03T10:00:00Z", "Show", "e1", HOUR, abroad),
      music("2025-01-04T10:00:00Z"),
      music("2025-01-05T10:00:00Z", HOUR, { connCountry: "DE" }),
      music("2025-01-06T10:00:00Z"),
    ]);
    const of = (choice?: (typeof LISTENING)[number]) => trips(d, { range: {}, homeCountry: "KW", minPlays: 1, topTracks: 5, of: choice }).trips;
    expect(of("podcasts")).toMatchObject([{ countries: [{ country: "NL", plays: 1 }], days: 2, plays: 1, hours: 1, topTracks: [], topNames: [{ artist: "Show", medium: "podcast", hours: 1 }] }]);
    expect(of("all").map((t) => t.plays)).toEqual([1, 2]);
    expect(of()).toHaveLength(2);
    expect(of()[0]).not.toHaveProperty("topNames");
  });

  test("every route takes the choice, and rejects one it does not know", async () => {
    const { app, db: d } = testApp();
    const twoYears = (make: (at: string) => ReturnType<typeof play>) => ["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06", "2024-07", "2024-08", "2025-01"].map((m) => make(`${m}-10T10:00:00Z`));
    seed(d, [track("a", "Song", "Artist", null)], [
      ...twoYears((at) => music(at, 2 * HOUR)),
      ...twoYears((at) => spoken("episode", at, "Show", `e${at}`, 2.5 * HOUR)),
      spoken("episode", "2024-01-11T10:00:00Z", "Back", "b1", 4 * HOUR, { connCountry: "NL" }),
      spoken("episode", "2025-01-11T10:00:00Z", "Back", "b2", 2 * HOUR, { connCountry: "NL" }),
    ]);
    const get = async (path: string) => app.request(`/api/stats/${path}`, { headers: { cookie: `encore_session=${createSession(d)}` } });
    const paths = ["clock", "devices", "eras", "sessions", "calendar", "discovery", "discovery/month?month=2024-01", "comebacks", "loyalty", "streaks", "records", "milestones", "trips?minPlays=1", "top/names"];
    for (const path of paths) {
      const at = (of: string) => `${path}${path.includes("?") ? "&" : "?"}of=${of}`;
      const answer = async (p: string) => ({ path, body: await (await get(p)).text() });
      expect(await answer(at("music"))).toEqual(await answer(path));
      expect(await answer(at("podcasts"))).not.toEqual(await answer(path));
      expect((await get(at("video"))).status).toBe(400);
    }
    const plays = async (path: string) => ((await (await get(path)).json()) as { cells: { plays: number }[] }).cells.reduce((sum, c) => sum + c.plays, 0);
    expect([await plays("clock"), await plays("clock?of=podcasts"), await plays("clock?of=audiobooks"), await plays("clock?of=all")]).toEqual([9, 11, 0, 20]);
    expect(await (await get("top/names?of=all&limit=1")).json()).toMatchObject({ items: [{ artist: "Show", medium: "podcast", hours: 22.5, items: 9 }] });
  });
});
