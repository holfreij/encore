import { and, eq, sql } from "drizzle-orm";
import type { SpokenKind } from "../analytics/podcasts";
import type { Db } from "../db/client";
import { showGenres } from "../db/schema";

type Show = { kind: SpokenKind; show: string };

export const isPlayedShow = (db: Db, { kind, show }: Show): boolean =>
  db.all(sql`select 1 from plays where kind = ${kind} and show_name = ${show} limit 1`).length > 0;

/** Null takes the genre away. */
export function setGenre(db: Db, { kind, show, genre, source, now }: Show & { genre: string | null; source: "owner" | "apple"; now: number }): void {
  if (genre === null) {
    db.delete(showGenres).where(and(eq(showGenres.kind, kind), eq(showGenres.show, show))).run();
    return;
  }
  const row = { genre, source, updatedAt: now };
  db.insert(showGenres).values({ kind, show, ...row }).onConflictDoUpdate({ target: [showGenres.kind, showGenres.show], set: row }).run();
}

const SEARCH = "https://itunes.apple.com/search";
const TIMEOUT_MS = 10_000;

/** Letters and digits only: catalogues differ in punctuation, capitals and accents. */
const plain = (title: string) => title.normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
/** Apple writes "Title (Unabridged)", and some books carry a subtitle there or in Spotify only. */
const main = (title: string) => plain(title.replace(/\s*[([].*$/, "").replace(/\s*:\s.*$/, ""));

type Found = { collectionName?: string; trackName?: string; primaryGenreName?: string };

/** The genre of the result with this title, or null: a near miss is another show. A book may differ in its subtitle. */
export function matchGenre(kind: SpokenKind, show: string, results: Found[]): string | null {
  const genre = (same: (name: string) => boolean) => results.find((r) => r.primaryGenreName && same(r.collectionName ?? r.trackName ?? ""))?.primaryGenreName ?? null;
  const exact = genre((name) => plain(name) !== "" && plain(name) === plain(show));
  return exact ?? (kind === "audiobook" && main(show) ? genre((name) => main(name) === main(show)) : null);
}

/** Asks Apple's public catalogue, first the US store and then `country`'s. It sends the title and nothing else, so call it only when the owner asks. */
export async function lookUpGenre(fetchFn: typeof fetch, { kind, show, country }: Show & { country: string | null }): Promise<string | null> {
  for (const store of new Set(["US", country ?? "US"])) {
    const query = new URLSearchParams({ term: show, media: kind === "episode" ? "podcast" : "audiobook", country: store, lang: "en_us", limit: "10" });
    const res = await fetchFn(`${SEARCH}?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`Apple's catalogue answered ${res.status}`);
    const genre = matchGenre(kind, show, ((await res.json()) as { results?: Found[] }).results ?? []);
    if (genre) return genre;
  }
  return null;
}
