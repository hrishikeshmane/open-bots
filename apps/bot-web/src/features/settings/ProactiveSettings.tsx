/**
 * Settings › Notifications › Morning brief: the two switches of the proactive loop
 * (docs/design/proactive.md), plain rows until S5 builds the quiet-hours timeline. Its words are
 * bot-kit `PROACTIVE_COPY`. A phone may turn them off, never on (the launcher checks too).
 */
import { PROACTIVE_COPY } from "@open-bots/bot-kit/proactive";
import { useState } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { saveProactive, useProactive } from "../../lib/proactive";
import { Row, Section, SwitchRow } from "./rows";

export function ProactiveSettings() {
  const proactive = useProactive();
  const phone = useIsPhoneCredential();
  const [error, setError] = useState<string | null>(null);
  if (proactive.status !== "ready") {
    return (
      <Section id="brief" title="Morning brief">
        <Row description={proactive.status === "error" ? proactive.error : "Checking…"} title="Morning brief" />
      </Section>
    );
  }
  const { view } = proactive;
  const save = async (patch: { readonly brief?: boolean; readonly checkIns?: boolean }) => {
    const result = await saveProactive(patch);
    setError(result.ok ? null : result.error);
  };
  const noPrimary = view.primary === null;
  return (
    <Section id="brief" title="Morning brief">
      {error ? (
        <p className="px-3 py-2.5 text-xs text-destructive-foreground sm:px-4" data-testid="brief-error" role="alert">
          {error}
        </p>
      ) : null}
      <SwitchRow
        checked={view.settings.brief}
        description={noPrimary && !view.settings.brief ? PROACTIVE_COPY.noPrimary : PROACTIVE_COPY.briefDetail(view.window.end)}
        disabled={(phone || noPrimary) && !view.settings.brief}
        onCheckedChange={(checked) => void save({ brief: checked })}
        testId="brief-switch"
        title={PROACTIVE_COPY.brief}
      />
      <SwitchRow
        checked={view.settings.checkIns}
        description={PROACTIVE_COPY.checkInsDetail}
        disabled={(phone || noPrimary) && !view.settings.checkIns}
        onCheckedChange={(checked) => void save({ checkIns: checked })}
        testId="check-ins-switch"
        title={PROACTIVE_COPY.checkIns}
      />
    </Section>
  );
}
