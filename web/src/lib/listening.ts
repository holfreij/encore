import { useCallback } from "react";
import type { Medium } from "../api/types";
import { artistPath, showPath } from "../app/paths";
import { useAddressParams } from "./useAddressParams";

/** What the Patterns pages count, kept in the address as `of`. Music is the default and stays out of it. */
export type Listening = "music" | "podcasts" | "audiobooks" | "all";

export const LISTENING: { value: Listening; label: string }[] = [
  { value: "music", label: "Music" },
  { value: "podcasts", label: "Podcasts" },
  { value: "audiobooks", label: "Audiobooks" },
  { value: "all", label: "All" },
];

export const listeningIn = (params: URLSearchParams): Listening => LISTENING.find((o) => o.value === params.get("of"))?.value ?? "music";

export function useListening(): [Listening, (of: Listening) => void] {
  const [params, change] = useAddressParams();
  const set = useCallback((of: Listening) => change((out) => (of === "music" ? out.delete("of") : out.set("of", of))), [change]);
  return [listeningIn(params), set];
}

/** The words for each choice: `what` was listened to, by whom (`one`, `many`), and what they are made of (`item`, `items`). */
export const WORDS = {
  music: { what: "music", one: "artist", many: "artists", short: "artists", Many: "Artists", item: "song", items: "songs", all: "All music" },
  podcasts: { what: "podcasts", one: "show", many: "shows", short: "shows", Many: "Shows", item: "episode", items: "episodes", all: "All podcasts" },
  audiobooks: { what: "audiobooks", one: "book", many: "books", short: "books", Many: "Books", item: "chapter", items: "chapters", all: "All audiobooks" },
  all: { what: "listening", one: "title", many: "artists, shows and books", short: "titles", Many: "Artists, shows and books", item: "song or episode", items: "songs and episodes", all: "All listening" },
} as const satisfies Record<Listening, Record<string, string>>;

type Name = { artist: string; medium?: Medium };

/** What the server calls the plays of a show or book that came without a name. They have no page. */
const UNNAMED = { podcast: "Unnamed show", audiobook: "Unnamed book" } as const;

/** Where a name leads: an artist, a show or a book. Nowhere when it has no name. */
export function namePath({ artist, medium = "music" }: Name): string | undefined {
  if (medium === "music") return artistPath(artist);
  return artist === UNNAMED[medium] ? undefined : showPath(medium === "podcast" ? "podcasts" : "audiobooks", artist);
}

/** The title of an empty page. */
export const nothingIn = (of: Listening): string => (of === "music" || of === "all" ? "No plays in this range" : `No ${WORDS[of].what} in this range`);
export const nameArt = ({ medium = "music" }: Name): "artist" | "podcast" | "audiobook" => (medium === "music" ? "artist" : medium);
/** Tells an artist from a show of the same name. */
export const nameKey = ({ artist, medium = "music" }: Name): string => `${medium}|${artist}`;
/** The words for one name's own kind. */
export const wordsOf = ({ medium = "music" }: Name) => WORDS[medium === "music" ? "music" : medium === "podcast" ? "podcasts" : "audiobooks"];
