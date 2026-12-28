import { describe, expect, test } from "bun:test";
import { podcasts, spokenShow } from "../src/analytics/podcasts";
import { createSession } from "../src/auth/sessions";
import { lookUpGenre, matchGenre, setGenre } from "../src/genres/service";
import type { SpokenRow } from "../web/src/lib/spoken";
import { genresOf, NO_GENRE, pickShows } from "../web/src/lib/spoken";
import { jsonResponse, play, routeFetch, seed, testApp, testDb } from "./helpers";

const HOUR = 3_600_000;
const spoken = (kind: "episode" | "audiobook", show: string) =>
  play("2026-01-05T10:00:00Z", "", HOUR, { kind, trackUri: null, episodeUri: `spotify:episode:${kind}${show}`, episodeName: "Part", showName: show });

describe("genres of shows and books", () => {
  test("a genre belongs to one kind: a podcast and a book of the same name keep their own", () => {
    const db = testDb();
    seed(db, [], [spoken("episode", "Same"), spoken("audiobook", "Same"), spoken("episode", "Bare")]);
    setGenre(db, { kind: "episode", show: "Same", genre: "History", source: "owner", now: 1 });
    setGenre(db, { kind: "episode", show: "Same", genre: "News", source: "owner", now: 2 });
    const page = (kind: "episode" | "audiobook") => spokenShow(db, kind, { show: "Same", range: {}, period: "month", today: "2026-01-06" })!.genre;
    expect([page("episode"), page("audiobook")]).toEqual(["News", null]);
    expect(podcasts(db, { range: {}, limit: 10 }).shows.map((s) => [s.show, s.genre])).toEqual([["Bare", null], ["Same", "News"]]);
    setGenre(db, { kind: "episode", show: "Same", genre: null, source: "owner", now: 3 });
    expect(page("episode")).toBeNull();
  });

  test("only the same title counts, whatever its punctuation; a book may differ in its subtitle", () => {
    const result = (collectionName: string, primaryGenreName = "Fiction") => ({ collectionName, primaryGenreName });
    expect(matchGenre("episode", "The Café: Talks", [result("The Café Talks Again", "News"), result("the cafe - talks", "History")])).toBe("History");
    expect(matchGenre("episode", "The Café", [result("The Café: Talks")])).toBeNull();
    expect(matchGenre("audiobook", "A Long Road", [result("A Long Road: A Novel (Unabridged)")])).toBe("Fiction");
    expect(matchGenre("audiobook", "A Long Road", [result("A Longer Road (Unabridged)")])).toBeNull();
    expect(matchGenre("audiobook", "A Long Road: A Novel", [result("A Long Road (Unabridged)")])).toBe("Fiction");
    const series = [result("Star Saga: Cooking", "Food"), result("Star Saga: The First War (Unabridged)", "Science Fiction")];
    expect(matchGenre("audiobook", "Star Saga: The First War", series)).toBe("Science Fiction");
    expect(matchGenre("audiobook", "Star Saga: The First War", series.slice(0, 1))).toBeNull();
    for (const [a, b] of [["कल", "काल"], ["はは", "ばば"], ["C++ Talk", "C Talk"]] as const) expect(matchGenre("episode", a, [result(b)])).toBeNull();
    expect(matchGenre("episode", "???", [result("!!!")])).toBeNull();
  });

  test("the lookup sends the title only, tries the home country second and saves nothing", async () => {
    const urls: URL[] = [];
    const fetchFn = routeFetch(({ url }) => {
      urls.push(new URL(url));
      return jsonResponse({ results: url.includes("country=NL") ? [{ collectionName: "Show", primaryGenreName: "Science" }] : [] });
    }).fn;
    expect(await lookUpGenre(fetchFn, { kind: "episode", show: "Show", country: "NL" })).toBe("Science");
    expect(urls.map((u) => Object.fromEntries(u.searchParams))).toEqual(["US", "NL"].map((country) => ({ term: "Show", media: "podcast", country, lang: "en_us", limit: "10" })));
    const noStore = routeFetch(({ url }) => (url.includes("country=US") ? jsonResponse({ results: [] }) : jsonResponse({}, 400))).fn;
    expect(await lookUpGenre(noStore, { kind: "episode", show: "Show", country: "XX" })).toBeNull();
    const short = routeFetch(({ url }) => jsonResponse({ results: new URL(url).searchParams.get("term") === "Road" ? [{ collectionName: "Road (Unabridged)", primaryGenreName: "Fiction" }] : [] })).fn;
    expect(await lookUpGenre(short, { kind: "audiobook", show: "Road: The Bestselling Classic", country: null })).toBe("Fiction");
    urls.length = 0;
    expect(await lookUpGenre(fetchFn, { kind: "episode", show: "Show", country: null })).toBeNull();
    expect(urls).toHaveLength(1);
  });

  test("the routes need a session and a show the history knows, and a failing catalogue is said plainly", async () => {
    let status = 200;
    const { db, app } = testApp({}, routeFetch(() => jsonResponse({ results: [{ collectionName: "Show", primaryGenreName: "Science" }] }, status)).fn);
    seed(db, [], [spoken("episode", "Show")]);
    const cookie = `encore_session=${createSession(db)}`;
    const send = (method: string, path: string, body: unknown, headers: Record<string, string> = { cookie }) =>
      app.request(`/api/shows${path}`, { method, body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
    const show = { kind: "episode", show: "Show" };
    expect((await send("PUT", "/genre", { ...show, genre: "News" }, {})).status).toBe(401);
    expect((await send("PUT", "/genre", { ...show, show: "Other", genre: "News" })).status).toBe(404);
    expect((await send("PUT", "/genre", { ...show, genre: "  " })).status).toBe(400);
    expect((await send("PUT", "/genre", { ...show, genre: "-" })).status).toBe(400);
    expect(await (await send("PUT", "/genre", { ...show, genre: " News " })).json()).toEqual({ genre: "News" });
    expect(await (await send("POST", "/genre/lookup", show)).json()).toEqual({ genre: "Science" });
    expect(podcasts(db, { range: {}, limit: 1 }).shows[0]!.genre).toBe("News");
    expect((await send("POST", "/genre/lookup", { kind: "audiobook", show: "Show" })).status).toBe(404);
    status = 503;
    expect((await send("POST", "/genre/lookup", show)).status).toBe(502);
  });
});

test("the list filters by genre, and shows without one come last", () => {
  const row = (show: string, genre: string | null, hours: number) => ({ show, genre, hours, state: "active" }) as SpokenRow;
  const rows = [row("a", "News", 1), row("b", null, 9), row("c", "History", 3), row("d", "News", 4)];
  expect(genresOf(rows)).toEqual([{ genre: "News", hours: 5, shows: 2 }, { genre: "History", hours: 3, shows: 1 }, { genre: NO_GENRE, hours: 9, shows: 1 }]);
  const pick = (genre: string) => pickShows(rows, { sort: "hours", filter: "all", genre }).map((s) => s.show);
  expect([pick("News"), pick(NO_GENRE), pick("")]).toEqual([["d", "a"], ["b"], ["b", "d", "c", "a"]]);
});
