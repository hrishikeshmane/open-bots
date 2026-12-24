/**
 * OpenBot's first run in its chat (bot-kit `bots/firstRun.ts`), and every other new Bot's hello
 * (bot-kit `bots/intro.ts` introHello: two lines, shown at once, nothing to store): OpenBots' own
 * scripted rows before the thread's, never model output and never a model turn. The Bot speaks first: a hello, what it
 * sees on this install, then a card of starter jobs, each with the feed's entrance motion
 * (rowMotion.ts), paced by FIRST_RUN_PACE. Picking a job sends its message through the chat's own
 * send, as the owner's first message; the last choice puts the cursor in the composer. A message
 * typed first ends the script too; an offer under the card that wasn't answered (bring in from
 * Claude Code and Codex) stays until it is, as one quiet line once a reply has come. Progress is BotState.firstRun: once the card has shown,
 * a reload shows everything at once, a finished script never plays again, and what the Bot said it
 * saw keeps the words it first showed (`noticed`).
 */
import {
  finishFirstRun,
  FIRST_RUN_COPY,
  FIRST_RUN_PACE,
  firstRunBubbles,
  firstRunPhase,
  firstRunSeen,
  introHello,
  keepFirstRunNoticed,
  type BotRecord,
  type FirstRunApp,
  type FirstRunBubble,
  type FirstRunFacts,
  type FirstRunImported,
  type FirstRunJob,
} from "@open-bots/bot-kit/bots";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { optionIndexForKey, optionLetter } from "@open-bots/bot-kit/chat";
import { appsHostProblem, RECOMMENDED_FIRST, type AppCard } from "@open-bots/bot-kit/connectors";
import type { BotFirstRun } from "@open-bots/bot-kit/domain";
import { QUESTION_CARD, QUESTION_KEY, QUESTION_ROW } from "@open-bots/bot-ui/chat/Cards";
import { ChatCard } from "@open-bots/bot-ui/chat/ChatCard";
import { Kbd } from "@open-bots/bot-ui/components/kbd";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { storeFirstRun, useBotDirectory } from "../../lib/bots";
import { botName as knownBotName } from "../../lib/bots/knownNames";
import { useConnectorCatalog, useExecutor } from "../../lib/connectors";
import { connectCard } from "../connectors/AppCard";
import { useAppCards } from "../connectors/appsModel";
import { openConnectApps } from "../connectors/dialogStore";
import { BringInOffer } from "../bring-in/BringInOffer";
import { dismissFirstRunBringIn, firstRunBringIn, keepFirstRunImport } from "./firstRunImport";
import type { OfferState } from "./offerQueue";
import { CHUNK_ATTR, SPACER_ATTR } from "./useFeedWindow";

/** A card that counts as connected: signed in, or added and needing no sign-in. */
const isConnected = (card: AppCard, catalogConnected: ReadonlySet<string>) =>
  card.state === "connected" || (card.state === "no_sign_in" && card.app !== null) || catalogConnected.has(card.app?.slug ?? card.tile);

/**
 * What the first run says about this install, read once for the chat and the roster row so both
 * say the same: the apps connected and the ones that can be, best first (Connect apps' own order),
 * whether this computer runs apps, and how many other Bots there are. Null while any of it is still
 * read, so no line changes after it shows. `openApps` opens Connect apps at an app and starts its
 * sign-in (during the click, so its window may open).
 */
export function useFirstRunFacts(slug: string | null): { readonly facts: FirstRunFacts | null; readonly openApps: (slug: string) => void } {
  const executor = useExecutor();
  const status = "value" in executor ? executor.value : null;
  const { cards } = useAppCards(status);
  const catalog = useConnectorCatalog();
  const catalogApps = "value" in catalog ? (catalog.value?.apps ?? null) : null;
  const directory = useBotDirectory();
  const otherBots = directory.records.filter((record) => record.slug !== slug).length;
  const directoryReady = directory.status === "ready";
  const facts = useMemo((): FirstRunFacts | null => {
    if (!("value" in executor) || !directoryReady) return null;
    if (appsHostProblem(status) !== null) return { connected: [], connectable: [], appsHere: false, otherBots };
    if (cards === null) return null;
    const catalogConnected = new Set((catalogApps ?? []).filter((app) => app.state === "connected").map((app) => app.slug));
    const bySlug = new Map<string, { readonly app: FirstRunApp; readonly connected: boolean }>();
    for (const card of cards) {
      if (card.state === "unavailable" || card.state === "down") continue;
      const appSlug = card.app?.slug ?? card.tile;
      const connected = isConnected(card, catalogConnected);
      const known = bySlug.get(appSlug);
      if (known === undefined || (connected && !known.connected)) bySlug.set(appSlug, { app: { slug: appSlug, name: card.name }, connected });
    }
    const rank = (appSlug: string) => (RECOMMENDED_FIRST.includes(appSlug) ? RECOMMENDED_FIRST.indexOf(appSlug) : RECOMMENDED_FIRST.length);
    const apps = [...bySlug.values()].toSorted((a, b) => rank(a.app.slug) - rank(b.app.slug));
    return { connected: apps.filter((entry) => entry.connected).map((entry) => entry.app), connectable: apps.filter((entry) => !entry.connected).map((entry) => entry.app), appsHere: true, otherBots };
    // `executor` only for whether it has answered; `status` carries its value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, ["value" in executor, status, cards, catalogApps, directoryReady, otherBots]);
  const openApps = useCallback(
    (appSlug: string) => {
      const card = (cards ?? []).find((candidate) => candidate.key === `entry:${appSlug}` || candidate.app?.slug === appSlug || candidate.tile === appSlug) ?? null;
      openConnectApps(card === null ? { kind: "grid" } : { kind: "detail", key: card.key });
      if (card !== null && (card.state === "connect" || card.state === "not_signed_in" || card.state === "signed_out")) void connectCard(card, status);
    },
    [cards, status],
  );
  return { facts, openApps };
}

/** What a first-run row can do: pick a job, or hand over the composer. */
export interface FirstRunContext {
  readonly pick: (job: FirstRunJob) => void;
  readonly other: () => void;
  /** The job being sent, until the chat shows it. */
  readonly sending: FirstRunJob["id"] | null;
  /** Why the last pick wasn't sent, or null. */
  readonly error: string | null;
  /** The bring-in offer's answers: what came over (Markdown), or "Not now". */
  readonly cameOver: (markdown: string) => void;
  readonly notNow: () => void;
  /** The chat's first reply has come: an offer still unanswered is one quiet line. */
  readonly offerFolded: boolean;
}

export function useFirstRun(input: {
  readonly record: BotRecord | null;
  readonly threadId: string;
  /** The chat's own send (the composer's): true once the message went. */
  readonly send: (text: string) => Promise<boolean>;
  readonly focusComposer: () => void;
  /** Whether a reply has come in this chat; null while the chat is still read. */
  readonly replied: boolean | null;
}) {
  const { record, threadId } = input;
  const onHome = record !== null && record.homeThread?.id === threadId;
  const stored = onHome ? (record.state?.firstRun ?? null) : null;
  const slug = onHome ? record.slug : null;
  // What this tab did, until the stored state catches up (or the write fails).
  const [local, setLocal] = useState<BotFirstRun | null>(null);
  const current = local ?? stored;
  useEffect(() => {
    // Caught up: the same step (and the line kept, when this tab kept it), or done elsewhere.
    if (local !== null && stored !== null && ((stored.step === local.step && (local.noticed === undefined || stored.noticed !== undefined)) || stored.step === "done")) setLocal(null);
  }, [local, stored]);
  const phase = firstRunPhase(current);

  const { facts, openApps } = useFirstRunFacts(slug);
  // The offer shows on the computer (a phone can't read the computer's other tools), until answered:
  // on the launcher (one answer for the install), else in this browser.
  const phone = useIsPhoneCredential();
  // SEAM(unit import): what was brought in from another tool, and whether the offer was answered, asked once per Bot.
  const [imported, setImported] = useState<{ readonly slug: string; readonly summary: FirstRunImported | null; readonly answered: boolean } | null>(null);
  useEffect(() => {
    if (slug === null || phase === null || imported?.slug === slug) return;
    let live = true;
    void firstRunBringIn({ botSlug: slug, record: !phone }).then(
      (read) => live && setImported({ slug, ...read }),
      () => live && setImported({ slug, summary: null, answered: false }),
    );
    return () => {
      live = false;
    };
  }, [slug, phase, imported?.slug, phone]);
  const summary = imported?.slug === slug ? imported.summary : null;
  const [answered, setAnswered] = useState<string | null>(null);
  const bringIn = slug !== null && !phone && imported?.slug === slug && !imported.answered && answered !== slug;
  // For the home chat's one-offer rule (offerQueue.ts): while this offer is read or waits, the later ones wait.
  const bringInState: OfferState =
    slug === null || phase === null || phone ? "none" : imported?.slug !== slug ? "reading" : bringIn && !(summary !== null && summary.title.trim() !== "") ? "waiting" : "answered";
  const cameOver = useCallback(
    (markdown: string) => {
      if (slug !== null) setImported({ slug, summary: keepFirstRunImport(slug, markdown), answered: true });
    },
    [slug],
  );
  const notNow = useCallback(() => {
    if (slug === null) return;
    dismissFirstRunBringIn(slug);
    setAnswered(slug);
  }, [slug]);

  // The spec's name, else the last one this browser showed (lib/bots/knownNames.ts), never a bare slug mid-load.
  const botName = record === null ? null : knownBotName(record);
  // Playing, the hello may show while the facts are read; shown at once, it all waits for them and lands together.
  // Any other new Bot: its hello, once its own name is read (never its slug).
  const helloState = onHome && record.spec !== null ? record.state : null;
  const bubbles = useMemo(
    (): ReadonlyArray<FirstRunBubble> =>
      phase === null
        ? introHello(helloState, botName)
        : phase !== "fresh" && facts === null && !(phase === "done" && current?.noticed !== undefined)
          ? []
          : firstRunBubbles(current, { botName, facts, imported: summary, bringIn }),
    [phase, helloState, current, botName, facts, summary, bringIn],
  );
  // A script at its start plays from the top, one bubble at a time; one whose card has shown (or
  // that is done) shows at once, without motion.
  const playing = phase === "fresh";
  const [played, setPlayed] = useState(0);
  const shown = playing ? played : bubbles.length;
  useEffect(() => {
    if (!playing || played >= bubbles.length) return;
    const next = bubbles[played]!;
    const delay = played === 0 ? FIRST_RUN_PACE.first : next.id === "imported" || next.id === "bring-in" ? FIRST_RUN_PACE.imported : FIRST_RUN_PACE.next;
    const timer = window.setTimeout(() => setPlayed((count) => count + 1), delay);
    return () => window.clearTimeout(timer);
  }, [playing, played, bubbles]);
  const visible = Math.min(shown, bubbles.length);
  const cardShown = bubbles.slice(0, visible).some((bubble) => bubble.id === "jobs");
  // A row keeps the entrance it arrived with: the stored step moving on after the card shows changes nothing on screen.
  const entered = useRef(new Set<string>());
  if (playing) for (const bubble of bubbles.slice(0, visible)) entered.current.add(bubble.id);
  const rows = useMemo(
    (): ReadonlyArray<BotFeedRow> =>
      bubbles.slice(0, visible).map((bubble, index) => ({ kind: "first-run", key: `first-run:${bubble.id}`, bubble, entrance: entered.current.has(bubble.id), header: null, continues: index > 0 })),
    [bubbles, visible],
  );

  const latest = useRef({ record, current, send: input.send, focusComposer: input.focusComposer });
  latest.current = { record, current, send: input.send, focusComposer: input.focusComposer };
  /** Records the next step over what is stored; this tab shows it at once, and drops it if the write fails. */
  const store = useCallback((next: (stored: BotFirstRun) => BotFirstRun | null) => {
    const { record: bot, current: now } = latest.current;
    const control = launcherControlClient();
    if (bot === null || now === null || control === null) return;
    const mine = next(now);
    if (mine === null || mine === now) return;
    setLocal(mine);
    void storeFirstRun(control, bot.slug, (saved) => {
      const after = next(saved);
      return after === saved ? null : after;
    }).then((saved) => {
      if (!saved.ok) setLocal(null);
    });
  }, []);

  // Once the card is on screen, a reload shows the script at once instead of playing it again, and
  // the second line keeps the words it showed (a script stored before it kept them keeps today's).
  const noticedShown = bubbles.slice(0, visible).find((bubble) => bubble.id === "noticed");
  const noticedText = noticedShown?.id === "noticed" ? noticedShown.text : null;
  const noticedKept = current?.noticed !== undefined;
  // Tried once per Bot in this view: a write that fails is not retried in a loop (the line then shows today's words).
  const keepTried = useRef<string | null>(null);
  useEffect(() => {
    if (cardShown && phase === "fresh") store((saved) => (noticedText === null ? firstRunSeen(saved) : keepFirstRunNoticed(firstRunSeen(saved), noticedText)));
    else if (phase !== null && phase !== "fresh" && !noticedKept && noticedText !== null && slug !== null && keepTried.current !== slug) {
      keepTried.current = slug;
      store((saved) => keepFirstRunNoticed(saved, noticedText));
    }
  }, [cardShown, phase, noticedKept, noticedText, slug, store]);

  // A pick goes out through the chat's send; the send ends the script (`end` below) as any first message does.
  const [sending, setSending] = useState<FirstRunJob["id"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const picking = useRef(false);
  const pick = useCallback(
    (job: FirstRunJob) => {
      if (job.needs !== null) {
        openApps(job.needs.slug);
        return;
      }
      if (picking.current) return;
      picking.current = true;
      setSending(job.id);
      setError(null);
      void latest.current
        .send(job.message)
        .then(
          (sent) => {
            if (!sent) setError("Couldn't send that. Try again, or type it below.");
          },
          () => setError("Couldn't send that. Try again, or type it below."),
        )
        .finally(() => {
          picking.current = false;
          setSending(null);
        });
    },
    [openApps],
  );
  const other = useCallback(() => latest.current.focusComposer(), []);

  /** The owner's first message went (a pick or typed): the script ends, for good. */
  const end = useCallback(() => {
    const how = picking.current ? "picked" : "typed";
    const at = new Date().toISOString();
    store((saved) => finishFirstRun(saved, at, how));
  }, [store]);

  // Not known yet, a finished script most likely has its reply: the card never shows for a moment and then folds.
  const offerFolded = input.replied ?? phase === "done";
  const context = useMemo((): FirstRunContext | null => (current === null ? null : { pick, other, sending, error, cameOver, notNow, offerFolded }), [current, pick, other, sending, error, cameOver, notNow, offerFolded]);
  return { rows, active: bubbles.length > 0, end, context, bringIn: bringInState };
}

/** The reply bubble itself (MessageRows' bubble): the script's words read like the Bot's own. */
function Bubble(props: { readonly children: ReactNode; readonly id: string }) {
  return (
    <div
      className="w-fit max-w-[min(80%,35rem)] rounded-bubble bg-bot-bubble px-3.5 py-2.5 text-15 leading-5.5 text-foreground max-md:max-w-[88%] max-md:text-16 max-md:leading-[1.45]"
      data-bubble={props.id}
      data-message-target=""
      data-testid="first-run"
    >
      {props.children}
    </div>
  );
}

export function FirstRunRow(props: { readonly bubble: FirstRunBubble; readonly context: FirstRunContext | null }) {
  const { bubble } = props;
  // The card of jobs stands alone: the morning brief is offered once, under the first reply (PrimaryOffer.tsx).
  if (bubble.id === "jobs") return <JobsCard bubble={bubble} context={props.context} />;
  // The import unit's own card, as wide as the card of jobs above it. Its summary comes back as the next bubble.
  if (bubble.id === "bring-in") {
    return (
      <div className="w-full max-w-[min(80%,35rem)] max-md:max-w-full" data-bubble="bring-in" data-testid="first-run-bring-in">
        <BringInOffer {...(props.context ? { onDismiss: props.context.notNow, onSummary: props.context.cameOver, folded: props.context.offerFolded } : {})} />
      </div>
    );
  }
  return (
    <Bubble id={bubble.id}>
      <p dir="auto">{bubble.text}</p>
      {bubble.id === "imported" && bubble.bullets.length > 0 ? (
        <ul className="mt-1.5 grid list-disc gap-1 ps-5 marker:text-faint">
          {bubble.bullets.map((line, index) => (
            <li dir="auto" key={`${index}:${line}`}>
              {line}
            </li>
          ))}
        </ul>
      ) : null}
    </Bubble>
  );
}

/** Whether focus is somewhere a typed letter belongs to (a field), not to the card. */
function typingSomewhere(): boolean {
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement) return true;
  if (active instanceof HTMLInputElement) return !["button", "checkbox", "radio", "submit", "reset"].includes(active.type);
  return active instanceof HTMLElement && active.isContentEditable;
}

/**
 * The card is the last thing in the feed (only the script's own bubble may follow it). Older rows
 * sit in boxes under the feed's root (useFeedWindow `group`): the rows are read from the root, in
 * order, so a card in a box still sees the rows that came after it.
 */
export function lastInFeed(card: HTMLElement): boolean {
  const row = card.closest<HTMLElement>("[data-row-key]");
  const parent = row?.parentElement;
  if (!row || !parent) return false;
  const feed = parent.hasAttribute(CHUNK_ATTR) ? parent.parentElement : parent;
  if (!feed) return false;
  // A box drawn as one spacer (SPACER_ATTR) holds rows with no element: it counts as rows that are not the script's.
  const after = [...feed.querySelectorAll<HTMLElement>(`:scope > [data-row-key], :scope > [${CHUNK_ATTR}] > [data-row-key], :scope > [${SPACER_ATTR}]`)];
  return after.slice(after.indexOf(row) + 1).every((next) => next.dataset.rowKey?.startsWith("first-run:") === true);
}

/**
 * The card of starter jobs: a question, three jobs and a last choice to type your own. Rows are
 * buttons led by their key (A, B, C, D, as the chat's question cards are); the keys pick while the
 * card is the last thing in the feed and nothing is being typed. A job that needs an app says so,
 * and picking it opens Connect apps there instead of sending.
 */
function JobsCard(props: { readonly bubble: Extract<FirstRunBubble, { id: "jobs" }>; readonly context: FirstRunContext | null }) {
  const { bubble, context } = props;
  const titleId = useId();
  const card = useRef<HTMLElement>(null);
  const choices = useMemo(() => [...bubble.jobs.map((job) => ({ kind: "job" as const, job })), { kind: "other" as const }], [bubble.jobs]);
  const disabled = context === null || context.sending !== null;
  const choose = useRef<(index: number) => void>(() => undefined);
  choose.current = (index) => {
    const choice = choices[index];
    if (choice === undefined || context === null || context.sending !== null) return;
    if (choice.kind === "other") context.other();
    else context.pick(choice.job);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      const node = card.current;
      if (node === null || typingSomewhere()) return;
      // Not from inside a dialog or menu over the chat.
      const active = document.activeElement;
      if (active !== null && active !== document.body && !node.contains(active) && active.closest("[role=dialog],[role=menu],[role=listbox]") !== null) return;
      if (!lastInFeed(node)) return;
      const index = optionIndexForKey(event.key, choices.length);
      if (index < 0) return;
      event.preventDefault();
      node.querySelectorAll<HTMLElement>("[data-testid=first-run-job]")[index]?.focus({ preventScroll: true });
      choose.current(index);
    };
    // On document, not window: the app's shortcuts (useGlobalShortcuts, on window) hand a letter
    // typed on the page to the message box, and they must hear it after this card took it (QA a-02).
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [choices.length]);
  return (
    // The chat's question card, as the shell design draws it (bot-ui Cards QUESTION_*): full column width.
    <ChatCard aria-labelledby={titleId} className={QUESTION_CARD} data-bubble="jobs" data-testid="first-run" ref={card} role="group">
      <p className="px-2 pb-2.5 text-15 leading-5.5 font-semibold text-strong" dir="auto" id={titleId}>
        {bubble.question}
      </p>
      <div className="grid">
        {choices.map((choice, index) => {
          const job = choice.kind === "job" ? choice.job : null;
          const busy = job !== null && context?.sending === job.id;
          return (
            <button
              className={cn(
                QUESTION_ROW,
                "press grid-cols-[26px_minmax(0,1fr)_auto] disabled:cursor-default",
                job === null ? "text-faint" : "text-foreground",
                disabled && !busy && "opacity-60",
              )}
              data-job={job?.id ?? "other"}
              data-testid="first-run-job"
              disabled={disabled}
              key={job?.id ?? "other"}
              onClick={() => choose.current(index)}
              type="button"
            >
              {/* The key is a hint, not the name: a screen reader reads the job. */}
              <span aria-hidden="true" className="-my-0.5 flex size-[26px] items-center justify-center">
                <Kbd className={cn(QUESTION_KEY, "bg-border text-muted-foreground dark:bg-control")} data-mark="">{optionLetter(index)}</Kbd>
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]" dir="auto">
                {job?.label ?? bubble.other}
                {job?.needs ? <span className="block text-13 leading-5 text-muted-foreground">{FIRST_RUN_COPY.needs(job.needs.name)}</span> : null}
              </span>
              {busy ? <Spinner className="mt-1 size-3.5 text-muted-foreground" /> : <span aria-hidden="true" className="size-3.5" />}
            </button>
          );
        })}
      </div>
      {context?.error ? (
        <p className="px-1 pt-1.5 pb-1 text-xs text-destructive-foreground" role="alert">
          {context.error}
        </p>
      ) : null}
    </ChatCard>
  );
}
