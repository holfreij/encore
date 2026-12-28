import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { hours, LISTEN, type Range } from "./common";
import { type Listening, named, source } from "./listening";

type Row = { ts: number; day: string; country: string; ms: number; music: number; song_key: string | null; uri: string | null; name: string | null; artist: string | null; album_art_url: string | null; listen: number; who: string | null };

type Trip = { rows: Row[] };

/**
 * Stretches away from home, found in all plays. `of` sets what a trip counts and lists: songs for music, else the
 * artists, shows and books; a trip without a play of it is left out.
 */
export function trips(db: Db, { range, homeCountry, minPlays, topTracks, of = "music" }: { range: Range; homeCountry?: string; minPlays: number; topTracks: number; of?: Listening }) {
  const s = source(of);
  const home = homeCountry ?? mostPlayedCountry(db);
  if (!home) return { homeCountry: null, trips: [] };
  const rows = db.all<Row>(sql`
    select p.ts, p.day, p.conn_country as country, coalesce(p.ms_played, t.duration_ms, 0) as ms, p.kind = 'track' as music,
      t.song_key, t.uri, t.name, t.artist, t.album_art_url, ${LISTEN} as listen, ${of === "music" ? sql`null` : sql`case when ${s.where({})} then ${s.name} end`} as who
    from plays p left join tracks t on t.uri = p.track_uri
    where p.conn_country is not null
      ${range.from ? sql`and p.day >= ${range.from}` : sql``}
      ${range.to ? sql`and p.day <= ${range.to}` : sql``}
    order by p.ts`);
  const found: Trip[] = [];
  let current: Trip | null = null;
  for (const row of rows) {
    if (row.country === home) {
      current = null;
      continue;
    }
    if (!current) {
      current = { rows: [] };
      found.push(current);
    }
    current.rows.push(row);
  }
  return {
    homeCountry: home,
    trips: found
      .filter((trip) => trip.rows.length >= minPlays)
      .map((trip) => (of === "music" ? summarize(trip, topTracks) : { ...summarize(trip, 0), ...count(db, of, trip, topTracks) }))
      .filter((trip) => trip.plays > 0)
      .reverse(),
  };
}

export const mostPlayedCountry = (db: Db): string | undefined =>
  db.all<{ country: string }>(sql`select conn_country as country from plays where conn_country is not null group by conn_country order by count(*) desc limit 1`)[0]?.country;

function summarize({ rows }: Trip, topTracks: number) {
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  const countries = new Map<string, number>();
  const songs = new Map<string, { songKey: string; uri: string; name: string; artist: string; albumArtUrl: string | null; plays: number; listens: number; ms: number }>();
  let ms = 0;
  for (const r of rows) {
    countries.set(r.country, (countries.get(r.country) ?? 0) + 1);
    if (!r.music || !r.song_key) continue;
    ms += r.ms;
    const s = songs.get(r.song_key) ?? { songKey: r.song_key, uri: r.uri!, name: r.name!, artist: r.artist!, albumArtUrl: null, plays: 0, listens: 0, ms: 0 };
    s.albumArtUrl ??= r.album_art_url;
    s.plays++;
    s.listens += r.listen;
    s.ms += r.ms;
    songs.set(r.song_key, s);
  }
  const startDay = first.day;
  const endDay = last.day;
  return {
    start: new Date(first.ts).toISOString(),
    end: new Date(last.ts).toISOString(),
    startDay,
    endDay,
    days: Math.round((Date.parse(endDay) - Date.parse(startDay)) / 86_400_000) + 1,
    countries: [...countries.entries()].map(([country, plays]) => ({ country, plays })).sort((a, b) => b.plays - a.plays),
    plays: rows.length,
    hours: hours(ms),
    topTracks: [...songs.values()]
      .sort((a, b) => b.listens - a.listens || b.ms - a.ms)
      .slice(0, topTracks)
      .map(({ ms: songMs, ...s }) => ({ ...s, hours: hours(songMs) })),
  };
}

/** A trip's plays and hours of one kind of listening, with the names behind most of them. */
function count(db: Db, of: Listening, { rows }: Trip, limit: number) {
  const own = rows.filter((r) => r.who !== null);
  const names = new Map<string, { artist: string; plays: number; ms: number }>();
  for (const r of own) {
    const n = names.get(r.who!) ?? { artist: r.who!, plays: 0, ms: 0 };
    n.plays++;
    n.ms += r.ms;
    names.set(r.who!, n);
  }
  const countries = new Map<string, number>();
  for (const r of own) countries.set(r.country, (countries.get(r.country) ?? 0) + 1);
  const top = [...names.values()].sort((a, b) => b.ms - a.ms || a.artist.localeCompare(b.artist)).slice(0, limit);
  return {
    countries: [...countries.entries()].map(([country, plays]) => ({ country, plays })).sort((a, b) => b.plays - a.plays),
    plays: own.length,
    hours: hours(own.reduce((sum, r) => sum + r.ms, 0)),
    topNames: named(db, of, top.map(({ ms, ...n }) => ({ ...n, hours: hours(ms) }))),
  };
}
