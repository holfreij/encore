import { useSpoken, useTimezone, type SpokenKind } from "../api/queries";
import { fmtAgo, fmtDate, fmtHours } from "../lib/format";
import { plural } from "../lib/insights";
import { useRange } from "../lib/range";
import { cx } from "../ui/cx";
import { BookOpenIcon, MicrophoneIcon } from "../ui/icons";
import { Page, PageHeader, SECTIONS, SIDE_COLUMNS, Section, dimWhile } from "../ui/Page";
import { RangePicker } from "../ui/RangePicker";
import { Row, RowList, RowSkeleton } from "../ui/Rows";
import { EmptyState, ErrorState } from "../ui/States";

const COPY = {
  podcasts: { title: "Podcasts", icon: MicrophoneIcon, art: "podcast", unnamed: "Unnamed show", groups: "Shows", part: ["episode", "episodes"], play: ["episode play", "episode plays"], latest: "Latest episodes", empty: "No podcasts in this range", hint: "Podcast episodes you play in Spotify show up here." },
  audiobooks: { title: "Audiobooks", icon: BookOpenIcon, art: "audiobook", unnamed: "Unnamed book", groups: "Books", part: ["chapter", "chapters"], play: ["chapter play", "chapter plays"], latest: "Latest chapters", empty: "No audiobooks in this range", hint: "Audiobooks you play in Spotify show up here." },
} as const;

/** The Podcasts or Audiobooks page. */
export function Spoken({ kind }: { kind: SpokenKind }) {
  return (
    <Page>
      <PageHeader title={COPY[kind].title} actions={<RangePicker />} />
      <SpokenBody kind={kind} />
    </Page>
  );
}

/** Shows or books by hours, then the latest episodes or chapters. */
function SpokenBody({ kind }: { kind: SpokenKind }) {
  const copy = COPY[kind];
  const { range } = useRange();
  const timezone = useTimezone();
  const q = useSpoken(kind, range);
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <RowSkeleton rows={8} />;
  const { shows, recent } = q.data;
  if (q.data.plays === 0)
    return <EmptyState size="section" icon={copy.icon} title={copy.empty} description={copy.hint} action={<RangePicker />} />;
  const top = shows[0]?.hours || 1;
  return (
    <div className={cx(SECTIONS, dimWhile(q.isPlaceholderData))}>
      <p className="text-secondary tabular">
        {fmtHours(q.data.hours)} over {plural(q.data.plays, copy.play[0], copy.play[1])}
      </p>
      <div className={SIDE_COLUMNS}>
        <Section title={copy.groups} description="By hours listened" labelledBy="spoken-shows">
          <RowList label={`${copy.groups} by hours`}>
            {shows.map((s, i) => (
              <Row
                key={s.show ?? copy.unnamed}
                rank={i + 1}
                title={s.show ?? copy.unnamed}
                subtitle={`${plural(s.episodes, copy.part[0], copy.part[1])}${s.lastPlayed ? ` · last played ${fmtAgo(s.lastPlayed)}` : ""}`}
                art={{ src: null, kind: copy.art }}
                value={fmtHours(s.hours)}
                share={s.hours / top}
              />
            ))}
          </RowList>
        </Section>
        <Section title={copy.latest} labelledBy="spoken-recent">
          <RowList label={copy.latest}>
            {recent.map((e) => (
              <Row
                key={`${e.ts}|${e.uri ?? e.episode}`}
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
  );
}
