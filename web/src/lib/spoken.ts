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
  recent: (a, b) => newest(a.lastPlayed, b.lastPlayed),
  first: (a, b) => newest(a.firstPlayed, b.firstPlayed),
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

export const pickShows = (shows: SpokenRow[], { sort, filter, q }: { sort: ShowSort; filter: ShowFilter; q?: string }): SpokenRow[] =>
  shows.filter((s) => (filter === "all" || s.state === filter) && has(s.show, q)).sort((a, b) => SHOW_ORDER[sort](a, b) || b.hours - a.hours || byName(a.show, b.show));

export const pickParts = (parts: SpokenPart[], { sort, filter, q }: { sort: PartSort; filter: PartFilter; q?: string }): SpokenPart[] =>
  parts.filter((p) => (filter === "all" || p.finished === (filter === "finished")) && has(p.episode, q)).sort((a, b) => PART_ORDER[sort](a, b) || newest(a.lastPlayed, b.lastPlayed));
