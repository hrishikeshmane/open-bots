/**
 * /bots/pinned: every pinned Bot in pin order, as phone list rows. The phone home's grid shows
 * six cells; past that its last cell is "+N" and opens this page (Fable's pins decision: a route,
 * so Back works, rather than a sheet). Long-press a row for its actions, as on the home.
 */
import { useState } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { PhoneRow, useMinute } from "./RosterSection";
import { RowSheet } from "./RowSheet";
import { usePreviewScope } from "./previews";
import { useRoster } from "./useRoster";

export function PinnedPage() {
  const roster = useRoster({ previews: true });
  usePreviewScope();
  const now = useMinute();
  const { view } = roster;
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  const sheetRow = sheetFor === null ? null : (view.pinned.find((row) => row.slug === sheetFor) ?? null);
  const count = view.pinned.length;
  return (
    <>
      <PageHeader noDetailsToggle subtitle={count > 0 ? `${count} ${count === 1 ? "Bot" : "Bots"}, in pin order` : undefined} title="Pinned" />
      <PageBody className="px-0 sm:px-0" narrow>
        {count === 0 ? (
          <p className="px-5 text-[15px] text-muted-foreground" data-testid="pinned-empty">
            {roster.status === "loading" ? "Loading Bots…" : "Nothing is pinned. Long-press a Bot on the home screen to pin it."}
          </p>
        ) : (
          <div className="flex flex-col" data-testid="pinned-list">
            {view.pinned.map((row) => (
              <PhoneRow environmentId={roster.environmentId} key={row.slug} now={now} onActions={() => setSheetFor(row.slug)} row={row} />
            ))}
          </div>
        )}
        <RowSheet onClose={() => setSheetFor(null)} row={sheetRow} sections={view.sectionNames} />
      </PageBody>
    </>
  );
}
