# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

encore is a self-hosted, single-user Spotify dashboard. [README.md](README.md) has setup and a directory map, [docs/api.md](docs/api.md) the HTTP contract and every metric definition, [docs/configuration.md](docs/configuration.md) the settings.

## This fork

`holfreij/encore` forks `mshll/encore` (remote `upstream`) to treat podcasts and audiobooks as full listening, not only music.

- `gh pr create` targets upstream by default: always pass `--repo holfreij/encore`.
- Keep changes small and local so upstream merges stay easy. Do not reformat or reorganise upstream code.
- The repository is public: no server addresses, personal data or listening history in code, tests, commits or screenshots.
- Use invented test data, never real Spotify API responses: Spotify's terms restrict what may be given to AI tools.

## Commands

- `bun run dev`: API, jobs and the built UI on 8888. For UI work: `PORT=8889 bun run dev` plus `cd web && bun run dev`.
- One test file, or one test: `bun test test/watcher.test.ts`, `bun test test/watcher.test.ts -t "resumed episode"`. The whole suite takes seconds; `--shard=1/3` splits it.
- Without Bun installed, run any of these in the image the Dockerfile uses: `docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -v $PWD:/app -w /app oven/bun:1.4.4 bun test`.
- `test/web-insights.test.ts` "a milestone row" expects "Sep" and fails where the ICU data writes "Sept". It is not caused by your change.
- `bun run import <dir>` imports an export folder into `DATABASE_PATH`.
- Checks before every commit: `bun test`, `bun run typecheck`, `cd web && bun run typecheck && bun run build`.
- Schema change: edit `src/db/schema.ts` (or `assistantSchema.ts`), then `bun run db:generate`. Never edit a migration that has shipped.
- Merge a branch into `main` with a squash merge (`git merge --squash`), one commit per branch.

## Architecture

One Bun process (`src/main.ts`) serves the API and the built UI and runs the jobs, over one SQLite file. `src/services.ts` wires the long-lived objects; routes reach them through `c.var.deps`. Jobs live in `src/jobs/definitions.ts` and keep their state, including the watcher's current play, in the `job_state` table, so they survive a restart.

**Everything is a row in `plays`**, from three sources that overlap. Keeping them from counting twice is the core of the ingest code:

- `export` (`src/ingest/export`): Spotify's Extended Streaming History, the authority. An import deletes `api` and `live` rows inside each audio file's time range and inserts its own. Live plays older than the newest export row are ignored. If the parser rejects rows, that range loses its live plays without a replacement, so check `invalidRows`.
- `live` (`src/ingest/live`): the watcher polls `/me/player` and `observe.ts`, a pure state machine, turns snapshots into finished plays with real listening time. `reconcile.ts` stores them.
- `api`: the recently-played poll, a backstop for music the watcher missed. It has no `ms_played` and never contains podcasts or audiobooks. A `live` row replaces a matching `api` row (window in `src/plays/match.ts`).

`dedupeKey` makes every insert idempotent: an existing row is left as it is, so fixing how a row is parsed does not repair rows already stored. Deleted plays leave a tombstone that blocks them from every source. `day`, `hour` and `weekday` are stored in the owner's time zone at insert.

**Kinds.** `plays.kind` is `track`, `episode`, `audiobook` or the legacy `video`. Only tracks have a `track_uri` and a row in `tracks`; episodes and chapters carry `episode_uri`, `episode_name` and `show_name` (the book's title for an audiobook) on the play itself. Music statistics join `tracks` through `MUSIC` and `musicWhere` in `src/analytics/common.ts`, so they leave spoken audio out. Spoken audio is in `src/analytics/podcasts.ts`. Figures on the Patterns pages take `of` (music, podcasts, audiobooks or all) and read their plays through `source(of)` in `src/analytics/listening.ts`.

**Audiobooks look like podcasts.** Both the export and the player write a book as `spotify:show:` with `spotify:episode:` chapters. The export tells them apart by its `audiobook_*` fields; live, `src/ingest/live/spoken.ts` decides from the history, then from a missing episode count. That last rule rests on one captured response from 2024.

**Resumed listening.** The watcher credits a song first seen partway with its full position. For an episode or chapter it credits at most the time since the previous poll.

**Results are remembered.** An all-time figure reads every play (seconds on a Celeron). `src/analytics/remember.ts` keeps results until temp triggers in SQLite report a change, and lets live plays lag 15 minutes. A new `/api/stats` or `/api/entities` route is covered by its middleware: if it reads a table without a trigger there, add one; if it depends on a setting, add that to the key; if it is quick and about now, list it in `LIVE` (`src/http/routes/stats.ts`). `openDb` and the import run `pragma optimize`: without table statistics SQLite reads all plays to find one artist's.

## Product rules

- A skip is not a dislike. Use skips as context, never as a negative signal on their own.
- A skip is next pressed before the song's outro. Leaving in the outro is played through; going back, choosing another song or the app closing is no skip. The outcome is defined once, in `src/analytics/common.ts` (`playOutcome` and its SQL twin `OUTCOME`); never write a skip, listen or played-through test inline.
- Suggestions (picks, sets, DJ, songs to play, Right now) rank by what the owner comes back to: days listened, picked by hand, saved, kept in a playlist. The score is defined once, in `src/analytics/affinity.ts`. Skip rates never rank a suggestion or reach its prompt, and no reason mentions skips.
- A suggested song has to sound like one the owner loves. A shared credit, sample or side project is not enough.
- Cleanup never removes saved songs or playlist items by itself. It lists proposals; only an explicit approval through the HTTP route applies them, and every batch can be undone.
- Never start playback without a user action.
- Spotify is the only source of listening. No imports or scrobbles from Last.fm, ListenBrainz or other services.
- A show or book title goes to another service only when the owner presses Look up for it (`src/genres/service.ts`). No job looks up genres.
- Never store or log `ip_addr` from the export.
- AI is optional. Every surface works without an AI provider; AI entry points hide or point once to Settings, never a warning on every page.
- Every AI call goes through `src/llm` (Vercel AI SDK; Anthropic, OpenAI, Google, OpenAI-compatible) so the ledger records it and the monthly cap applies.
- Never log tokens, keys or cookies.
- Never reset, recreate or rename the data volume, and never deploy with fresh volumes. The database holds track and artist details that cost days of Spotify quota to fetch again. Schema changes go through additive migrations.

## Spotify

- Every Web API call goes through `src/spotify/client.ts`: one paced queue, request calls before job calls, and a gate per endpoint.
- Personal apps: search returns at most 10 items, and some endpoints have an unpublished daily quota counted per Spotify account. Batch endpoints were closed in February 2026 and reopened in December 2026, but each item still costs quota, and this code does not use them. `GET /tracks/{id}` and `GET /artists/{id}` run out first. Do not call single-item lookups in loops; prefer data that list endpoints already return.
- Album art comes from the public oEmbed endpoint, which is outside the Web API quota.

## Code

- Backend: Bun, Hono, bun:sqlite with Drizzle. Analytics are pure functions in `src/analytics`. Routes stay thin.
- Long AI runs (picks, sets, ask) are owned by the server (`src/http/runs.ts`). The client follows them with `web/src/lib/useRun.ts`; leaving a page stops listening, not the run. Only Cancel stops it.
- UI: `web/` (Vite, React 19, Tailwind, UI SDK, Phosphor icons, TanStack Query). Design rules, tokens and the information architecture live in [DESIGN.md](DESIGN.md). Types for API responses live in `web/src/api/types.ts`; keep them in step with `docs/api.md`.
- The Content Security Policy allows no inline scripts and no third-party script origins.
- Update `docs/api.md` in the same commit as any API change.
