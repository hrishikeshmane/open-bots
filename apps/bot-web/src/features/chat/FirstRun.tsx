/**
 * OpenBot's first run in its chat (bot-kit `bots/firstRun.ts`; Grok Bot's first run): OpenBots'
 * own scripted bubbles before the thread's rows, never model output and never a model turn. Each
 * bubble comes after the one before is answered or ~600 ms after it (FIRST_RUN_PACE_MS), with the
 * feed's own entrance motion (rowMotion.ts). The answers go where they belong: the owner's name
 * into USER.md (and Your name, when none is set), the Bot's new name through the edit save (`renameBot`), the progress into
 * BotState.firstRun, so a reload resumes and a finished script never plays again. The composer
 * stays live: the owner's first message ends the script (`skip`) and is the first real turn.
 */
import { answerBotName, answerOwnerName, appName, FIRST_RUN_COPY, FIRST_RUN_NAME_MAX, FIRST_RUN_PACE_MS, firstRunBubbles, firstRunWaiting, skipFirstRun, withOwnerName, type BotRecord, type FirstRunBubble, type FirstRunField } from "@open-bots/bot-kit/bots";
import { appsHostProblem } from "@open-bots/bot-kit/connectors";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import type { BotFirstRun } from "@open-bots/bot-kit/domain";
import { Badge } from "@open-bots/bot-ui/components/badge";
import { Button } from "@open-bots/bot-ui/components/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@open-bots/bot-ui/components/input-group";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { ArrowUpIcon, CheckIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useShell } from "../../app/shell/ShellContext";
import { launcherControlClient } from "../../connection/control";
import { renameBot, restartSessionsForEdit, storeFirstRun } from "../../lib/bots";
import { useConnectorCatalog, useExecutor } from "../../lib/connectors";
import { saveOwnerName } from "../../lib/owner";
import { connectCard } from "../connectors/AppCard";
import { useAppCards } from "../connectors/appsModel";
import { openConnectApps } from "../connectors/dialogStore";
import { AppMark } from "../connectors/parts";


/** What each offered app does, in Grok's one line. */
const APP_LINES: Readonly<Record<string, string>> = {
  gmail: "Search, read and draft email.",
  "google-calendar": "See your events and plan your day.",
};

export interface FirstRunContext {
  /** Saves an answer; the error to show, or null. */
  readonly answer: (bubble: "ask-name" | "ask-bot-name", text: string) => Promise<string | null>;
  /** This computer can't run apps: the cards say so instead of offering Connect. */
  readonly appsElsewhere: boolean;
  readonly connected: ReadonlySet<string>;
  /** Connect on a card: Connect apps opens at that app and its sign-in starts (apps-v2 §5). */
  readonly openApps: (slug: string) => void;
  /** Phones don't pull the keyboard up by themselves. */
  readonly autoFocus: boolean;
}

/** The first bubble's wait (after the chat shows), and the one after an answer. */
const FIRST_MS = 250;
const AFTER_ANSWER_MS = 300;

export function useFirstRun(input: { readonly record: BotRecord | null; readonly threadId: string; readonly environmentId: EnvironmentId; readonly driver: string | null }) {
  const { record, threadId, environmentId, driver } = input;
  const shell = useShell();
  const onHome = record !== null && record.homeThread?.id === threadId;
  const stored = onHome ? (record.state?.firstRun ?? null) : null;
  // What this tab just answered, until the stored state catches up (or the write fails).
  const [local, setLocal] = useState<BotFirstRun | null>(null);
  const current = local ?? stored;
  useEffect(() => {
    if (local !== null && stored !== null && (stored.step === local.step || stored.step === "done")) setLocal(null);
  }, [local, stored]);
  const bubbles = useMemo(() => firstRunBubbles(current), [current]);
  // A script still at its start plays from the top; one further along shows what was said at once.
  const [shown, setShown] = useState(() => (current?.step === "name" ? 0 : bubbles.length));
  useEffect(() => {
    if (shown >= bubbles.length) return;
    const previous = bubbles[shown - 1];
    const delay = shown === 0 ? FIRST_MS : previous?.field?.answer != null ? AFTER_ANSWER_MS : FIRST_RUN_PACE_MS;
    const timer = window.setTimeout(() => setShown((count) => count + 1), delay);
    return () => window.clearTimeout(timer);
  }, [shown, bubbles]);
  const visible = Math.min(shown, bubbles.length);
  const rows = useMemo(
    (): ReadonlyArray<BotFeedRow> =>
      bubbles.slice(0, visible).map((bubble, index) => ({ kind: "first-run", key: `first-run:${bubble.id}`, bubble, header: null, continues: index > 0 })),
    [bubbles, visible],
  );

  const latest = useRef({ record, current });
  latest.current = { record, current };
  const answer = useCallback(
    async (bubble: "ask-name" | "ask-bot-name", text: string): Promise<string | null> => {
      const { record: bot, current: now } = latest.current;
      if (bot === null || now === null) return "This chat isn't ready yet.";
      const control = launcherControlClient();
      if (control === null) return "Pair with the launcher again to save this.";
      if (bubble === "ask-name") {
        const next = answerOwnerName(now, text);
        if (!next.ok) return next.error;
        setLocal(next.firstRun);
        const name = next.firstRun.ownerName!;
        // USER.md holds the owner's name before the first real turn reads it.
        const read = await control.memoryFile(bot.slug, "USER.md");
        const written = read.ok
          ? await control.putMemoryFile(bot.slug, "USER.md", withOwnerName(read.value.contents, name), { ifMatch: read.value.revision })
          : read.status === 404
            ? await control.putMemoryFile(bot.slug, "USER.md", withOwnerName("# About you\n", name))
            : read;
        if (!written.ok) {
          setLocal(null);
          return `Couldn't save your name: ${written.error}`;
        }
        void restartSessionsForEdit(bot.slug, "USER.md", environmentId);
        const saved = await storeFirstRun(control, bot.slug, (stored) => (stored.step === "name" ? next.firstRun : null));
        if (!saved.ok) {
          setLocal(null);
          return saved.error;
        }
        // It is Settings › General › Your name too, unless one is set: the owner row shows it, not the computer's.
        void control.owner.get().then((current) => (current.ok && current.value.name === null ? saveOwnerName(name) : undefined));
        return null;
      }
      const next = answerBotName(now, text, new Date().toISOString());
      if (!next.ok) return next.error;
      setLocal(next.firstRun);
      const renamed = await renameBot({ environmentId, control, record: bot, name: next.firstRun.botName!, driver });
      if (!renamed.ok) {
        setLocal(null);
        return renamed.error;
      }
      const saved = await storeFirstRun(control, bot.slug, (stored) => (stored.step === "bot-name" ? { ...next.firstRun, ownerName: stored.ownerName ?? next.firstRun.ownerName } : null));
      if (!saved.ok) {
        setLocal(null);
        return saved.error;
      }
      return null;
    },
    [environmentId, driver],
  );

  /** The owner wrote to the Bot: the script stops where it is, for good. */
  const skip = useCallback(() => {
    const { record: bot, current: now } = latest.current;
    const control = launcherControlClient();
    if (bot === null || now === null || firstRunWaiting(now) === null || control === null) return;
    const at = new Date().toISOString();
    setLocal(skipFirstRun(now, at));
    void storeFirstRun(control, bot.slug, (stored) => (stored.step === "done" ? null : skipFirstRun(stored, at))).then((saved) => {
      if (!saved.ok) setLocal(null);
    });
  }, []);

  const executor = useExecutor();
  const status = "value" in executor ? executor.value : null;
  const catalog = useConnectorCatalog();
  const apps = "value" in catalog ? (catalog.value?.apps ?? null) : null;
  const connected = useMemo(() => new Set((apps ?? []).filter((app) => app.state === "connected").map((app) => app.slug)), [apps]);
  const { cards } = useAppCards(status);
  const openApps = useCallback(
    (slug: string) => {
      const card = (cards ?? []).find((candidate) => candidate.key === `entry:${slug}` || candidate.app?.slug === slug) ?? null;
      openConnectApps(card === null ? { kind: "grid" } : { kind: "detail", key: card.key });
      // Started during the click, so its window may open.
      if (card !== null && (card.state === "connect" || card.state === "not_signed_in" || card.state === "signed_out")) void connectCard(card, status);
    },
    [cards, status],
  );
  const appsElsewhere = appsHostProblem(status) !== null;
  const autoFocus = shell.mode !== "phone";
  const context = useMemo((): FirstRunContext | null => (current === null ? null : { answer, appsElsewhere, connected, openApps, autoFocus }), [current, answer, appsElsewhere, connected, openApps, autoFocus]);
  const dialog: ReactNode = null;
  return { rows, active: current !== null && bubbles.length > 0, waiting: firstRunWaiting(current), skip, context, dialog };
}

/** Grok's bot bubble: OpenBots' own words, on the surface colour (the owner's are `bg-message`). */
function Bubble(props: { readonly children: ReactNode; readonly id: string; readonly className?: string | undefined }) {
  return (
    <div
      className={cn("w-fit max-w-[min(100%,34rem)] rounded-2xl border border-border-soft bg-surface px-4 py-3 text-[14.5px] leading-relaxed text-foreground max-md:text-[15px]", props.className)}
      data-bubble={props.id}
      data-testid="first-run"
    >
      {props.children}
    </div>
  );
}

export function FirstRunRow(props: { readonly bubble: FirstRunBubble; readonly context: FirstRunContext | null }) {
  const { bubble, context } = props;
  if (bubble.apps) {
    return (
      <div className="grid w-full max-w-[min(100%,34rem)] gap-2" data-bubble={bubble.id} data-testid="first-run">
        {bubble.apps.map((slug) => (
          <FirstRunApp context={context} key={slug} slug={slug} />
        ))}
      </div>
    );
  }
  return (
    <Bubble className={bubble.field ? "w-full" : undefined} id={bubble.id}>
      <p dir="auto">{bubble.text}</p>
      {bubble.bullets ? (
        <ul className="mt-1.5 grid list-disc gap-1 ps-5 marker:text-faint">
          {bubble.bullets.map((line) => (
            <li dir="auto" key={line}>
              {line}
            </li>
          ))}
        </ul>
      ) : null}
      {bubble.field ? <FirstRunFieldView context={context} field={bubble.field} id={bubble.id as "ask-name" | "ask-bot-name"} /> : null}
    </Bubble>
  );
}

function FirstRunFieldView(props: { readonly id: "ask-name" | "ask-bot-name"; readonly field: FirstRunField; readonly context: FirstRunContext | null }) {
  const { field, context } = props;
  const [value, setValue] = useState(field.initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (field.answer !== null) {
    return (
      <div className="mt-2.5 flex h-10 items-center gap-2 rounded-xl bg-control px-3 text-sm text-strong max-md:h-11 max-md:text-[15px]" data-testid="first-run-answer">
        <span className="min-w-0 flex-1 truncate">{field.answer}</span>
        <CheckIcon aria-label="Saved" className="size-4 shrink-0 text-success" />
      </div>
    );
  }
  const save = async () => {
    if (context === null || busy) return;
    setBusy(true);
    setError(null);
    const problem = await context.answer(props.id, value);
    setBusy(false);
    if (problem !== null) setError(problem);
  };
  return (
    <form
      className="mt-2.5 grid gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <InputGroup className="rounded-xl">
        <InputGroupInput
          aria-label={field.label}
          autoComplete={props.id === "ask-name" ? "given-name" : "off"}
          // A new bubble's field takes the keyboard on a computer (the composer is still a click away).
          autoFocus={context?.autoFocus === true}
          data-testid="first-run-field"
          disabled={busy || context === null}
          maxLength={FIRST_RUN_NAME_MAX}
          onChange={(event) => setValue(event.currentTarget.value)}
          onKeyDown={(event) => {
            // Enter saves (an IME's Enter only picks the word).
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void save();
          }}
          placeholder={field.label}
          value={value}
        />
        <InputGroupAddon align="inline-end">
          <Button aria-label="Save" className="rounded-lg" data-testid="first-run-save" disabled={busy || context === null} size="icon-xs" type="submit" variant="ghost">
            {busy ? <Spinner className="size-3.5" /> : <ArrowUpIcon />}
          </Button>
        </InputGroupAddon>
      </InputGroup>
      {error !== null ? (
        <p className="text-xs text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/** Grok's app card in the chat, the Connect apps tile's look: a 40px icon, the name and one line, the one action. */
function FirstRunApp(props: { readonly slug: string; readonly context: FirstRunContext | null }) {
  const { slug, context } = props;
  const connected = context?.connected.has(slug) === true;
  return (
    <div className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-3 rounded-2xl border border-border-soft bg-surface px-3.5 py-3" data-app={slug} data-testid="first-run-app">
      <AppMark className="rounded-xl" size={40} slug={slug} />
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-strong">{appName(slug)}</div>
        <div className="text-xs text-muted-foreground" data-testid={context?.appsElsewhere ? "first-run-apps-elsewhere" : undefined}>
          {context?.appsElsewhere ? FIRST_RUN_COPY.appsElsewhere : (APP_LINES[slug] ?? "")}
        </div>
      </div>
      {context?.appsElsewhere ? null : connected ? (
        <Badge data-testid="first-run-app-connected" size="sm" variant="outline">
          Connected
        </Badge>
      ) : (
        <Button className="rounded-full max-md:h-11" data-testid="first-run-connect" disabled={context === null} onClick={() => context?.openApps(slug)} size="sm" variant="secondary">
          Connect
        </Button>
      )}
    </div>
  );
}
