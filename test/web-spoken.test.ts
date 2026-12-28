import { describe, expect, test } from "bun:test";
import type { SpokenPart } from "../web/src/api/types";
import { showPath } from "../web/src/app/paths";
import { trailFor } from "../web/src/app/nav";
import { nameKey, namePath } from "../web/src/lib/listening";
import { pickParts, pickShows, type SpokenRow } from "../web/src/lib/spoken";

const show = (name: string | null, extra: Partial<SpokenRow> = {}): SpokenRow => ({ show: name, genre: null, hours: 1, plays: 1, episodes: 1, finished: 0, firstPlayed: "2026-01-01T00:00:00Z", lastPlayed: "2026-01-01T00:00:00Z", state: "active", firstEver: "2026-01-01T00:00:00Z", lastEver: "2026-01-01T00:00:00Z", ...extra });
const part = (name: string, extra: Partial<SpokenPart> = {}): SpokenPart => ({ uri: name, episode: name, minutes: 1, plays: 1, finished: false, firstPlayed: "2026-01-01T00:00:00Z", lastPlayed: "2026-01-01T00:00:00Z", ...extra });
const names = (rows: SpokenRow[]) => rows.map((r) => r.show);

describe("the list of shows", () => {
  const a = show("Alpha", { hours: 1, episodes: 9, lastEver: "2026-03-01T00:00:00Z", firstEver: "2020-01-01T00:00:00Z" });
  const b = show("Béta", { hours: 5, episodes: 2, lastEver: "2026-01-01T00:00:00Z", firstEver: "2025-01-01T00:00:00Z", state: "paused" });
  const none = show(null, { hours: 3, episodes: 1, lastEver: "2025-06-01T00:00:00Z", firstEver: "2022-01-01T00:00:00Z", state: "finished" });
  const rows = [a, b, none];

  test("sorts by each choice, and what has no name goes last", () => {
    const by = (sort: Parameters<typeof pickShows>[1]["sort"]) => names(pickShows(rows, { sort, filter: "all" }));
    expect(by("hours")).toEqual(["Béta", null, "Alpha"]);
    expect(by("recent")).toEqual(["Alpha", "Béta", null]);
    expect(by("first")).toEqual(["Béta", null, "Alpha"]);
    expect(by("parts")).toEqual(["Alpha", "Béta", null]);
    expect(by("name")).toEqual(["Alpha", "Béta", null]);
  });

  test("filters by state and by a title typed without its accent", () => {
    expect(names(pickShows(rows, { sort: "hours", filter: "finished" }))).toEqual([null]);
    expect(names(pickShows(rows, { sort: "hours", filter: "all", q: "BETA" }))).toEqual(["Béta"]);
  });

  test("leaves the given list in its order", () => {
    pickShows(rows, { sort: "name", filter: "all" });
    expect(rows).toEqual([a, b, none]);
  });
});

describe("the list of episodes or chapters", () => {
  test("names sort by their numbers, and finished ones can be shown alone", () => {
    const parts = [part("Chapter 10"), part("Chapter 2", { finished: true }), part("Chapter 1")];
    expect(pickParts(parts, { sort: "name", filter: "all" }).map((p) => p.episode)).toEqual(["Chapter 1", "Chapter 2", "Chapter 10"]);
    expect(pickParts(parts, { sort: "name", filter: "finished" }).map((p) => p.episode)).toEqual(["Chapter 2"]);
    expect(pickParts(parts, { sort: "name", filter: "unfinished" })).toHaveLength(2);
  });
});

test("a show's page sits under its section in the trail", () => {
  expect(trailFor(showPath("podcasts", "A/B show"))).toEqual([{ label: "Podcasts", path: "/podcasts" }]);
  expect(showPath("audiobooks", "What? 50%")).toBe("/audiobooks/What%3F%2050%25");
});

test("a name leads to the page of its own kind", () => {
  expect(namePath({ artist: "A" })).toBe("/music/artist/A");
  expect(namePath({ artist: "A", medium: "podcast" })).toBe("/podcasts/A");
  expect(namePath({ artist: "A", medium: "audiobook" })).toBe("/audiobooks/A");
  expect(namePath({ artist: "Unnamed show", medium: "podcast" })).toBeUndefined();
  expect(nameKey({ artist: "A", medium: "music" })).not.toBe(nameKey({ artist: "A", medium: "podcast" }));
});
