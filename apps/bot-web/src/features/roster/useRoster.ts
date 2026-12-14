/**
 * The roster for React (`useRoster`) and for commands (`currentRoster`): the Bot directory turned
 * into bot-kit's `RosterView` with this browser's section and pin order. The roster overlay keeps
 * `currentRoster()` fresh, so shortcuts work whichever pane is visible (or none).
 *
 * Status lines of idle and unread Bots need their newest message, which T3's shell rows never
 * carry. Only the mounted list asks for them (`useRoster({ previews: true })` plus
 * `usePreviewRequest` per row, see previews.ts); the overlay and commands build the roster
 * without them.
 *
 * Handoffs come from the launcher's ledger (every Bot's open records, one read): a handoff or answer waiting for
 * the owner's tap makes its Bot's row need you, and so does a card waiting in a handoff's own chat (the
 * shell's pending request); a Bot waiting for another's answer says so.
 *
 * A Bot that stops working reads as working for 2 s more (bot-kit `holdRows`, T3 #24760), so a
 * chained run doesn't flicker its row or the announcer, and a new card waits as long as the chat
 * keeps it out of sight (its level may answer it); the memory is module-wide, so every roster on
 * screen (and a remount) holds the same deadline.
 */
import { cardWaitsIn } from "@open-bots/bot-kit/bots";
import { signInName } from "@open-bots/bot-kit/chat";
import { rosterHandoffs } from "@open-bots/bot-kit/handoffs";
import { buildRosterView, displayName, holdRows, PHONE_PIN_LIMIT, sideCards, waitingCards, withHeldRows, type CardChat, type RosterRow, type RosterSideCard, type RosterView, type RowGraceMemory } from "@open-bots/bot-kit/roster";
import { BOTS_PROVIDER_INSTANCE_ID, CODEX_BOTS_INSTANCE_ID, type EnvironmentId } from "@open-bots/t3-adapter";
import { useMemo, useSyncExternalStore } from "react";

import { useServerInfo, useShellState } from "../../connection/hooks";
import { useOpenHandoffs } from "../../lib/handoffs";
import { useRooms } from "../../lib/rooms";
import { usePrefs } from "../../lib/prefs";
import { useFirstRunFacts } from "../chat/FirstRun";
import { useCodexRunBlocker, useRunBlocker } from "../onboarding/useReadiness";
import { useComputerUnreachable } from "../connection/health";
import { primarySlugOf, useBotDirectory, type BotDirectory } from "./botData";
import { botName, knownName } from "../../lib/bots/knownNames";
import { toRosterInput } from "./model";
import { useChannelPreviews, withChannelPreview } from "./channelPreviews";
import { cachedPreview, usePreviewVersion } from "./previews";

export interface Roster {
  readonly status: BotDirectory["status"];
  readonly error: string | null;
  readonly environmentId: EnvironmentId | null;
  readonly view: RosterView;
}

export function useRoster(options: { readonly previews?: boolean } = {}): Roster {
  const directory = useBotDirectory();
  const { roster } = usePrefs();
  // Always subscribed (hooks run unconditionally); without previews the value is unused.
  const previewVersion = usePreviewVersion();
  const withPreviews = options.previews === true;
  // A Bot talked to only in Slack or Telegram: its channel chats' newest words (never "No messages yet").
  const channelPreviews = useChannelPreviews(withPreviews);
  const { status, error, environmentId } = directory;
  // A failed Bot's line names what stops sessions now (the sandbox missing…), QA-045.
  const runBlocker = useRunBlocker();
  const codexRunBlocker = useCodexRunBlocker();
  // While the computer can't be reached no row says its Bot is at work (the chat's own test).
  const unreachable = useComputerUnreachable();
  // Every Bot's open handoffs, one read for the whole roster.
  const open = useOpenHandoffs();
  // The chats with a live card waiting on the owner (T3's live shell; not one an ended run left): a handoff's own chat counts for its Bot.
  const shell = useShellState(environmentId);
  // Keyed by its contents: a new Set for every shell change rebuilt every row whenever any chat changed.
  const cardChatKey = (shell?.threads ?? []).filter(cardWaitsIn).map((thread) => thread.id as string).join("\n");
  const cardChats = useMemo(() => new Set(cardChatKey === "" ? [] : cardChatKey.split("\n")), [cardChatKey]);
  // A card in one of a Bot's other chats marks its row too, by the Tasks page's own rule (bot-kit
  // roster `waitingCards`); a group chat's seat keeps its card on the group chat's row. Keyed by
  // its contents, as above.
  const rooms = useRooms().rooms;
  const sideKey = useMemo(() => {
    const seats = new Set(rooms.flatMap((room) => room.members.flatMap((member) => (member.threadId ? [member.threadId] : []))));
    const bots = directory.records.map((record) => ({ slug: record.slug, projectId: record.project?.id ?? null, homeThreadId: record.homeThread?.id ?? null }));
    const cards = waitingCards({ bots, chats: (shell?.threads ?? []) as ReadonlyArray<CardChat>, roomOf: (threadId) => (seats.has(threadId) ? SEAT : null) });
    return JSON.stringify([...sideCards(cards)]);
  }, [rooms, directory.records, shell?.threads]);
  const sides = useMemo(() => new Map(JSON.parse(sideKey) as Array<[string, RosterSideCard]>), [sideKey]);
  // Who each provider signs in with (Amazon Bedrock, Claude…): a signed-out Bot's line names it.
  const providers = useServerInfo(environmentId)?.providers;
  const signInNames = useMemo(() => Object.fromEntries((providers ?? []).map((provider) => [provider.instanceId, signInName(provider)] as const)), [providers]);
  // OpenBot's first run, previewed with the line its chat shows last (from the same facts).
  const firstRunSlug = directory.records.find((record) => record.state?.firstRun !== undefined)?.slug ?? null;
  const firstRunFacts = useFirstRunFacts(firstRunSlug).facts;
  const view = useMemo(() => {
    // The other Bot as its own row names it (no hidden characters, bot-load `botName`), never by
    // its folder's id: a Bot this browser never saw named is "another Bot" in a line.
    const names = new Map(directory.records.map((record) => [record.slug, record.spec || knownName(record.slug) !== null ? displayName(botName(record)) : ""] as const));
    const nameOf = (slug: string) => names.get(slug) || displayName(knownName(slug) ?? "") || "another Bot";
    // One star even if two states say so (a move stopped half way): bot-kit primaryBotSlug.
    const primary = primarySlugOf(directory.records);
    const inputs = directory.records.map((record) => ({
      ...toRosterInput(
        record,
        withPreviews && environmentId !== null && record.homeThread ? withChannelPreview(cachedPreview(environmentId, record.homeThread.id), channelPreviews.get(record.slug)) : undefined,
        open.status === "ready" ? rosterHandoffs(open.records, record.slug, nameOf, (threadId) => cardChats.has(threadId)) : null,
        record.slug === primary,
        firstRunFacts,
      ),
      // Its bot.json is being read (or failed) and this browser never saw it named: a placeholder, not the slug.
      nameLoading: directory.unread.has(record.slug) && knownName(record.slug) === null,
      sideCard: sideCardOf(sides.get(record.slug), withPreviews ? environmentId : null),
    }));
    return buildRosterView(inputs, {
      sectionOrder: roster.sectionOrder,
      pinOrder: roster.pinOrder,
      phonePinLimit: PHONE_PIN_LIMIT,
      runBlocker: { blocker: runBlocker, botsInstanceId: BOTS_PROVIDER_INSTANCE_ID },
      codexRunBlocker: { blocker: codexRunBlocker, botsInstanceId: CODEX_BOTS_INSTANCE_ID },
      signInNames,
      sidebarOrder: roster.sidebarOrder,
      unreachable,
    });
    // previewVersion: a preview arrived.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directory.records, directory.unread, open, cardChats, sides, environmentId, roster.sectionOrder, roster.pinOrder, roster.sidebarOrder, withPreviews, withPreviews ? previewVersion : 0, channelPreviews, runBlocker, codexRunBlocker, signInNames, firstRunFacts, unreachable]);
  const graceTick = useSyncExternalStore(subscribeGrace, graceVersion, graceVersion);
  const shown = useMemo(() => {
    void graceTick;
    return heldView(view);
  }, [view, graceTick]);
  return useMemo(() => ({ status, error, environmentId, view: shown }), [status, error, environmentId, shown]);
}

/** Any group chat's seat: only "is it one" matters to a Bot's row. */
const SEAT = { slug: "", name: "" };

/** A side card with what its chat says it is, once read (the Tasks page reads the same cache). */
function sideCardOf(side: RosterSideCard | undefined, environmentId: EnvironmentId | null): RosterSideCard | null {
  if (side === undefined) return null;
  const detail = environmentId === null ? null : (cachedPreview(environmentId, side.threadId)?.pending ?? null);
  return detail === null ? side : { ...side, detail };
}

// ---- the Working grace -----------------------------------------------------------------------

let grace: RowGraceMemory | null = null;
let graceTimer: ReturnType<typeof setTimeout> | undefined;
let graceTicks = 0;
const graceListeners = new Set<() => void>();
const graceVersion = () => graceTicks;
function subscribeGrace(listener: () => void) {
  graceListeners.add(listener);
  return () => graceListeners.delete(listener);
}

/** The view with Bots that stopped working in the last 2 s still on Working; wakes the rosters when one lets go. */
function heldView(view: RosterView): RosterView {
  const now = Date.now();
  const held = holdRows(grace, view.order, now);
  grace = held.memory;
  clearTimeout(graceTimer);
  graceTimer = undefined;
  if (held.nextDeadline !== null) {
    graceTimer = setTimeout(() => {
      graceTimer = undefined;
      graceTicks += 1;
      for (const listener of graceListeners) listener();
    }, Math.max(0, held.nextDeadline - now));
  }
  return withHeldRows(view, held.rows);
}

// ---- the latest roster, for commands ---------------------------------------------------------

export interface RosterSnapshot extends Roster {
  /** The order ⌥↑ / ⌥↓ walk: the sidebar's on desktop and tablet, pins then the list on phones. */
  readonly navOrder: ReadonlyArray<RosterRow>;
}

const EMPTY: RosterSnapshot = {
  status: "loading",
  error: null,
  environmentId: null,
  view: buildRosterView([]),
  navOrder: [],
};

let snapshot: RosterSnapshot = EMPTY;
const listeners = new Set<() => void>();

export function publishRoster(next: RosterSnapshot): void {
  if (next === snapshot) return;
  snapshot = next;
  for (const listener of listeners) listener();
}

/** The roster as last rendered (commands and shortcuts read it outside React). */
export function currentRoster(): RosterSnapshot {
  return snapshot;
}

export function useRosterSnapshot(): RosterSnapshot {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    currentRoster,
    currentRoster,
  );
}
