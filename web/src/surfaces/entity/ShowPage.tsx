import { useState } from "react";
import { useShowPage, useTimezone, type SpokenKind } from "../../api/queries";
import type { ShowPage as ShowData } from "../../api/types";
import { FactRow } from "../../charts/Inline";
import { fmtAgo, fmtDate, fmtHours, fmtInt, fmtPct } from "../../lib/format";
import { plural } from "../../lib/insights";
import { useRange } from "../../lib/range";
import { pickParts, type PartFilter, type PartSort } from "../../lib/spoken";
import { useListControls } from "../../lib/useListControls";
import { Button } from "../../ui/Button";
import { EntityHeader } from "../../ui/EntityHeader";
import { Page, SIDE_COLUMNS, Section, dimWhile, useDocumentTitle } from "../../ui/Page";
import { RangePicker } from "../../ui/RangePicker";
import { Row, RowList } from "../../ui/Rows";
import { SearchField } from "../../ui/SearchField";
import { Select } from "../../ui/Select";
import { EmptyState } from "../../ui/States";
import { SPOKEN_COPY } from "../Podcasts";
import { GenreButton } from "./GenreButton";
import { EntityLoading, EntityMissing, Listening, usePeriod } from "./parts";

const RECENT = { value: "recent", label: "Last played" } as const;
const FIRST = { value: "first", label: "In the order played" } as const;
const REST = [
  { value: "longest", label: "Most time" },
  { value: "name", label: "Name" },
] as const;
/** A book reads from its start; a podcast from its latest episode. */
const SORTS: Record<SpokenKind, { value: PartSort; label: string }[]> = { podcasts: [RECENT, FIRST, ...REST], audiobooks: [FIRST, RECENT, ...REST] };

const filters = (parts: string): { value: PartFilter; label: string }[] => [
  { value: "all", label: `All ${parts}` },
  { value: "finished", label: "Finished" },
  { value: "unfinished", label: "Not finished" },
];
const FILTERS: Record<SpokenKind, { value: PartFilter; label: string }[]> = { podcasts: filters("episodes"), audiobooks: filters("chapters") };

const FIRST_ROWS = 50;

/** Where the owner stands, as words after the dates. Podcasts have no end, so only a book can look finished. */
const STATE_LINE: Partial<Record<ShowData["state"], string>> = { finished: "Looks finished" };

function Parts({ kind, parts }: { kind: SpokenKind; parts: ShowData["episodes"] }) {
  const copy = SPOKEN_COPY[kind];
  const timezone = useTimezone();
  const { sort, filter, q: text, set } = useListControls(SORTS[kind], FILTERS[kind]);
  const [all, setAll] = useState(false);
  const found = pickParts(parts, { sort, filter, q: text });
  const shown = all ? found : found.slice(0, FIRST_ROWS);
  const title = kind === "podcasts" ? "Episodes" : "Chapters";
  return (
    <Section title={title}>
      <div className="flex flex-wrap items-center gap-2">
        <SearchField label={`Search ${copy.part[1]}`} placeholder="Title…" value={text} onChange={(q) => set({ q })} className="min-w-40 flex-1 phone:basis-full" />
        <Select label="Show" value={filter} options={FILTERS[kind]} onChange={(filter) => set({ filter })} className="shrink-0" />
        <Select label="Sort by" value={sort} options={SORTS[kind]} onChange={(sort) => set({ sort })} className="shrink-0" />
      </div>
      <p className="text-secondary tabular" aria-live="polite">
        {plural(found.length, copy.part[0], copy.part[1])}
      </p>
      {found.length === 0 ? (
        <EmptyState size="inline" title={text ? `No ${copy.part[1]} match “${text}”` : `No ${copy.part[1]} like that in this range`} />
      ) : (
        <RowList label={title}>
          {shown.map((e) => (
            <Row
              key={e.uri ?? e.episode}
              title={e.episode ?? `Unnamed ${copy.part[0]}`}
              subtitle={[fmtDate(sort === "first" ? e.firstPlayed : e.lastPlayed, timezone), e.finished ? "finished" : "not finished", e.plays > 1 && plural(e.plays, "play", "plays")].filter(Boolean).join(" · ")}
              art={{ src: null, kind: copy.art }}
              value={fmtHours(e.minutes / 60)}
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

function AllTime({ kind, data }: { kind: SpokenKind; data: ShowData }) {
  const copy = SPOKEN_COPY[kind];
  const { allTime } = data;
  return (
    <Section title="All time">
      <div className="flex flex-col gap-2">
        {allTime.rank !== null && <FactRow label={`Rank among your ${copy.group[1]}`} figure={`#${fmtInt(allTime.rank)}`} />}
        <FactRow label="Time listened" figure={fmtHours(allTime.hours)} />
        {allTime.share !== null && <FactRow label={`Share of ${kind === "podcasts" ? "podcast" : "audiobook"} time`} figure={allTime.share < 0.01 ? "Under 1%" : fmtPct(allTime.share)} />}
        <FactRow label="Days with a play" figure={fmtInt(allTime.days)} />
        <FactRow label={kind === "podcasts" ? "Episodes finished" : "Chapters finished"} figure={`${fmtInt(allTime.finished)} of ${fmtInt(allTime.episodes)}`}>
          <span className="text-secondary">Of those you started</span>
        </FactRow>
      </div>
    </Section>
  );
}

/** One podcast or audiobook. */
export function ShowPage({ kind, name }: { kind: SpokenKind; name: string }) {
  const copy = SPOKEN_COPY[kind];
  const { range } = useRange();
  const { period } = usePeriod(range);
  const timezone = useTimezone();
  const q = useShowPage(kind, name, range, period);
  useDocumentTitle(name);
  if (q.isError)
    return (
      <Page crumb={name}>
        <EntityMissing error={q.error} onRetry={() => q.refetch()} title={name} what={copy.what} home={{ to: `/${kind}`, label: `Open ${copy.title}` }} />
      </Page>
    );
  if (!q.data)
    return (
      <Page crumb={name}>
        <EntityLoading />
      </Page>
    );
  const d = q.data;
  return (
    <Page crumb={name} className={dimWhile(q.isPlaceholderData)}>
      <EntityHeader
        title={d.show}
        art={null}
        kind={copy.art}
        credits={STATE_LINE[d.state]}
        detail={d.allTime.days === 1 ? `Played on one day, ${fmtDate(d.allTime.firstPlayed, timezone)}` : `First played ${fmtDate(d.allTime.firstPlayed, timezone)}, last played ${fmtAgo(d.allTime.lastPlayed)}`}
        actions={<GenreButton key={d.show} kind={kind} show={d.show} genre={d.genre} />}
        aside={<RangePicker />}
      />
      <Listening totals={d.totals} timeline={d.timeline} />
      <div className={SIDE_COLUMNS}>
        <Parts kind={kind} parts={d.episodes} />
        <AllTime kind={kind} data={d} />
      </div>
    </Page>
  );
}
