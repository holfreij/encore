import { describe, expect, test } from "bun:test";
import { addressWith, artistPath, paramValue, showPath, songPath } from "../web/src/app/paths";

const routeParam = (path: string) => decodeURI(path.split("/").pop()!);

describe("entity paths", () => {
  test("a name with reserved characters survives the router's decodeURI", () => {
    const name = "AC/DC, Tyler & #1?";

    const back = paramValue(routeParam(artistPath(name)));

    expect(back).toBe(name);
  });

  test("a literal percent sign is decoded once, not twice", () => {
    const key = "100% pure|nobody";

    const back = paramValue(routeParam(songPath(key)));

    expect(back).toBe(key);
  });

  test("sorting a page keeps its name, whatever the title holds, and the range", () => {
    for (const name of ["50% off", "What? 50%", "AC/DC #1", "Ünï & é", "100%"]) {
      const { pathname, search } = new URL(`${showPath("podcasts", name)}?from=2026-01-01`, "http://encore.test");

      const next = new URL(addressWith({ pathname, search }, (params) => params.set("sort", "first")), "http://encore.test");

      expect(paramValue(routeParam(next.pathname))).toBe(name);
      expect(next.search).toBe("?from=2026-01-01&sort=first");
    }
  });
});
