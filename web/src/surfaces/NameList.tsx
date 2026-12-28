import { useTopNames } from "../api/queries";
import { fmtHours } from "../lib/format";
import { nameArt, nameKey, namePath, WORDS, type Listening } from "../lib/listening";
import type { Range } from "../lib/range";
import { dimWhile } from "../ui/Page";
import { Row, RowList, RowSkeleton } from "../ui/Rows";
import { ErrorState } from "../ui/States";

/** The shows, books and artists listened to most in a range, an hour of the week, or a day: what stands in for songs and artists outside music. */
export function NameList({ of, range, at, limit = 5, where }: { of: Listening; range: Range; at?: { weekday: number; hour: number }; limit?: number; where: string }) {
  const q = useTopNames(of, range, limit, at);
  if (q.isError) return <ErrorState size="inline" error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <RowSkeleton rows={limit} rank />;
  const top = q.data.items[0]?.hours || 1;
  return (
    <RowList label={`Top ${WORDS[of].many}, ${where}`} className={dimWhile(q.isPlaceholderData)}>
      {q.data.items.map((n, i) => (
        <Row key={nameKey(n)} to={namePath(n)} title={n.artist} art={{ src: n.imageUrl, kind: nameArt(n) }} rank={i + 1} value={fmtHours(n.hours)} share={n.hours / top} />
      ))}
    </RowList>
  );
}
