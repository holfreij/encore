import { describe, expect, test } from "bun:test";
import { decades } from "../src/analytics/decades";
import { comebacks, discovery, loyalty, monthDiscoveries, periodDiscovery } from "../src/analytics/discovery";
import { audiobooks, podcasts, spokenHours, spokenShow } from "../src/analytics/podcasts";
import { currentStreak, milestones, records, recordsSetIn, streaks } from "../src/analytics/records";
import { yearCompare } from "../src/analytics/years";
import { recapFacts } from "../src/digest/facts";
import { songKey } from "../src/plays/song";
import { upsertTags } from "../src/tags/service";
import { play, seed, testDb, track, uri } from "./helpers";

const HOUR = 3_600_000;
const A = uri("a");
const B = uri("b");
const C = uri("c");
const TRACKS = [
  track("a", "Song A", "Artist X", "Album", { durationMs: 200_000, releaseDate: "1994-05-01" }),
  track("b", "Song B", "Artist Y", "Album", { durationMs: 200_000, releaseDate: "2016" }),
  track("c", "Song C", "Artist Z", "Album", { durationMs: 200_000 }),
];

/** A play ending at `ts` that lasted `ms`. Kuwait is UTC+3, so 21:00Z or later is the next local day. */
const at = (ts: string, trackUri: string, ms = 200_000) => play(ts, trackUri, ms);

function db(...plays: ReturnType<typeof at>[]) {
  const d = testDb();
  seed(d, TRACKS, plays);
  return d;
}

describe("discovery", () => {
  test("empty history", () => {
    expect(discovery(testDb(), { range: {} })).toEqual({ historyStart: null, months: [], totals: { hours: 0, newHours: 0, newShare: null, newArtists: 0, newSongs: 0 } });
  });

  test("counts first plays per month and the share of hours on songs first heard that month, leaving out the first month", () => {
    const d = db(at("2026-01-10T10:00:00Z", A, HOUR), at("2026-02-03T10:00:00Z", A, HOUR), at("2026-02-04T10:00:00Z", B, HOUR), at("2026-02-05T10:00:00Z", B, HOUR));
    const r = discovery(d, { range: {} });
    expect(r.historyStart).toBe("2026-01-10");
    expect(r.months).toEqual([{ month: "2026-02", hours: 3, newHours: 2, newShare: 0.667, newArtists: 1, newSongs: 1 }]);
  });

  test("a first play late on the last evening of a month belongs to the next local month", () => {
    const d = db(at("2026-01-10T10:00:00Z", A), at("2026-01-31T22:00:00Z", B));
    expect(discovery(d, { range: {} }).months.map((m) => [m.month, m.newSongs])).toEqual([["2026-02", 1]]);
  });

  test("lists a month's discoveries with what they came to since", () => {
    const d = db(at("2026-01-10T10:00:00Z", A), at("2026-02-03T10:00:00Z", B, HOUR), at("2026-04-03T10:00:00Z", B, HOUR));
    const r = monthDiscoveries(d, { month: "2026-02", limit: 10 });
    expect(r.artists).toEqual([{ artist: "Artist Y", firstDay: "2026-02-03", hours: 1, listens: 1, songs: 1, hoursSince: 2, imageUrl: null }]);
    expect(r.songs.map((s) => [s.name, s.firstDay, s.hours, s.hoursSince, s.listensSince])).toEqual([["Song B", "2026-02-03", 1, 2, 2]]);
    expect(monthDiscoveries(d, { month: "2026-03", limit: 10 })).toEqual({ month: "2026-03", artists: [], songs: [] });
  });

  test("recap discovery is null when the history starts inside the period", () => {
    const d = db(at("2026-01-10T10:00:00Z", A, HOUR), at("2026-02-03T10:00:00Z", B, HOUR));
    expect(periodDiscovery(d, { from: "2026-01-01", to: "2026-01-31" })).toBeNull();
    expect(periodDiscovery(d, { from: "2026-02-01", to: "2026-02-28" })).toEqual({ newSongs: 1, newArtists: 1, newHours: 1, newShare: 1 });
  });
});

/** Every month from `from` for `count` months gets one hour of `trackUri` on the 10th. */
function monthly(from: string, count: number, trackUri: string, ms = HOUR) {
  const [y, m] = from.split("-").map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) => at(new Date(Date.UTC(y, m - 1 + i, 10, 10)).toISOString(), trackUri, ms));
}

describe("comebacks", () => {
  test("an artist played, gone for six active months, then back", () => {
    const d = db(...monthly("2025-01", 4, A), ...monthly("2025-01", 16, B), ...monthly("2025-11", 2, A));
    const r = comebacks(d, { range: {}, limit: 10 });
    expect(r.items).toEqual([
      { artist: "Artist X", imageUrl: null, lastBefore: "2025-04-10", returned: "2025-11-10", gapMonths: 6, gapDays: 214, hoursBefore: 4, hoursSince: 2 },
    ]);
  });

  test("months with no listening at all do not count toward the gap", () => {
    const d = db(...monthly("2025-01", 4, A), ...monthly("2025-11", 2, A));
    expect(comebacks(d, { range: {}, limit: 10 }).items).toEqual([]);
  });

  test("a gap of five months, a small before, or a blip back is no comeback", () => {
    const five = db(...monthly("2025-01", 4, A), ...monthly("2025-01", 15, B), ...monthly("2025-10", 2, A));
    expect(comebacks(five, { range: {}, limit: 10 }).items).toEqual([]);
    const small = db(...monthly("2025-01", 2, A), ...monthly("2025-01", 16, B), ...monthly("2025-11", 2, A));
    expect(comebacks(small, { range: {}, limit: 10 }).items).toEqual([]);
    const blip = db(...monthly("2025-01", 4, A), ...monthly("2025-01", 16, B), ...monthly("2025-11", 1, A, 0.5 * HOUR));
    expect(comebacks(blip, { range: {}, limit: 10 }).items).toEqual([]);
  });

  test("plays under the floor inside the gap do not end it, and the range filters by the return day", () => {
    const d = db(...monthly("2025-01", 4, A), ...monthly("2025-01", 16, B), ...monthly("2025-07", 1, A, 600_000), ...monthly("2025-11", 2, A));
    expect(comebacks(d, { range: {}, limit: 10 }).items).toHaveLength(1);
    expect(comebacks(d, { range: { to: "2025-10-31" }, limit: 10 }).items).toEqual([]);
  });
});

describe("loyalty", () => {
  test("years over the floor and the longest run of consecutive ones", () => {
    const year = (y: number, trackUri: string, h = 3) => Array.from({ length: h }, (_, i) => at(`${y}-03-0${i + 1}T10:00:00Z`, trackUri, HOUR));
    const d = db(...year(2021, A), ...year(2022, A), ...year(2024, A), ...year(2025, A), ...year(2026, A), ...year(2021, B), ...year(2022, B, 1));
    const r = loyalty(d, { range: {}, limit: 10 });
    expect(r.years).toEqual([2021, 2022, 2024, 2025, 2026]);
    expect(r.items).toEqual([{ artist: "Artist X", imageUrl: null, years: [2021, 2022, 2024, 2025, 2026], hours: 15, run: { from: 2024, to: 2026, years: 3 } }]);
  });

  test("empty history", () => {
    expect(loyalty(testDb(), { range: {}, limit: 10 })).toMatchObject({ years: [], items: [] });
  });
});

describe("streaks", () => {
  test("current reaches yesterday, longest is the longest run in the range, by local day", () => {
    const d = db(
      at("2026-01-01T10:00:00Z", A),
      at("2026-01-02T10:00:00Z", A),
      at("2026-01-03T10:00:00Z", A),
      at("2026-01-03T22:00:00Z", B),
      at("2026-01-10T10:00:00Z", B),
      at("2026-01-11T10:00:00Z", B),
    );
    const r = streaks(d, { range: {}, today: "2026-01-12" });
    expect(r.longest).toEqual({ days: 4, from: "2026-01-01", to: "2026-01-04" });
    expect(r.current).toEqual({ days: 2, from: "2026-01-10", to: "2026-01-11" });
    expect(r.artists.map((a) => [a.artist, a.days])).toEqual([
      ["Artist X", 3],
      ["Artist Y", 2],
    ]);
    expect(currentStreak(d, "2026-01-13")).toBeNull();
  });

  test("a day of only short plays has no listen and breaks the streak", () => {
    const d = db(at("2026-01-01T10:00:00Z", A), at("2026-01-02T10:00:00Z", A, 5_000), at("2026-01-03T10:00:00Z", A));
    expect(streaks(d, { range: {}, today: "2026-01-03" }).longest).toEqual({ days: 1, from: "2026-01-01", to: "2026-01-01" });
  });

  test("empty history and a single day", () => {
    expect(streaks(testDb(), { range: {}, today: "2026-01-01" })).toEqual({ today: "2026-01-01", current: null, longest: null, artists: [] });
    expect(streaks(db(at("2026-01-01T10:00:00Z", A)), { range: {}, today: "2026-01-01" })).toMatchObject({ current: { days: 1 }, longest: { days: 1 }, artists: [] });
  });
});

describe("records", () => {
  test("biggest day, week, month, song in a day and the longest session", () => {
    const d = db(
      at("2026-01-05T10:00:00Z", A),
      at("2026-01-05T10:13:20Z", A),
      at("2026-01-05T10:30:00Z", B),
      at("2026-01-05T12:00:00Z", B),
      at("2026-02-01T10:00:00Z", B, 2 * HOUR),
    );
    const r = records(d, { range: {} });
    expect(r.day).toEqual({ day: "2026-02-01", hours: 2 });
    expect(r.week).toEqual({ week: "2026-01-26", hours: 2 });
    expect(r.month).toEqual({ month: "2026-02", hours: 2 });
    expect(r.songDay).toMatchObject({ day: "2026-01-05", listens: 2, song: { name: "Song A" } });
    expect(r.session).toEqual({ start: "2026-02-01T08:00:00.000Z", end: "2026-02-01T10:00:00.000Z", day: "2026-02-01", minutes: 120, hours: 2, plays: 1 });
    expect(r.sessionGapMinutes).toBe(15);
  });

  test("a gap of more than 15 minutes between one play's end and the next one's start ends a session", () => {
    const d = db(at("2026-01-05T10:00:00Z", A), at("2026-01-05T10:18:20Z", A), at("2026-01-05T10:40:00Z", A));
    expect(records(d, { range: {} }).session).toMatchObject({ minutes: 22, plays: 2 });
  });

  test("empty range", () => {
    expect(records(testDb(), { range: {} })).toEqual({ sessionGapMinutes: 15, day: null, week: null, month: null, songDay: null, session: null });
  });

  test("records set inside a span", () => {
    const d = db(at("2026-01-05T10:00:00Z", A), at("2026-02-01T10:00:00Z", B, 2 * HOUR));
    expect(recordsSetIn(d, { from: "2026-02-01", to: "2026-02-07" }).map((r) => r.record)).toEqual(["day", "session", "week", "month"]);
    expect(recordsSetIn(d, { from: "2026-03-01", to: "2026-03-07" })).toEqual([]);
  });
});

describe("milestones", () => {
  test("a song's 10th listen, an artist's 10th hour and the 100th hour, newest first, in range", () => {
    const listens = Array.from({ length: 10 }, (_, i) => at(`2026-01-${String(i + 1).padStart(2, "0")}T10:00:00Z`, A));
    const hoursOfY = Array.from({ length: 10 }, (_, i) => at(`2026-02-${String(i + 1).padStart(2, "0")}T10:00:00Z`, B, 10 * HOUR));
    const r = milestones(db(...listens, ...hoursOfY), { range: {}, limit: 10 });

    expect(r.items).toEqual([
      { kind: "total", threshold: 100, day: "2026-02-10" },
      { kind: "artist", threshold: 100, day: "2026-02-10", artist: "Artist Y", imageUrl: null },
      { kind: "song", threshold: 10, day: "2026-02-10", song: { songKey: songKey("Song B", "Artist Y"), uri: B, name: "Song B", artist: "Artist Y", albumArtUrl: null } },
      { kind: "artist", threshold: 50, day: "2026-02-05", artist: "Artist Y", imageUrl: null },
      { kind: "artist", threshold: 10, day: "2026-02-01", artist: "Artist Y", imageUrl: null },
      { kind: "song", threshold: 10, day: "2026-01-10", song: { songKey: songKey("Song A", "Artist X"), uri: A, name: "Song A", artist: "Artist X", albumArtUrl: null } },
    ]);
    expect(milestones(db(...listens, ...hoursOfY), { range: { to: "2026-01-31" }, limit: 10 }).items.map((m) => m.kind)).toEqual(["song"]);
  });

  test("short plays are not listens", () => {
    const plays = Array.from({ length: 10 }, (_, i) => at(`2026-01-${String(i + 1).padStart(2, "0")}T10:00:00Z`, A, i === 0 ? 5_000 : 200_000));
    expect(milestones(db(...plays), { range: {}, limit: 10 }).items).toEqual([]);
  });
});

describe("decades and listening age", () => {
  test("hours by release decade and the time-weighted median release year, leaving undated songs out", () => {
    const d = db(at("2026-01-05T10:00:00Z", A, HOUR), at("2026-01-05T12:00:00Z", B, 2 * HOUR), at("2026-01-05T14:00:00Z", C, HOUR));
    expect(decades(d, { range: {} })).toEqual({
      decades: [
        { decade: 1990, hours: 1, plays: 1, share: 0.333 },
        { decade: 2010, hours: 2, plays: 1, share: 0.667 },
      ],
      listeningAge: 2016,
      coverage: { hoursDated: 3, hoursTotal: 4, share: 0.75, playsShare: 0.667 },
    });
  });

  test("no release dates", () => {
    expect(decades(db(at("2026-01-05T10:00:00Z", C)), { range: {} })).toMatchObject({ decades: [], listeningAge: null, coverage: { share: 0 } });
    expect(decades(testDb(), { range: {} })).toMatchObject({ listeningAge: null, coverage: { share: null } });
  });
});

describe("year against year", () => {
  test("totals, new artists, rank change and tag shares", () => {
    const d = db(
      at("2025-03-01T10:00:00Z", A, 2 * HOUR),
      at("2025-03-02T10:00:00Z", B, HOUR),
      at("2026-03-01T10:00:00Z", B, 3 * HOUR),
      at("2026-03-02T10:00:00Z", A, HOUR),
      at("2026-03-03T10:00:00Z", C, HOUR),
    );
    upsertTags(d, [{ uri: B, genres: ["rock"], moods: ["calm"], energy: 3, valence: 3, language: "en", model: "m", confidence: "high" }]);
    const r = yearCompare(d, { a: 2025, b: 2026 });
    expect(r.years).toEqual([2025, 2026]);
    expect(r.a).toEqual({ year: 2025, hours: 3, plays: 2, listens: 2, artists: 2, songs: 2, newArtists: 2, newSongs: 2 });
    expect(r.b).toMatchObject({ year: 2026, hours: 5, newArtists: 1, newSongs: 1 });
    expect(r.artists.map((x) => [x.artist, x.a?.rank ?? null, x.b?.rank ?? null, x.change])).toEqual([
      ["Artist Y", 2, 1, 1],
      ["Artist X", 1, 2, -1],
      ["Artist Z", null, 3, null],
    ]);
    expect(r.genres).toEqual([{ value: "rock", a: 1, b: 1 }]);
  });

  test("the year before's top artists that fell out follow in their rank this year", () => {
    const d = testDb();
    const ids = [...Array(10).keys()].map((i) => `n${i}`);
    seed(
      d,
      [track("f1", "F1", "Faller 1", null), track("f2", "F2", "Faller 2", null), ...ids.map((id) => track(id, id, `New ${id}`, null))],
      [
        at("2025-03-01T10:00:00Z", uri("f1"), 3 * HOUR),
        at("2025-03-02T10:00:00Z", uri("f2"), 2 * HOUR),
        ...ids.map((id, i) => at(`2026-03-${String(i + 1).padStart(2, "0")}T10:00:00Z`, uri(id), (20 - i) * HOUR)),
        at("2026-04-01T10:00:00Z", uri("f2"), 2 * HOUR),
        at("2026-04-02T10:00:00Z", uri("f1"), HOUR),
      ],
    );
    const r = yearCompare(d, { a: 2025, b: 2026 });
    expect(r.artists.slice(10).map((x) => [x.artist, x.b?.rank])).toEqual([
      ["Faller 2", 11],
      ["Faller 1", 12],
    ]);
  });
});

describe("podcasts", () => {
  test("hours by show and recent episodes, music left out", () => {
    const d = testDb();
    const episode = (ts: string, show: string, name: string, ms: number) =>
      play(ts, null as unknown as string, ms, { kind: "episode", episodeUri: `spotify:episode:${name}`, episodeName: name, showName: show });
    seed(d, TRACKS, [episode("2026-01-05T10:00:00Z", "Show 1", "e1", HOUR), episode("2026-01-06T10:00:00Z", "Show 1", "e2", HOUR), episode("2026-01-07T10:00:00Z", "Show 2", "e3", 1_800_000), at("2026-01-07T12:00:00Z", A)]);
    const r = podcasts(d, { range: {}, limit: 10 });
    expect(r.hours).toBe(2.5);
    expect(r.plays).toBe(3);
    expect(r.shows.map((s) => [s.show, s.hours, s.episodes])).toEqual([
      ["Show 1", 2, 2],
      ["Show 2", 0.5, 1],
    ]);
    expect(r.recent[0]).toEqual({ ts: "2026-01-07T10:00:00.000Z", day: "2026-01-07", show: "Show 2", episode: "e3", uri: "spotify:episode:e3", minutes: 30 });
    expect(podcasts(testDb(), { range: {}, limit: 10 })).toEqual({ hours: 0, plays: 0, shows: [], recent: [] });
  });

  test("audiobooks are kept apart from podcasts, with the book as the show", () => {
    const d = testDb();
    const spoken = (ts: string, kind: "episode" | "audiobook", show: string, name: string) =>
      play(ts, null as unknown as string, HOUR, { kind, episodeUri: `spotify:episode:${name}`, episodeName: name, showName: show });
    seed(d, TRACKS, [spoken("2026-01-05T10:00:00Z", "episode", "Show", "e1"), spoken("2026-01-06T10:00:00Z", "audiobook", "Book", "c1"), spoken("2026-01-07T10:00:00Z", "audiobook", "Book", "c2"), at("2026-01-07T12:00:00Z", A)]);

    expect(audiobooks(d, { range: {}, limit: 10 }).shows).toMatchObject([{ show: "Book", hours: 2, episodes: 2 }]);
    expect(podcasts(d, { range: {}, limit: 10 }).shows).toMatchObject([{ show: "Show", hours: 1 }]);
    expect(spokenHours(d, {})).toEqual({ podcastHours: 1, audiobookHours: 2 });
    expect(spokenHours(d, { to: "2026-01-05" })).toEqual({ podcastHours: 1, audiobookHours: 0 });
  });

  test("an episode played for a few seconds keeps those seconds, not rounded to zero minutes", () => {
    const d = testDb();
    seed(d, [], [play("2026-01-04T10:00:00Z", null as unknown as string, HOUR, { kind: "episode", episodeUri: "spotify:episode:e0", episodeName: "e0", showName: "Show" }), play("2026-01-05T10:00:00Z", null as unknown as string, 20_000, { kind: "episode", episodeUri: "spotify:episode:e1", episodeName: "e1", showName: "Show" })]);

    const [episode] = podcasts(d, { range: {}, limit: 10 }).recent;

    expect(episode!.minutes).toBe(20_000 / 60_000);
  });
});

describe("a show or book", () => {
  const part = (kind: "episode" | "audiobook", ts: string, show: string, name: string, minutes: number, ended = true) =>
    play(ts, null as unknown as string, minutes * 60_000, { kind, episodeUri: `spotify:episode:${name}`, episodeName: name, showName: show, reasonEnd: ended ? "trackdone" : "endplay" });
  const today = "2026-06-30";

  test("its state: active, paused, and finished for books only", () => {
    const d = testDb();
    seed(d, [], [
      part("episode", "2026-06-01T10:00:00Z", "Active", "a1", 60),
      part("episode", "2026-05-31T10:00:00Z", "Paused", "p1", 60),
      part("audiobook", "2026-06-20T10:00:00Z", "Done", "d1", 70),
      // Opening the credits for a moment does not make the book unfinished.
      part("audiobook", "2026-06-20T12:00:00Z", "Done", "d2", 0.5, false),
      part("audiobook", "2026-06-28T10:00:00Z", "Between chapters", "b1", 70),
      part("audiobook", "2026-03-01T10:00:00Z", "Left", "l1", 70),
      part("audiobook", "2026-03-02T10:00:00Z", "Left", "l2", 10, false),
    ]);
    const states = (r: ReturnType<typeof podcasts>) => Object.fromEntries(r.shows.map((s) => [s.show, s.state]));
    expect(states(podcasts(d, { range: {}, limit: 10, today }))).toEqual({ Active: "active", Paused: "paused" });
    expect(states(audiobooks(d, { range: {}, limit: 10, today }))).toEqual({ Done: "finished", "Between chapters": "active", Left: "paused" });
    // The state is about all time, whatever the range shows.
    const early = audiobooks(d, { range: { to: "2026-03-01" }, limit: 10, today });
    expect(states(early)).toEqual({ Left: "paused" });
    expect(early.shows[0]).toMatchObject({ lastPlayed: "2026-03-01T10:00:00.000Z", firstEver: "2026-03-01T10:00:00.000Z", lastEver: "2026-03-02T10:00:00.000Z" });
  });

  test("under 5 minutes in all, it counts nowhere; at 5 minutes it does, whatever the range shows", () => {
    const d = testDb();
    const sampled = part("audiobook", "2026-06-02T10:00:00Z", "Sampled", "s1", 4.9);
    seed(d, [], [sampled, part("audiobook", "2026-05-01T10:00:00Z", "Kept", "k1", 3), part("audiobook", "2026-06-01T10:00:00Z", "Kept", "k2", 2), part("episode", "2026-06-01T10:00:00Z", "Sampled", "e1", 60)]);
    const june = audiobooks(d, { range: { from: "2026-06-01" }, limit: 10, today });
    expect(june).toMatchObject({ plays: 1, shows: [{ show: "Kept" }], recent: [{ show: "Kept" }] });
    expect(june.shows).toHaveLength(1);
    expect(june.recent).toHaveLength(1);
    expect(spokenHours(d, {}).audiobookHours).toBeCloseTo(5 / 60);
    expect(spokenShow(d, "audiobook", { show: "Sampled", range: {}, period: "month", today })).toBeNull();

    seed(d, [], [part("audiobook", "2026-06-03T10:00:00Z", "Sampled", "s2", 1)]);
    expect(audiobooks(d, { range: {}, limit: 10, today }).shows.map((s) => s.show)).toEqual(["Sampled", "Kept"]);
  });

  test("its page: the range's listening, all-time standing, and every episode", () => {
    const d = testDb();
    seed(d, [], [
      part("episode", "2026-01-05T10:00:00Z", "Show", "e1", 20, false),
      part("episode", "2026-01-06T10:00:00Z", "Show", "e1", 10),
      part("episode", "2026-02-06T10:00:00Z", "Show", "e2", 30, false),
      part("episode", "2026-02-06T12:00:00Z", "Bigger", "x", 180),
      part("audiobook", "2026-02-06T12:00:00Z", "Show", "c1", 600),
    ]);
    const page = spokenShow(d, "episode", { show: "Show", range: { to: "2026-01-31" }, period: "month", today })!;
    expect(page.totals).toEqual({ hours: 0.5, plays: 2, listens: 2 });
    expect(page.timeline).toEqual([{ period: "2026-01", hours: 0.5, plays: 2, listens: 2 }]);
    expect(page.episodes).toEqual([{ uri: "spotify:episode:e1", episode: "e1", minutes: 30, plays: 2, finished: true, firstPlayed: "2026-01-05T10:00:00.000Z", lastPlayed: "2026-01-06T10:00:00.000Z" }]);
    expect(page.allTime).toMatchObject({ hours: 1, rank: 2, share: 0.25, days: 3, episodes: 2, finished: 1 });
    expect(spokenShow(d, "episode", { show: "Show", range: { to: "2020-01-01" }, period: "month", today })).toMatchObject({ totals: { hours: 0, plays: 0 }, episodes: [] });
    expect(spokenShow(d, "audiobook", { show: "Bigger", range: {}, period: "month", today })).toBeNull();
  });
});

describe("recap facts", () => {
  test("carry the period's discovery, comebacks, records, streak and milestones", () => {
    const d = db(...monthly("2025-01", 4, A), ...monthly("2025-01", 16, B), ...monthly("2025-11", 1, A, 7 * HOUR));

    const facts = recapFacts(d, "monthly", { from: "2025-11-01", to: "2025-11-30", inProgress: false }, null);

    expect(facts.discovery).toEqual({ newSongs: 0, newArtists: 0, newHours: 0, newShare: 0 });
    expect(facts.comebacks?.map((c) => c.artist)).toEqual(["Artist X"]);
    expect(facts.records?.map((r) => r.record)).toEqual(["day", "session", "week", "month"]);
    expect(facts.streak).toEqual({ days: 1, from: "2025-11-10", to: "2025-11-10" });
    expect(facts.milestones?.map((m) => [m.kind, m.threshold])).toEqual([["artist", 10]]);
  });
});
