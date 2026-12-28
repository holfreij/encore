import { sql, type SQL } from "drizzle-orm";
import type { Db } from "../db/client";
import { hours, LISTEN, MS, MUSIC, musicWhere, type Range, withArtistImages } from "./common";
import { SPOKEN_RULES } from "./podcasts";

/** What a Patterns figure counts. Music is the default everywhere: only it has songs, albums and skips. */
export const LISTENING = ["music", "podcasts", "audiobooks", "all"] as const;
export type Listening = (typeof LISTENING)[number];

export type Medium = "music" | "podcast" | "audiobook";

/**
 * The plays behind one choice of listening, for a query that reads `p` (and `t`, null for spoken audio).
 * `name` is who or what was played: the artist, the show or the book; `item` the song, episode or chapter.
 * Read names back with `named`: outside music they carry their kind, so an artist and a podcast of one name stay apart.
 */
type Source = { from: SQL; where: (range: Range, ...extra: (SQL | undefined)[]) => SQL; name: SQL; item: SQL };

const MUSIC_SOURCE: Source = { from: MUSIC, where: musicWhere, name: sql.raw("t.artist"), item: sql.raw("t.song_key") };

const KINDS = { podcasts: "'episode'", audiobooks: "'audiobook'", all: "'episode', 'audiobook'" } as const;

export function source(of: Listening): Source {
  if (of === "music") return MUSIC_SOURCE;
  const kinds = sql.raw(KINDS[of]);
  // The rule of `spokenWhere`, for more than one kind at a time.
  const known = sql`(p.kind in (${kinds}) and (p.kind, coalesce(p.show_name, '')) in (select s.kind, coalesce(s.show_name, '') from plays s
    where s.kind in (${kinds}) group by 1, 2 having sum(coalesce(s.ms_played, 0)) >= ${SPOKEN_RULES.minMinutes * 60_000}))`;
  const counted = of === "all" ? sql`((p.kind = 'track' and t.uri is not null) or ${known})` : known;
  return {
    from: sql.raw("plays p left join tracks t on t.uri = p.track_uri"),
    where: (range, ...extra) =>
      sql.join([counted, range.from ? sql`p.day >= ${range.from}` : undefined, range.to ? sql`p.day <= ${range.to}` : undefined, ...extra].filter((x) => x !== undefined), sql` and `),
    name: sql.raw("(p.kind || ':' || case when p.kind = 'track' then t.artist else coalesce(p.show_name, case p.kind when 'episode' then 'Unnamed show' else 'Unnamed book' end) end)"),
    item: sql.raw("case when p.kind = 'track' then t.song_key else coalesce(p.episode_uri, p.episode_name) end"),
  };
}

const MEDIUM: Record<string, Medium> = { track: "music", episode: "podcast", audiobook: "audiobook" };

/** The plain name in `artist`, the artist's image, and, outside music, which `medium` it is. */
export function named<T extends { artist: string }>(db: Db, of: Listening, rows: T[]): (T & { imageUrl: string | null; medium?: Medium })[] {
  if (of === "music") return withArtistImages(db, rows);
  const plain = rows.map((r) => {
    const cut = r.artist.indexOf(":");
    return { ...r, artist: r.artist.slice(cut + 1), medium: MEDIUM[r.artist.slice(0, cut)]! };
  });
  return withArtistImages(db, plain).map((r) => (r.medium === "music" ? r : { ...r, imageUrl: null }));
}

export type NamesParams = { of: Listening; range: Range; limit: number; weekday?: number; hour?: number };

/** The artists, shows and books listened to most, by hours, in a range and optionally one hour of the week. */
export function topNames(db: Db, { of, range, limit, weekday, hour }: NamesParams) {
  const s = source(of);
  const where = s.where(range, weekday === undefined ? undefined : sql`p.weekday = ${weekday}`, hour === undefined ? undefined : sql`p.hour = ${hour}`);
  const rows = db.all<{ artist: string; ms: number; plays: number; listens: number; items: number }>(sql`
    select ${s.name} as artist, sum(${MS}) as ms, count(*) as plays, sum(${LISTEN}) as listens, count(distinct ${s.item}) as items
    from ${s.from} where ${where} group by 1 order by ms desc, artist limit ${limit}`);
  return named(
    db,
    of,
    rows.map((r) => ({ artist: r.artist, hours: hours(r.ms), plays: r.plays, listens: r.listens, items: r.items })),
  );
}
