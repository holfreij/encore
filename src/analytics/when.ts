import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { hours, MS, type Range } from "./common";
import { type Listening, source } from "./listening";
import { longestSession, SESSION_GAP_MINUTES, sessionPlays, sessionSpans } from "./records";

export type CalendarDay = { day: string; hours: number; plays: number };

/** Hours and plays on each local day of one calendar year with listening of the kind; `year` defaults to the latest such year. */
export function calendar(db: Db, { year, of = "music" }: { year?: number; of?: Listening }): { years: number[]; year: number | null; days: CalendarDay[] } {
  const s = source(of);
  const years = db.all<{ year: string }>(sql`select distinct substr(p.day, 1, 4) as year from ${s.from} where ${s.where({})} order by year`).map((r) => Number(r.year));
  const picked = year ?? years.at(-1) ?? null;
  if (picked === null) return { years, year: null, days: [] };
  const days = db.all<{ day: string; ms: number; plays: number }>(sql`
    select p.day, sum(${MS}) as ms, count(*) as plays from ${s.from}
    where ${s.where({ from: `${picked}-01-01`, to: `${picked}-12-31` })}
    group by p.day order by p.day`);
  return { years, year: picked, days: days.map((d) => ({ day: d.day, hours: hours(d.ms), plays: d.plays })) };
}

/** Each listening session in the range (the rule Records uses): how long one runs, how many a day with one, when one starts, the longest. */
export function listeningSessions(db: Db, { range, of }: { range: Range; of?: Listening }) {
  const spans = sessionSpans(sessionPlays(db, range, of));
  const startHours = Array.from({ length: 24 }, () => 0);
  for (const s of spans) startHours[s.hour]!++;
  const days = new Set(spans.map((s) => s.day)).size;
  const minutes = spans.reduce((sum, s) => sum + (s.end - s.start) / 60_000, 0);
  const peak = Math.max(...startHours);
  return {
    gapMinutes: SESSION_GAP_MINUTES,
    count: spans.length,
    days,
    perDay: days ? Math.round((spans.length / days) * 100) / 100 : null,
    averageMinutes: spans.length ? Math.round(minutes / spans.length) : null,
    usualStart: peak > 0 ? startHours.indexOf(peak) : null,
    startHours,
    longest: longestSession(spans),
  };
}
