/**
 * OpenBot's first run in its chat (bot-kit `bots/firstRun.ts`; Grok Bot's first run): OpenBots'
 * own scripted bubbles before the thread's rows, never model output and never a model turn. Each
 * bubble comes after the one before is answered or ~600 ms after it (FIRST_RUN_PACE_MS), with the
 * feed's own entrance motion (rowMotion.ts). The answers go where they belong: the owner's name
 * into USER.md (and Your name, when none is set), the Bot's new name through the edit save (`renameBot`), the progress into
 * BotState.firstRun, so a reload resumes and a finished script never plays again. The composer
 * stays live: the owner's first message ends the script (`skip`) and is the first real turn.
 */
import {
  answerBotName,
  answerOwnerName,
  FIRST_RUN_COPY,
  firstRunAppOffer,
  firstRunConnectLine,
  FIRST_RUN_NAME_MAX,
  FIRST_RUN_PACE_MS,
  firstRunBubbles,
  firstRunWaiting,
  skipFirstRun,
  withOwnerName,
  type BotRecord,
  type FirstRunBubble,
  type FirstRunField,
  type FirstRunOffer,
} from "@open-bots/bot-kit/bots";
import { appsHostProblem, RECOMMENDED_FIRST, type AppCard } from "@open-bots/bot-kit/connectors";
import type { ExecutorStatus } from "@open-bots/bot-kit/control";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import type { BotFirstRun } from "@open-bots/bot-kit/domain";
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
import { ChatAppCard } from "../connectors/ChatAppCard";
import { openConnectApps } from "../connectors/dialogStore";

export interface FirstRunContext {
  /** Saves an answer; the error to show, or null. */
  readonly answer: (bubble: "ask-name" | "ask-bot-name", text: string) => Promise<string | null>;
  /** This computer can't run apps: the cards say so instead of offering Connect. */
  readonly appsElsewhere: boolean;
  readonly connected: ReadonlySet<string>;
  /**
   * What the last bubbles offer: the apps this install can connect now (v0.7 §0: never a Connect
   * that opens a list without its app) and the line before them; null while the list is read.
   * Absent (a test, an older caller): the script's own Gmail and Google Calendar.
   */
  readonly offer?: FirstRunCards | null;
  /** Connect on a card: Connect apps opens at that app and its sign-in starts (apps-v2 §5). */
  readonly openApps: (slug: string) => void;
  /** Phones don't pull the keyboard up by themselves. */
  readonly autoFocus: boolean;
  /** The Bot the cards are for (their "Let OpenBot use Gmail" and caption). */
  readonly bot?: { readonly slug: string; readonly name: string } | null;
}

/** The offer and the cards behind it. */
export type FirstRunCards = FirstRunOffer & { readonly cards: ReadonlyMap<string, AppCard> };

/**
 * What the first run's last bubbles offer on this install, read once for the chat and the roster
 * row's preview so both say the same line: the apps that can be connected now, best first (Connect
 * apps' own order: RECOMMENDED_FIRST), null while the list is read. `elsewhere`: this computer
 * can't run apps, so the script's own words and cards show, saying so.
 */
export function useFirstRunOffer(): { readonly status: ExecutorStatus | null; readonly cards: ReadonlyArray<AppCard> | null; readonly offer: FirstRunCards | null; readonly elsewhere: boolean } {
  const executor = useExecutor();
  const status = "value" in executor ? executor.value : null;
  const { cards } = useAppCards(status);
  const offer = useMemo(() => {
    if (cards === null) return null;
    const bySlug = new Map<string, AppCard>();
    for (const card of cards) {
      if (card.state === "unavailable" || card.state === "down") continue;
      const slug = card.app?.slug ?? card.tile;
      if (!bySlug.has(slug)) bySlug.set(slug, card);
    }
    const rank = (slug: string) => (RECOMMENDED_FIRST.includes(slug) ? RECOMMENDED_FIRST.indexOf(slug) : RECOMMENDED_FIRST.length);
    const slugs = [...bySlug.keys()].toSorted((a, b) => rank(a) - rank(b));
    return { ...firstRunAppOffer(slugs), cards: bySlug };
  }, [cards]);
  return { status, cards, offer, elsewhere: appsHostProblem(status) !== null };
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
      if (control === null) return "Connect this browser again to save this.";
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

  const catalog = useConnectorCatalog();
  const apps = "value" in catalog ? (catalog.value?.apps ?? null) : null;
  const connected = useMemo(() => new Set((apps ?? []).filter((app) => app.state === "connected").map((app) => app.slug)), [apps]);
  const { status, cards, offer, elsewhere: appsElsewhere } = useFirstRunOffer();
  const openApps = useCallback(
    (slug: string) => {
      const card = (cards ?? []).find((candidate) => candidate.key === `entry:${slug}` || candidate.app?.slug === slug || candidate.tile === slug) ?? null;
      openConnectApps(card === null ? { kind: "grid" } : { kind: "detail", key: card.key });
      // Started during the click, so its window may open.
      if (card !== null && (card.state === "connect" || card.state === "not_signed_in" || card.state === "signed_out")) void connectCard(card, status);
    },
    [cards, status],
  );
  const autoFocus = shell.mode !== "phone";
  const botSlug = record?.slug ?? null;
  const botName = record?.spec?.name ?? null;
  const bot = useMemo(() => (botSlug === null ? null : { slug: botSlug, name: botName ?? "OpenBot" }), [botSlug, botName]);
  const context = useMemo((): FirstRunContext | null => (current === null ? null : { answer, appsElsewhere, connected, offer, openApps, autoFocus, bot }), [current, answer, appsElsewhere, connected, offer, openApps, autoFocus, bot]);
  const dialog: ReactNode = null;
  return { rows, active: current !== null && bubbles.length > 0, waiting: firstRunWaiting(current), skip, context, dialog };
}

/** The reply bubble itself (MessageRows' Grok bubble and bot-ui's reply type): OpenBots' first words read like the Bot's own. */
function Bubble(props: { readonly children: ReactNode; readonly id: string; readonly className?: string | undefined }) {
  return (
    <div
      className={cn("w-fit max-w-[min(80%,35rem)] rounded-[18px] bg-bot-bubble px-3 py-[7px] text-[15px] leading-[22px] text-foreground max-md:max-w-[88%] max-md:text-[16px] max-md:leading-[1.45]", props.className)}
      data-bubble={props.id}
      data-message-target=""
      data-testid="first-run"
    >
      {props.children}
    </div>
  );
}

export function FirstRunRow(props: { readonly bubble: FirstRunBubble; readonly context: FirstRunContext | null }) {
  const { bubble, context } = props;
  // What can be connected here decides the last two bubbles (apps elsewhere: the script's own, saying so).
  const offer = context?.appsElsewhere || context?.offer === undefined ? undefined : context.offer;
  if (bubble.apps) {
    const apps = offer === undefined ? bubble.apps : (offer?.apps ?? []);
    if (apps.length === 0) return null;
    return (
      <div className="grid w-full max-w-[min(80%,35rem)] gap-2 max-md:max-w-full" data-bubble={bubble.id} data-testid="first-run">
        {apps.map((slug, index) => (
          <FirstRunApp card={offer?.cards.get(slug) ?? null} context={context} key={slug} last={index === apps.length - 1} slug={slug} />
        ))}
      </div>
    );
  }
  // Still reading what can be connected: the line waits with its cards (the roster's preview reads the same line).
  const text = bubble.id === "connect" ? firstRunConnectLine(offer) : bubble.text;
  if (text === null) return null;
  return (
    <Bubble className={bubble.field ? "w-full" : undefined} id={bubble.id}>
      <p dir="auto">{text}</p>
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

/** A lettered keycap (Grok's question rows): the letter, or ✓ once answered. */
function Keycap(props: { readonly children: ReactNode; readonly chosen?: boolean }) {
  return (
    <span aria-hidden="true" className={cn("grid size-6 shrink-0 place-items-center rounded-[6px] text-[13px] font-medium", props.chosen ? "bg-primary text-primary-foreground" : "bg-control text-muted-foreground")}>
      {props.children}
    </span>
  );
}

/**
 * A name question as Grok asks it: the name it would pick as a lettered row (one tap keeps it),
 * then a field for something else. Answered, it folds to the one chosen row.
 */
function FirstRunFieldView(props: { readonly id: "ask-name" | "ask-bot-name"; readonly field: FirstRunField; readonly context: FirstRunContext | null }) {
  const { field, context } = props;
  const suggestion = field.initial.trim().length > 0 ? field.initial.trim() : null;
  const [value, setValue] = useState(suggestion === null ? field.initial : "");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (field.answer !== null) {
    return (
      <div className="mt-3 flex min-h-10 items-center gap-3 px-1 text-[15px] text-strong" data-testid="first-run-answer">
        <Keycap chosen>
          <CheckIcon aria-label="Saved" className="size-3.5" />
        </Keycap>
        <span className="min-w-0 flex-1 truncate">{field.answer}</span>
      </div>
    );
  }
  const save = async (text: string) => {
    if (context === null || busy !== null) return;
    setBusy(text);
    setError(null);
    const problem = await context.answer(props.id, text);
    setBusy(null);
    if (problem !== null) setError(problem);
  };
  return (
    <form
      className="mt-3 grid gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        void save(value.trim().length === 0 && suggestion !== null ? suggestion : value);
      }}
    >
      {suggestion !== null ? (
        <button
          className="press -mx-1 flex h-10 items-center gap-3 rounded-xl px-1 text-start text-[15px] text-strong hover:bg-row-hover disabled:opacity-60 max-md:h-11"
          data-testid="first-run-suggestion"
          disabled={busy !== null || context === null}
          onClick={() => void save(suggestion)}
          type="button"
        >
          <Keycap>A</Keycap>
          <span className="min-w-0 flex-1 truncate">{suggestion}</span>
          {busy === suggestion ? <Spinner className="size-3.5 text-muted-foreground" /> : null}
        </button>
      ) : null}
      <InputGroup className="rounded-xl">
        <InputGroupInput
          aria-label={suggestion === null ? field.label : `${field.label}: something else`}
          autoComplete={props.id === "ask-name" ? "given-name" : "off"}
          // A new bubble's field takes the keyboard on a computer (the composer is still a click away).
          autoFocus={context?.autoFocus === true}
          data-testid="first-run-field"
          disabled={busy !== null || context === null}
          maxLength={FIRST_RUN_NAME_MAX}
          onChange={(event) => setValue(event.currentTarget.value)}
          onKeyDown={(event) => {
            // Enter saves (an IME's Enter only picks the word); on an empty field it keeps the suggestion.
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void save(value.trim().length === 0 && suggestion !== null ? suggestion : value);
          }}
          placeholder={suggestion === null ? field.label : "Something else"}
          value={value}
        />
        <InputGroupAddon align="inline-end">
          <Button aria-label="Save" className="rounded-lg" data-testid="first-run-save" disabled={busy !== null || context === null || (value.trim().length === 0 && suggestion === null)} size="icon-xs" type="submit" variant="ghost">
            {busy !== null && busy === value ? <Spinner className="size-3.5" /> : <ArrowUpIcon />}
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

/** Grok's app card in the chat (the connectors feature's ChatAppCard); the last one carries the caption. */
function FirstRunApp(props: { readonly slug: string; readonly card: AppCard | null; readonly context: FirstRunContext | null; readonly last: boolean }) {
  const { slug, card, context } = props;
  return (
    <ChatAppCard
      bot={context?.bot ?? null}
      caption={props.last}
      card={card}
      connected={context?.connected.has(slug) === true || card?.state === "connected"}
      elsewhere={context?.appsElsewhere ? FIRST_RUN_COPY.appsElsewhere : null}
      onConnect={context === null ? null : () => context.openApps(slug)}
      slug={slug}
    />
  );
}
