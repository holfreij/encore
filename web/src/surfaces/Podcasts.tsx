import { useEffect, useRef, useState } from "react";
import { useSpoken, useTimezone, type SpokenKind } from "../api/queries";
import { showPath } from "../app/paths";
import { fmtAgo, fmtDate, fmtHours, fmtInt } from "../lib/format";
import { plural } from "../lib/insights";
import { useRange } from "../lib/range";
import { genreLabel, genresOf, NO_GENRE, pickShows, type ShowFilter, type ShowSort, type SpokenRow } from "../lib/spoken";
import { useListControls } from "../lib/useListControls";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { BookOpenIcon, MicrophoneIcon } from "../ui/icons";
import { Page, PageHeader, SECTIONS, SIDE_COLUMNS, Section, dimWhile } from "../ui/Page";
import { RangePicker } from "../ui/RangePicker";
import { Row, RowList, RowSkeleton } from "../ui/Rows";
import { SearchField } from "../ui/SearchField";
import { Select } from "../ui/Select";
import { EmptyState, ErrorState } from "../ui/States";

export const SPOKEN_COPY = {
  podcasts: { title: "Podcasts", icon: MicrophoneIcon, art: "podcast", what: "show", unnamed: "Unnamed show", groups: "Shows", group: ["show", "shows"], part: ["episode", "episodes"], play: ["episode play", "episode plays"], latest: "Latest episodes", empty: "No podcasts in this range", hint: "Podcast episodes you play in Spotify show up here." },
  audiobooks: { title: "Audiobooks", icon: BookOpenIcon, art: "audiobook", what: "book", unnamed: "Unnamed book", groups: "Books", group: ["book", "books"], part: ["chapter", "chapters"], play: ["chapter play", "chapter plays"], latest: "Latest chapters", empty: "No audiobooks in this range", hint: "Audiobooks you play in Spotify show up here." },
} as const;

const SORTS: Record<SpokenKind, { value: ShowSort; label: string }[]> = {
  podcasts: sorts("Most episodes"),
  audiobooks: sorts("Most chapters"),
};

function sorts(parts: string): { value: ShowSort; label: string }[] {
  return [
    { value: "hours", label: "Most hours" },
    { value: "recent", label: "Last played" },
    { value: "first", label: "Newest to you" },
    { value: "parts", label: parts },
    { value: "name", label: "Name" },
  ];
}

const FILTERS: Record<SpokenKind, { value: ShowFilter; label: string }[]> = {
  podcasts: [
    { value: "all", label: "All shows" },
    { value: "active", label: "Played lately" },
    { value: "paused", label: "Not played lately" },
  ],
  audiobooks: [
    { value: "all", label: "All books" },
    { value: "active", label: "In progress" },
    { value: "finished", label: "Looks finished" },
    { value: "paused", label: "Not played lately" },
  ],
};

/** What a filter means, said under the controls while it is on. */
const FILTER_LINE: Record<Exclude<ShowFilter, "all">, string> = {
  active: "Played in the last 30 days",
  paused: "Not played for 30 days or more",
  finished: "A guess: the latest chapter played to its end, and nothing followed for a week",
};

const FIRST_ROWS = 50;

/** The Podcasts or Audiobooks page. */
export function Spoken({ kind }: { kind: SpokenKind }) {
  return (
    <Page>
      <PageHeader title={SPOKEN_COPY[kind].title} actions={<RangePicker />} />
      <SpokenBody kind={kind} />
    </Page>
  );
}

/** Shows or books with their sort and filter, then the latest episodes or chapters. */
function SpokenBody({ kind }: { kind: SpokenKind }) {
  const copy = SPOKEN_COPY[kind];
  const { range } = useRange();
  const timezone = useTimezone();
  const q = useSpoken(kind, range);
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <RowSkeleton rows={8} />;
  if (q.data.plays === 0)
    return <EmptyState size="section" icon={copy.icon} title={copy.empty} description={copy.hint} action={<RangePicker />} />;
  return (
    <div className={cx(SECTIONS, dimWhile(q.isPlaceholderData))}>
      <p className="text-secondary tabular">
        {fmtHours(q.data.hours)} over {plural(q.data.plays, copy.play[0], copy.play[1])}
      </p>
      <div className={SIDE_COLUMNS}>
        <Shows kind={kind} shows={q.data.shows} />
        <div className={cx(SECTIONS, "min-w-0")}>
          <Genres kind={kind} shows={q.data.shows} />
          <Section title={copy.latest} labelledBy="spoken-recent">
            <RowList label={copy.latest}>
              {q.data.recent.map((e) => (
                <Row
                  key={`${e.ts}|${e.uri ?? e.episode}`}
                  to={e.show === null ? undefined : showPath(kind, e.show)}
                  title={e.episode ?? copy.unnamed}
                  subtitle={`${e.show ?? copy.unnamed} · ${fmtDate(e.ts, timezone)}`}
                  art={{ src: null, kind: copy.art }}
                  value={fmtHours(e.minutes / 60)}
                />
              ))}
            </RowList>
          </Section>
        </div>
      </div>
    </div>
  );
}

/** Hours by genre. A row shows only that genre in the list. */
function Genres({ kind, shows }: { kind: SpokenKind; shows: SpokenRow[] }) {
  const copy = SPOKEN_COPY[kind];
  const { sort } = useListControls(SORTS[kind], FILTERS[kind]);
  const genres = genresOf(shows);
  if (genres.every((g) => g.genre === NO_GENRE)) return null;
  const top = Math.max(...genres.map((g) => g.hours)) || 1;
  return (
    <Section title="Genres" labelledBy="spoken-genres">
      <RowList label="Genres">
        {genres.map((g) => (
          <Row
            key={g.genre}
            to={`/${kind}?genre=${encodeURIComponent(g.genre)}${sort === "hours" ? "" : `&sort=${sort}`}`}
            title={genreLabel(g.genre)}
            subtitle={plural(g.shows, copy.group[0], copy.group[1])}
            art={{ src: null, kind: copy.art }}
            value={fmtHours(g.hours)}
            share={g.hours / top}
            narrowMeter
          />
        ))}
      </RowList>
    </Section>
  );
}

function Shows({ kind, shows }: { kind: SpokenKind; shows: SpokenRow[] }) {
  const copy = SPOKEN_COPY[kind];
  const timezone = useTimezone();
  const { sort, filter, q: text, genre, set } = useListControls(SORTS[kind], FILTERS[kind]);
  const [all, setAll] = useState(false);
  const shownGenre = useRef(genre);
  /** On a phone the genres stand under the list they filter. */
  useEffect(() => {
    if (shownGenre.current !== genre) document.getElementById("spoken-shows")?.scrollIntoView({ block: "nearest" });
    shownGenre.current = genre;
  }, [genre]);
  const found = pickShows(shows, { sort, filter, q: text, genre });
  const genres = genresOf(shows).map((g) => g.genre);
  /** A genre from the address stays a choice when the range has none of it. */
  const genreOptions = [{ value: "", label: "All genres" }, ...(genre && !genres.includes(genre) ? [genre, ...genres] : genres).map((g) => ({ value: g, label: genreLabel(g) }))];
  const hasGenres = genre !== "" || genres.some((g) => g !== NO_GENRE);
  const shown = all ? found : found.slice(0, FIRST_ROWS);
  const measure = (s: SpokenRow) => (sort === "parts" ? s.episodes : s.hours);
  const top = Math.max(...found.map(measure), 0) || 1;
  /** A place in a searched or filtered list is no rank. */
  const ranked = (sort === "hours" || sort === "parts") && filter === "all" && !text && !genre;
  /** Dates are all time, like the filters, whatever the range. The date leads when the list is in its order: a narrow row cuts off what comes second. */
  const subtitle = (s: SpokenRow) => {
    const parts = plural(s.episodes, copy.part[0], copy.part[1]);
    if (sort === "first") return `First played ${fmtDate(s.firstEver, timezone)} · ${parts}`;
    if (sort === "recent") return `Last played ${fmtAgo(s.lastEver)} · ${parts}`;
    return `${parts} · last played ${fmtAgo(s.lastEver)}`;
  };
  return (
    <Section title={copy.groups} labelledBy="spoken-shows">
      <div className="flex flex-wrap items-center gap-2">
        <SearchField label={`Search ${copy.group[1]}`} placeholder="Title…" value={text} onChange={(q) => set({ q })} className="min-w-40 flex-1 phone:basis-full" />
        <Select label="Show" value={filter} options={FILTERS[kind]} onChange={(filter) => set({ filter })} className="shrink-0" />
        {hasGenres && <Select label="Genre" value={genre} options={genreOptions} onChange={(genre) => set({ genre })} className="max-w-48 shrink-0" />}
        <Select label="Sort by" value={sort} options={SORTS[kind]} onChange={(sort) => set({ sort })} className="shrink-0" />
      </div>
      <p className="text-secondary tabular" aria-live="polite">
        {plural(found.length, copy.group[0], copy.group[1])}
        {filter !== "all" && `. ${FILTER_LINE[filter]}.`}
      </p>
      {found.length === 0 ? (
        <EmptyState size="inline" title={text ? `No ${copy.group[1]} match “${text}”` : `No ${copy.group[1]} like that in this range`} action={<Button size="sm" onClick={() => set({ filter: "all", q: "", genre: "" })}>Show all</Button>} />
      ) : (
        <RowList label={copy.groups}>
          {shown.map((s, i) => (
            <Row
              key={s.show ?? copy.unnamed}
              to={s.show === null ? undefined : showPath(kind, s.show)}
              rank={ranked ? i + 1 : undefined}
              title={s.show ?? copy.unnamed}
              subtitle={subtitle(s)}
              art={{ src: null, kind: copy.art }}
              value={sort === "parts" ? fmtInt(s.episodes) : fmtHours(s.hours)}
              share={measure(s) / top}
            />
          ))}
        </RowList>
      )}
      {found.length > FIRST_ROWS && (
        <Button variant="ghost" size="sm" className="-ml-2.5 self-start" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${fmtInt(found.length)}`}
        </Button>
      )}
    </Section>
  );
}
