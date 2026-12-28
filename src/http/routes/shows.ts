import { Hono } from "hono";
import { z } from "zod";
import { isPlayedShow, lookUpGenre, setGenre } from "../../genres/service";
import type { Deps, Env } from "../context";
import { ApiError, jsonBody, parse } from "../errors";

const show = { kind: z.enum(["episode", "audiobook"]), show: z.string().min(1).max(500) };
/** "-" is the address for shows without a genre. */
const edit = z.object({ ...show, genre: z.string().trim().min(1).max(60).refine((g) => g !== "-", "not a genre").nullable() }).strict();

function known<T extends Parameters<typeof isPlayedShow>[1]>({ db }: Deps, body: T): T {
  if (!isPlayedShow(db, body)) throw new ApiError(404, "not_found", "No plays of that show or book");
  return body;
}

export const showRoutes = new Hono<Env>()
  .put("/genre", async (c) => {
    const { db, now } = c.var.deps;
    const body = known(c.var.deps, parse(edit, await jsonBody(c)));
    setGenre(db, { ...body, source: "owner", now: now() });
    return c.json({ genre: body.genre });
  })
  .post("/genre/lookup", async (c) => {
    const { settings, fetchFn = fetch } = c.var.deps;
    const body = known(c.var.deps, parse(z.object(show).strict(), await jsonBody(c)));
    const genre = await lookUpGenre(fetchFn, { ...body, country: settings.get().homeCountry ?? null }).catch(() => {
      throw new ApiError(502, "catalogue_unavailable", "Apple's catalogue did not answer. Try again in a minute.");
    });
    return c.json({ genre });
  });
