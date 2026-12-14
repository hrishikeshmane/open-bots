/**
 * Settings › Notifications › Quiet hours: the morning brief and check-ins (settings-plus §1.6, the
 * `proactive` unit's loop, docs/design/proactive.md), in the same group as the quiet hours they
 * hang on. Each is a switch with one sentence naming the primary Bot; check-ins add how often, and
 * the runs a day they can cost against the cap, once on. With no primary Bot both are dimmed and
 * the sentence that says how to get them shows once, on the first dimmed row (proactive's call: no
 * picker here). Data and words are proactive's: `~/lib/proactive`,
 * bot-kit `PROACTIVE_COPY`. A phone may turn them off, never on (the launcher checks too).
 */
import { DEFAULT_RUNS_PER_DAY } from "@open-bots/bot-kit/limits";
import { PROACTIVE_COPY } from "@open-bots/bot-kit/proactive";
import { BellRingIcon, SunriseIcon } from "lucide-react";
import { useState } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { useBotDirectory } from "../../lib/bots";
import { botName } from "../../lib/bots/knownNames";
import { saveProactive, useProactive } from "../../lib/proactive";
import { Row, Segmented, SwitchRow } from "./rows";

const HOURS: ReadonlyArray<readonly ["1" | "2" | "4", string]> = [
  ["1", "Every hour"],
  ["2", "Every 2 hours"],
  ["4", "Every 4 hours"],
];

/** The two rows (and how often), drawn inside the Quiet hours group (PushSettings). */
export function ProactiveRows() {
  const proactive = useProactive();
  const phone = useIsPhoneCredential();
  const directory = useBotDirectory();
  const [error, setError] = useState<string | null>(null);
  if (proactive.status !== "ready") {
    return <Row description={proactive.status === "error" ? proactive.error : "Checking…"} icon={SunriseIcon} id="morning-brief" testId="brief-loading" title={PROACTIVE_COPY.brief} />;
  }
  const { view } = proactive;
  const save = async (patch: { readonly brief?: boolean; readonly checkIns?: boolean; readonly checkInHours?: 1 | 2 | 4 }) => {
    const result = await saveProactive(patch);
    setError(result.ok ? null : result.error);
  };
  const primary = view.primary === null ? null : botName(directory.records.find((record) => record.slug === view.primary?.slug) ?? null, view.primary.slug);
  const noPrimary = primary === null;
  const by = primary === null ? "" : `${primary}: `;
  // The launcher's own count (the brief, and its daily cap of check-ins): the same numbers the loop uses.
  const capLine = ` ${PROACTIVE_COPY.runsLine(view.today.runsAtMost, view.settings.brief, DEFAULT_RUNS_PER_DAY)}`;
  return (
    <>
      {error ? (
        <p className="px-4 py-2.5 text-[13px] text-error-foreground" data-testid="brief-error" role="alert">
          {error}
        </p>
      ) : null}
      <SwitchRow
        checked={view.settings.brief}
        description={noPrimary && !view.settings.brief ? PROACTIVE_COPY.noPrimary : `${by}${PROACTIVE_COPY.briefDetail(view.window)}`}
        disabled={(phone || noPrimary) && !view.settings.brief}
        icon={SunriseIcon}
        id="morning-brief"
        onCheckedChange={(checked) => void save({ brief: checked })}
        testId="brief-switch"
        title={PROACTIVE_COPY.brief}
      />
      <SwitchRow
        checked={view.settings.checkIns}
        description={
          // With no primary Bot the brief's row already says how to get both: this one says what it does.
          noPrimary && !view.settings.checkIns && view.settings.brief
            ? PROACTIVE_COPY.noPrimary
            : `${by}${PROACTIVE_COPY.checkInsDetail(view.window, view.settings.checkInHours, view.today.maxCheckIns)}${view.settings.checkIns ? capLine : ""}`
        }
        disabled={(phone || noPrimary) && !view.settings.checkIns}
        icon={BellRingIcon}
        id="check-ins"
        onCheckedChange={(checked) => void save({ checkIns: checked })}
        testId="check-ins-switch"
        title={PROACTIVE_COPY.checkIns}
      />
      {view.settings.checkIns ? (
        <Row
          control={
            <Segmented
              label="Check-ins at most"
              onChange={(next) => void save({ checkInHours: Number(next) as 1 | 2 | 4 })}
              options={HOURS}
              testId="check-ins-hours"
              value={String(view.settings.checkInHours) as "1" | "2" | "4"}
            />
          }
          description="The least time between two messages from your primary Bot. It writes only when something can't wait."
          testId="check-ins-hours-row"
          title="How often"
        />
      ) : null}
    </>
  );
}
