import { sql, type SQL } from "drizzle-orm";
import type { Db } from "../db/client";
import { shiftDay } from "../digest/periods";
import { hours, iso, LISTEN, periodExpr, playsWhere, type Period, type Range } from "./common";

const EPISODE_MS = sql.raw("coalesce(p.ms_played, 0)");

export type SpokenKind = "episode" | "audiobook";

/** `limit` counts shows; `recent` the latest episodes, as many as `limit` when left out. */
type Options = { range: Range; limit: number; recent?: number; today?: string };

/** Podcast listening: plays of kind `episode`, by show, and the latest episodes. */
export const podcasts = (db: Db, options: Options) => spoken(db, "episode", options);

/** Audiobook listening in the same shape: a book is the show, a chapter the episode. */
export const audiobooks = (db: Db, options: Options) => spoken(db, "audiobook", options);

export const SPOKEN_RULES = {
  /** A show or book with less listening than this in all was opened by accident or only sampled: no figure counts it. */
  minMinutes: 5,
  /** Played within this many days, a show is still being listened to. */
  activeDays: 30,
  /** A book counts as finished from this much listening, when its latest chapter played to the end and nothing followed for `restDays`. */
  finishedMinutes: 60,
  restDays: 7,
} as const;

/** Where the owner stands with a show or book, over all time. `finished` is for books only, and a guess: Spotify's history does not say how many chapters a book has. */
export const SPOKEN_STATES = ["active", "finished", "paused"] as const;
export type SpokenState = (typeof SPOKEN_STATES)[number];

type StateInput = { ms: number; lastDay: string; endedLast: boolean };

export function spokenState(kind: SpokenKind, { ms, lastDay, endedLast }: StateInput, today: string): SpokenState {
  const { activeDays, finishedMinutes, restDays } = SPOKEN_RULES;
  if (kind === "audiobook" && endedLast && ms >= finishedMinutes * 60_000 && lastDay <= shiftDay(today, -restDays)) return "finished";
  return lastDay > shiftDay(today, -activeDays) ? "active" : "paused";
}

/** The plays of podcasts or audiobooks in a range, without the shows under `minMinutes` over all time. */
export function spokenWhere(kind: SpokenKind, range: Range, ...extra: (SQL | undefined)[]): SQL {
  const known = sql`coalesce(p.show_name, '') in (select coalesce(s.show_name, '') from plays s where s.kind = ${kind}
    group by 1 having sum(coalesce(s.ms_played, 0)) >= ${SPOKEN_RULES.minMinutes * 60_000})`;
  return playsWhere(kind, range, known, ...extra);
}

/** An episode or chapter: its URI, or its name where the history has none. */
const PART = sql.raw("coalesce(p.episode_uri, p.episode_name)");
/** A part played to its end at least once. */
const ENDED = sql.raw("p.reason_end = 'trackdone'");

/** The all-time standing of every show, or of one: a few seconds of a chapter do not count as the latest one. */
function standings(db: Db, kind: SpokenKind, today: string, show?: string) {
  const rows = db.all<{ show: string | null; ms: number; last_day: string; first_ts: number; last_ts: number; ended_last: number | null }>(sql`
    with own as (select p.id, p.ts, p.day, p.show_name as show, ${EPISODE_MS} as ms, ${ENDED} as ended from plays p
      where ${spokenWhere(kind, {}, show === undefined ? undefined : sql`p.show_name = ${show}`)})
    select show, sum(ms) as ms, max(day) as last_day, min(ts) as first_ts, max(ts) as last_ts, max(case when place = 1 and ms >= 60000 then ended end) as ended_last
    from (select *, row_number() over (partition by show order by ms >= 60000 desc, ts desc, id desc) as place from own) group by show`);
  return new Map(rows.map((r) => [r.show, { state: spokenState(kind, { ms: r.ms, lastDay: r.last_day, endedLast: r.ended_last === 1 }, today), firstEver: iso(r.first_ts)!, lastEver: iso(r.last_ts)! }]));
}

/** Genres by show name; a show without one is not in it. */
const genres = (db: Db, kind: SpokenKind, show?: string) =>
  new Map(db.all<{ show: string; genre: string }>(sql`select show, genre from show_genres where kind = ${kind} ${show === undefined ? sql`` : sql`and show = ${show}`}`).map((g) => [g.show, g.genre]));

/** Hours of podcasts and audiobooks, which the music figures leave out. */
export function spokenHours(db: Db, range: Range) {
  const of = (kind: SpokenKind) => hours(db.all<{ ms: number | null }>(sql`select sum(${EPISODE_MS}) as ms from plays p where ${spokenWhere(kind, range)}`)[0]?.ms ?? 0);
  return { podcastHours: of("episode"), audiobookHours: of("audiobook") };
}

function spoken(db: Db, kind: SpokenKind, { range, limit, recent: latest = limit, today }: Options) {
  const where = spokenWhere(kind, range);
  const shows = db.all<{ show: string | null; ms: number; plays: number; episodes: number; finished: number; first_ts: number; last_ts: number }>(sql`
    select p.show_name as show, sum(${EPISODE_MS}) as ms, count(*) as plays, count(distinct ${PART}) as episodes,
      count(distinct case when ${ENDED} then ${PART} end) as finished,
      min(p.ts) as first_ts, max(p.ts) as last_ts
    from plays p where ${where} group by p.show_name order by ms desc, show limit ${limit}`);
  const recent = db.all<{ ts: number; day: string; show: string | null; episode: string | null; uri: string | null; ms: number }>(sql`
    select p.ts, p.day, p.show_name as show, p.episode_name as episode, p.episode_uri as uri, ${EPISODE_MS} as ms
    from plays p where ${where} order by p.ts desc, p.id desc limit ${latest}`);
  const standing = today ? standings(db, kind, today) : null;
  const genre = genres(db, kind);
  const total = db.all<{ ms: number | null; plays: number }>(sql`select sum(${EPISODE_MS}) as ms, count(*) as plays from plays p where ${where}`)[0]!;
  return {
    hours: hours(total.ms ?? 0),
    plays: total.plays,
    shows: shows.map((s) => ({ show: s.show, genre: genre.get(s.show ?? "") ?? null, hours: hours(s.ms), plays: s.plays, episodes: s.episodes, finished: s.finished, firstPlayed: iso(s.first_ts), lastPlayed: iso(s.last_ts), ...standing?.get(s.show) })),
    recent: recent.map((r) => ({ ts: iso(r.ts)!, day: r.day, show: r.show, episode: r.episode, uri: r.uri, minutes: r.ms / 60_000 })),
  };
}

type ShowOptions = { show: string; range: Range; period: Period; today: string };

/** One show or book: its listening in the range with every episode or chapter, and where it stands over all time. Null when it has less than `minMinutes`. */
export function spokenShow(db: Db, kind: SpokenKind, { show, range, period, today }: ShowOptions) {
  const all = db.all<{ show: string | null; ms: number; days: number; episodes: number; finished: number; first_ts: number; last_ts: number }>(sql`
    select p.show_name as show, sum(${EPISODE_MS}) as ms, count(distinct p.day) as days, count(distinct ${PART}) as episodes,
      count(distinct case when ${ENDED} then ${PART} end) as finished, min(p.ts) as first_ts, max(p.ts) as last_ts
    from plays p where ${spokenWhere(kind, {})} group by p.show_name`);
  const own = all.find((s) => s.show === show);
  if (!own) return null;
  const allMs = all.reduce((sum, s) => sum + s.ms, 0);
  const where = spokenWhere(kind, range, sql`p.show_name = ${show}`);
  const timeline = db.all<{ period: string; ms: number; plays: number; listens: number }>(sql`
    select ${periodExpr(period)} as period, sum(${EPISODE_MS}) as ms, count(*) as plays, sum(${LISTEN}) as listens
    from plays p where ${where} group by period order by period`);
  const episodes = db.all<{ uri: string | null; episode: string | null; ms: number; plays: number; finished: number | null; first_ts: number; last_ts: number }>(sql`
    select p.episode_uri as uri, max(p.episode_name) as episode, sum(${EPISODE_MS}) as ms, count(*) as plays, max(${ENDED}) as finished,
      min(p.ts) as first_ts, max(p.ts) as last_ts
    from plays p where ${where} group by ${PART} order by last_ts desc, uri`);
  const sum = (key: "ms" | "plays" | "listens") => timeline.reduce((n, t) => n + t[key], 0);
  return {
    show,
    genre: genres(db, kind, show).get(show) ?? null,
    state: standings(db, kind, today, show).get(show)!.state,
    totals: { hours: hours(sum("ms")), plays: sum("plays"), listens: sum("listens") },
    allTime: {
      hours: hours(own.ms),
      rank: own.ms > 0 ? all.filter((s) => s.ms > own.ms).length + 1 : null,
      share: allMs > 0 ? own.ms / allMs : null,
      days: own.days,
      episodes: own.episodes,
      finished: own.finished,
      firstPlayed: iso(own.first_ts)!,
      lastPlayed: iso(own.last_ts)!,
    },
    timeline: timeline.map((t) => ({ period: t.period, hours: hours(t.ms), plays: t.plays, listens: t.listens })),
    episodes: episodes.map((e) => ({ uri: e.uri, episode: e.episode, minutes: e.ms / 60_000, plays: e.plays, finished: e.finished === 1, firstPlayed: iso(e.first_ts)!, lastPlayed: iso(e.last_ts)! })),
  };
}
