import type { Podcasts, SpokenPart, SpokenState } from "../api/types";

export type SpokenRow = Podcasts["shows"][number];

export type ShowSort = "hours" | "recent" | "first" | "parts" | "name";
export type ShowFilter = "all" | SpokenState;
export type PartSort = "recent" | "first" | "longest" | "name";
export type PartFilter = "all" | "finished" | "unfinished";

const names = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
/** Newest first; what has no date goes last. */
const newest = (a: string | null, b: string | null) => (b ?? "").localeCompare(a ?? "");
/** Oldest first; what has no date goes last. */
const oldest = (a: string | null, b: string | null) => (a ?? "~").localeCompare(b ?? "~");
/** What has no name goes last. */
const byName = (a: string | null, b: string | null) => Number(a === null) - Number(b === null) || names.compare(a ?? "", b ?? "");

const SHOW_ORDER: Record<ShowSort, (a: SpokenRow, b: SpokenRow) => number> = {
  hours: (a, b) => b.hours - a.hours,
  recent: (a, b) => newest(a.lastEver, b.lastEver),
  first: (a, b) => newest(a.firstEver, b.firstEver),
  parts: (a, b) => b.episodes - a.episodes,
  name: (a, b) => byName(a.show, b.show),
};

const PART_ORDER: Record<PartSort, (a: SpokenPart, b: SpokenPart) => number> = {
  recent: (a, b) => newest(a.lastPlayed, b.lastPlayed),
  first: (a, b) => oldest(a.firstPlayed, b.firstPlayed),
  longest: (a, b) => b.minutes - a.minutes,
  name: (a, b) => byName(a.episode, b.episode),
};

/** Case and accents do not matter: "cafe" finds "Café". */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const has = (name: string | null, q: string | undefined) => !q || fold(name ?? "").includes(fold(q));

/** The filter value for shows without a genre. */
export const NO_GENRE = "-";
export const genreLabel = (genre: string): string => (genre === NO_GENRE ? "No genre" : genre);

/** Every genre among the shows, most hours first; the shows without one come last. */
export function genresOf(shows: SpokenRow[]): { genre: string; hours: number; shows: number }[] {
  const found = new Map<string, { genre: string; hours: number; shows: number }>();
  for (const s of shows) {
    const genre = s.genre ?? NO_GENRE;
    const g = found.get(genre) ?? { genre, hours: 0, shows: 0 };
    found.set(genre, { genre, hours: g.hours + s.hours, shows: g.shows + 1 });
  }
  return [...found.values()].sort((a, b) => Number(a.genre === NO_GENRE) - Number(b.genre === NO_GENRE) || b.hours - a.hours || names.compare(a.genre, b.genre));
}

/** An empty `genre` is every genre. */
export const pickShows = (shows: SpokenRow[], { sort, filter, q, genre }: { sort: ShowSort; filter: ShowFilter; q?: string; genre?: string }): SpokenRow[] =>
  shows.filter((s) => (filter === "all" || s.state === filter) && (!genre || (s.genre ?? NO_GENRE) === genre) && has(s.show, q)).sort((a, b) => SHOW_ORDER[sort](a, b) || b.hours - a.hours || byName(a.show, b.show));

export const pickParts = (parts: SpokenPart[], { sort, filter, q }: { sort: PartSort; filter: PartFilter; q?: string }): SpokenPart[] =>
  parts.filter((p) => (filter === "all" || p.finished === (filter === "finished")) && has(p.episode, q)).sort((a, b) => PART_ORDER[sort](a, b) || newest(a.lastPlayed, b.lastPlayed));
