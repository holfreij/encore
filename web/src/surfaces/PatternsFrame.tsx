import type { ReactNode } from "react";
import { useLifetime } from "../api/queries";
import { PATTERN_TABS } from "../app/nav";
import { LISTENING, useListening } from "../lib/listening";
import type { IconGlyph } from "../ui/Icon";
import { Page, PageHeader } from "../ui/Page";
import { RangePicker } from "../ui/RangePicker";
import { Segmented } from "../ui/Segmented";
import { FirstUseState } from "../ui/States";
import { TabNav } from "../ui/TabNav";

/**
 * Header, tabs and range for a Patterns tab, and the switch for what it counts. A tab that only music can fill says so
 * with `musicOnly` instead; before any play is imported, the first-use state stands in for the body.
 */
export function PatternsFrame({ icon, firstUse, musicOnly, children }: { icon: IconGlyph; firstUse: string; musicOnly?: string; children: ReactNode }): ReactNode {
  const lifetime = useLifetime();
  const [of, setOf] = useListening();
  const isNew = lifetime.data?.plays === 0;
  return (
    <Page>
      <PageHeader title="Patterns" actions={!isNew && <RangePicker />}>
        <TabNav items={PATTERN_TABS} label="Patterns" />
      </PageHeader>
      {isNew ? (
        <FirstUseState icon={icon} description={firstUse} />
      ) : (
        <>
          {!musicOnly && <Segmented label="What to count" value={of} options={LISTENING} onChange={setOf} className="self-start" />}
          {musicOnly && of !== "music" && <p className="text-secondary">{musicOnly}</p>}
          {children}
        </>
      )}
    </Page>
  );
}
