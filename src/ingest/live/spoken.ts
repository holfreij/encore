import { sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import type { SpotifyEpisode } from "../../spotify/types";

/** What is playing when it is not music. */
export type Spoken = { kind: "episode" | "audiobook"; name: string; show: string | null };

/**
 * Spotify's player reports an audiobook chapter as an episode of a show. The history knows better: a show or
 * chapter the export filed as one kind keeps it. Otherwise a show without an episode count is taken for a book.
 * The next export replaces live plays, so a wrong guess corrects itself.
 */
export function spokenFrom(db: Db, item: SpotifyEpisode): Spoken {
  const show = item.show?.name ?? null;
  const known = db.all<{ kind: Spoken["kind"] }>(sql`
    select kind from plays where source = 'export' and kind in ('episode', 'audiobook')
      and (episode_uri = ${item.uri} or show_name = ${show})
    order by episode_uri = ${item.uri} desc, ts desc limit 1`)[0]?.kind;
  const looksLikeBook = item.uri.startsWith("spotify:chapter:") || (item.show !== undefined && item.show.total_episodes == null);
  return { kind: known ?? (looksLikeBook ? "audiobook" : "episode"), name: item.name, show };
}
