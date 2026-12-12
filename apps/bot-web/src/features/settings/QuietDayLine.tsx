/**
 * Settings › Notifications › Quiet hours: the day line (bot-ui `DayLine`, settings-plus §1.5) over
 * today's two time fields, sharing their draft. A drag moves the fields with it; a release or a key
 * writes the same `quietHours` patch the fields write (bot-kit `quietPatch`), keys batched until
 * they pause. The Brief chip and the Check-ins label come from `~/lib/proactive`. A phone (which
 * may only make things quieter) sees the line without handles.
 */
import { minutesToClock, quietPatch, spanFromQuiet, type PushConfigInput, type QuietHours, type QuietSpan } from "@open-bots/bot-kit/notify";
import { DayLine } from "@open-bots/bot-ui/components/DayLine";
import { useEffect, useRef } from "react";

import { useProactive } from "../../lib/proactive";

/** Keys repeat: one save once they stop for this long. */
const KEY_SAVE_MS = 500;

export function QuietDayLine(props: {
  readonly quiet: QuietHours;
  /** The fields' draft ("HH:MM"), which the line draws and moves. */
  readonly draft: { readonly start: string; readonly end: string };
  readonly onDraft: (next: { readonly start: string; readonly end: string }) => void;
  readonly save: (patch: PushConfigInput) => void;
  readonly editable: boolean;
}) {
  const proactive = useProactive();
  const view = proactive.status === "ready" ? proactive.view : null;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const pending = useRef<{ readonly timer: ReturnType<typeof setTimeout>; readonly flush: () => void } | null>(null);
  // Leaving the page with a key's change still waiting: save it now.
  useEffect(() => () => pending.current?.flush(), []);
  const span = spanFromQuiet(props.draft) ?? spanFromQuiet(props.quiet) ?? { start: 22 * 60, end: 7 * 60 };
  const toDraft = (next: QuietSpan) => ({ start: minutesToClock(next.start), end: minutesToClock(next.end) });
  const commit = (next: QuietSpan, via: "pointer" | "key") => {
    props.onDraft(toDraft(next));
    const write = () => {
      pending.current = null;
      const patch = quietPatch(props.quiet, next, zone);
      if (patch !== null) props.save(patch);
    };
    if (pending.current !== null) clearTimeout(pending.current.timer);
    if (via === "pointer") return write();
    pending.current = { timer: setTimeout(write, KEY_SAVE_MS), flush: write };
  };
  return (
    <DayLine
      brief={view !== null && view.primary !== null && view.settings.brief}
      checkIns={view !== null && view.primary !== null && view.settings.checkIns}
      editable={props.editable}
      enabled={props.quiet.enabled}
      end={span.end}
      onCommit={commit}
      onPreview={(next) => {
        if (next !== null) props.onDraft(toDraft(next));
      }}
      start={span.start}
    />
  );
}
