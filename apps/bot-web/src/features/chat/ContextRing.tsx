/**
 * The context ring beside Send (research 25 §6.2): T3's meter (bot-ui ContextWindowMeter, an
 * adapted copy) over the adapter's port of T3's snapshot math. Its popover says how full the chat
 * is ("62% · 124k/200k"), what loads every turn (who the Bot is, its memory, the chat: bot-kit
 * `gaugeLines`, estimates marked "~"), how often it was summarised, and offers Tidy up (T3's own
 * `/compact`, a turn of its own) and Start fresh. Nothing shows until the provider reports usage and
 * the ring has an arc to draw (bot-ui `meterShowsArc`, about 5%) or the chat was summarised: below
 * that it is a dot on a faint track, which reads as a loading spinner (after a refused turn the chat
 * is near 0%). Start fresh and Tidy up stay in the `/` menu meanwhile. When it comes into view in
 * an open chat it fades in (opacity only: nothing travels, so reduced motion has nothing to drop);
 * a chat opened past it shows it at once.
 */
import { gaugeLines, summarisedLine } from "@open-bots/bot-kit/chat";
import { renderPersonaFiles, SESSION_START_FILES } from "@open-bots/bot-kit/bots";
import { MEMORY_FILE, USER_FILE, type BotSpec } from "@open-bots/bot-kit/domain";
import { ContextWindowMeter, meterShowsArc } from "@open-bots/bot-ui/chat/ContextWindowMeter";
import { Button } from "@open-bots/bot-ui/components/button";
import type { ContextWindowView } from "@open-bots/t3-adapter";
import { RotateCcwIcon } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";

import { launcherControlClient } from "../../connection/control";

const MEMORY_AT_START = new Set([USER_FILE, MEMORY_FILE]);

/** USER.md and MEMORY.md as the launcher lists them (what a session reads at its start), in bytes. */
function useMemoryBytes(slug: string | null, refreshKey: unknown): number | null {
  const [bytes, setBytes] = useState<number | null>(null);
  useEffect(() => {
    if (slug === null) return;
    const control = launcherControlClient();
    if (control === null) return;
    let live = true;
    void control.memoryFiles(slug).then((result) => {
      if (!live || !result.ok) return;
      setBytes(result.value.files.filter((file) => MEMORY_AT_START.has(file.path)).reduce((sum, file) => sum + file.size, 0));
    });
    return () => {
      live = false;
    };
  }, [slug, refreshKey]);
  return bytes;
}

/** Who the Bot is: the persona files a session reads at its start, as OpenBots renders them. */
function personaBytes(spec: BotSpec | null): number | null {
  if (spec === null) return null;
  try {
    const files = renderPersonaFiles(spec);
    const encoder = new TextEncoder();
    return Object.entries(files)
      .filter(([path]) => SESSION_START_FILES.includes(path) && !MEMORY_AT_START.has(path))
      .reduce((sum, [, contents]) => sum + encoder.encode(contents).length, 0);
  } catch {
    return null;
  }
}

type ContextRingProps = Omit<Parameters<typeof ShownRing>[0], "entering">;

export const ContextRing = memo(function ContextRing(props: ContextRingProps) {
  // Or once the chat was summarised: right after a Tidy up it is small again, and the ring is where it says so.
  const shows = meterShowsArc(props.context.usedPercentage) || props.context.compactions > 0;
  // It fades in only when it comes into view in an open chat; a chat that opens past it shows it at once.
  const wasHidden = useRef(!shows);
  if (!shows) wasHidden.current = true;
  return shows ? <ShownRing {...props} entering={wasHidden.current} /> : null;
});

function ShownRing(props: {
  readonly context: ContextWindowView;
  readonly botSlug: string | null;
  readonly spec: BotSpec | null;
  readonly modelName: string | null;
  /** Tidy up: absent when the model doesn't offer it. */
  readonly onTidyUp?: (() => void) | undefined;
  readonly tidyUpReason: string | null;
  /** Start fresh (the next message starts a new conversation): absent when the server can't, or the chat is empty. */
  readonly onStartFresh?: (() => void) | undefined;
  /** It just came into view: it fades in. */
  readonly entering: boolean;
}) {
  const { context } = props;
  const memoryBytes = useMemoryBytes(props.botSlug, context.compactions);
  const persona = useMemo(() => personaBytes(props.spec), [props.spec]);
  const lines = gaugeLines({ personaBytes: persona, memoryBytes });
  const summarised = summarisedLine(context.compactions, context.lastCompactedAt, { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  // Start fresh arms the composer: the popover closes so the line in the feed shows.
  const [open, setOpen] = useState(false);
  const onStartFresh = props.onStartFresh;
  const startFresh = onStartFresh
    ? () => {
        setOpen(false);
        onStartFresh();
      }
    : undefined;
  return (
    <ContextWindowMeter
      className={props.entering ? "enter-fade" : undefined}
      onOpenChange={setOpen}
      open={open}
      compactDisabled={props.tidyUpReason !== null}
      compactDisabledReason={props.tidyUpReason}
      compactHint={props.modelName ? `Summarises the chat so far. Uses one turn on ${props.modelName}.` : "Summarises the chat so far. Uses one turn."}
      footer={
        startFresh ? (
          <Button className="w-full justify-center" data-testid="context-start-fresh" onClick={startFresh} size="xs" variant="ghost">
            <RotateCcwIcon aria-hidden="true" />
            Start fresh
          </Button>
        ) : null
      }
      lines={
        <div className="flex flex-col gap-1" data-testid="context-lines">
          {lines.map((line) => (
            <div className="flex items-center justify-between gap-3 text-2xs leading-4" data-key={line.key} data-testid="context-line" key={line.key}>
              <span className="text-secondary-label">{line.label}</span>
              <span className="font-medium tabular-nums text-secondary-label">{line.value}</span>
            </div>
          ))}
          {summarised ? (
            <p className="mt-1 text-pretty text-secondary-label text-2xs" data-testid="context-summarised">
              {summarised}
            </p>
          ) : null}
        </div>
      }
      modelDisplayName={props.modelName}
      onCompact={props.onTidyUp}
      usage={context}
    />
  );
}
