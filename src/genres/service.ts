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

/** Catalogues differ in punctuation, capitals and accents. Vowel signs of other scripts, "+" and "#" tell titles apart. */
const plain = (title: string) => title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}\p{M}+#]/gu, "").toLowerCase();
/** Apple writes "Title (Unabridged)". */
const unbracketed = (title: string) => title.replace(/\s*[([][^)\]]*[)\]]\s*$/, "");
const withoutSubtitle = (title: string) => title.replace(/\s*:\s.*$/, "");

type Found = { collectionName?: string; trackName?: string; primaryGenreName?: string };

/** The same book: the same title, or one of the two leaves out the subtitle. Two different subtitles are two books of a series. */
function sameBook(a: string, b: string): boolean {
  const [x, y] = [unbracketed(a), unbracketed(b)];
  const [p, q] = [plain(x), plain(y)];
  return p !== "" && (p === q || p === plain(withoutSubtitle(y)) || plain(withoutSubtitle(x)) === q);
}

/** The genre of the result with this title, or null: a near miss is another show. */
export function matchGenre(kind: SpokenKind, show: string, results: Found[]): string | null {
  const genre = (same: (name: string) => boolean) => results.find((r) => r.primaryGenreName && same(r.collectionName ?? r.trackName ?? ""))?.primaryGenreName ?? null;
  if (!plain(show)) return null;
  if (kind === "episode") return genre((name) => plain(name) === plain(show));
  return genre((name) => plain(unbracketed(name)) === plain(unbracketed(show))) ?? genre((name) => sameBook(name, show));
}

async function search(fetchFn: typeof fetch, kind: SpokenKind, term: string, country: string): Promise<Found[]> {
  const query = new URLSearchParams({ term, media: kind === "episode" ? "podcast" : "audiobook", country, lang: "en_us", limit: "10" });
  const res = await fetchFn(`${SEARCH}?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  // Not every country has a store, and the US one answered before it.
  if (!res.ok && country !== "US") return [];
  if (!res.ok) throw new Error(`Apple's catalogue answered ${res.status}`);
  return ((await res.json()) as { results?: Found[] }).results ?? [];
}

/**
 * Asks Apple's public catalogue, first the US store and then `country`'s. It sends the title and the store's country, so
 * call it only when the owner asks. Apple finds nothing for a book with a long subtitle, so that is tried without it too.
 */
export async function lookUpGenre(fetchFn: typeof fetch, { kind, show, country }: Show & { country: string | null }): Promise<string | null> {
  const terms = new Set(kind === "audiobook" ? [show, withoutSubtitle(show)] : [show]);
  for (const store of new Set(["US", country ?? "US"]))
    for (const term of terms) {
      const genre = matchGenre(kind, show, await search(fetchFn, kind, term, store));
      if (genre) return genre;
    }
  return null;
}
