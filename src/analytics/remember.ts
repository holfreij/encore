import { sql } from "drizzle-orm";
import type { Db } from "../db/client";

/** A finished song may take this long to reach a remembered all-time figure. Imports and corrections show at once. */
export const LIVE_LAG_MS = 15 * 60_000;
/** Most results kept; the one used longest ago goes first. */
const MAX_RESULTS = 500;

/**
 * What changed since the app started, counted by triggers so that no writer can forget to report it:
 * `history` for changes the owner makes and expects to see (imports, trash, aliases, tags), `live` for what the jobs add
 * (new plays, song details, art), `choices` for what suggestions also read (saved songs, playlists, picks, blocks, releases).
 */
type Changes = { history: number; live: number; choices: number };

const ANY = ["insert", "update", "delete"] as const;
const DETAILS = "old.name is new.name and old.artist is new.artist and old.album is new.album and old.song_key is new.song_key";

type Trigger = { on: string; table: string; when?: string; counts: keyof Changes };
const all = (table: string, counts: keyof Changes): Trigger[] => ANY.map((on) => ({ on, table, counts }));

const TRIGGERS: Trigger[] = [
  { on: "insert", table: "plays", when: "new.source = 'export'", counts: "history" },
  { on: "insert", table: "plays", when: "new.source != 'export'", counts: "live" },
  { on: "update", table: "plays", counts: "history" },
  // A live play takes the place of its recently-played row; every other delete is the owner's.
  { on: "delete", table: "plays", when: "old.source != 'api'", counts: "history" },
  { on: "delete", table: "plays", when: "old.source = 'api'", counts: "live" },
  ...all("play_trash", "history"),
  ...all("artist_aliases", "history"),
  ...all("track_tags", "history"),
  { on: "insert", table: "tracks", counts: "live" },
  { on: "delete", table: "tracks", counts: "live" },
  { on: "update", table: "tracks", when: `not (${DETAILS})`, counts: "history" },
  { on: "update", table: "tracks", when: DETAILS, counts: "live" },
  ...all("artists", "live"),
  ...all("track_artists", "live"),
  ...["saved_tracks", "playlist_items", "picks", "blocks", "releases", "release_tracks"].flatMap((t) => all(t, "choices")),
];

type Entry = { value: unknown; stamp: string; live: number; at: number };

export type RememberOptions = {
  now: number;
  /** How long a result may miss live changes. 0 always shows them. */
  lagMs?: number;
  /** The result also depends on saved songs, playlists, picks, blocks or releases. */
  choices?: boolean;
};

/** Results of slow reads, kept until the rows behind them change. In memory only: a restart starts empty. */
export class Results {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly db: Db) {
    db.run(sql`create temp table encore_changes (history integer not null, live integer not null, choices integer not null)`);
    db.run(sql`insert into encore_changes values (0, 0, 0)`);
    TRIGGERS.forEach((t, i) =>
      db.run(
        sql.raw(`create temp trigger encore_change_${i} after ${t.on} on main.${t.table} ${t.when ? `when ${t.when}` : ""}
          begin update encore_changes set ${t.counts} = ${t.counts} + 1; end`),
      ),
    );
  }

  /** The state of the data now. Take it before computing, so a change during the work is not missed. */
  private state(choices: boolean) {
    const c = this.db.all<Changes>(sql`select * from encore_changes`)[0]!;
    // Moves when another process, such as the import command, writes to the file.
    const other = this.db.all<{ data_version: number }>(sql`pragma data_version`)[0]!.data_version;
    return { stamp: `${other}:${c.history}${choices ? `:${c.choices}` : ""}`, live: c.live };
  }

  /** Looks up `key`; without a usable result, `keep` stores the one the caller works out. */
  look<T>(key: string, { now, lagMs = LIVE_LAG_MS, choices = false }: RememberOptions): { hit: true; value: T } | { hit: false; keep: (value: T) => void } {
    const { stamp, live } = this.state(choices);
    const entry = this.entries.get(key);
    this.entries.delete(key);
    if (entry && entry.stamp === stamp && (entry.live === live || (now >= entry.at && now - entry.at < lagMs))) {
      this.entries.set(key, entry);
      return { hit: true, value: entry.value as T };
    }
    return {
      hit: false,
      keep: (value) => {
        this.entries.set(key, { value, stamp, live, at: now });
        if (this.entries.size > MAX_RESULTS) this.entries.delete(this.entries.keys().next().value!);
      },
    };
  }
}

const perDb = new WeakMap<Db, Results>();

export function resultsOf(db: Db): Results {
  let results = perDb.get(db);
  if (!results) perDb.set(db, (results = new Results(db)));
  return results;
}

/** `compute()`, or its last result while the data behind it is unchanged. `key` must name every input that is not in the database. */
export function remember<T>(db: Db, key: string, options: RememberOptions, compute: () => T): T {
  const found = resultsOf(db).look<T>(key, options);
  if (found.hit) return found.value;
  const value = compute();
  found.keep(value);
  return value;
}
