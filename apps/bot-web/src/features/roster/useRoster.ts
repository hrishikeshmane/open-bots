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
 */
import { cardWaitsIn } from "@open-bots/bot-kit/bots";
import { signInName } from "@open-bots/bot-kit/chat";
import { rosterHandoffs } from "@open-bots/bot-kit/handoffs";
import { buildRosterView, displayName, PHONE_PIN_LIMIT, type RosterRow, type RosterView } from "@open-bots/bot-kit/roster";
import { BOTS_PROVIDER_INSTANCE_ID, CODEX_BOTS_INSTANCE_ID, type EnvironmentId } from "@open-bots/t3-adapter";
import { useMemo, useSyncExternalStore } from "react";

import { useServerInfo, useShellState } from "../../connection/hooks";
import { useOpenHandoffs } from "../../lib/handoffs";
import { usePrefs } from "../../lib/prefs";
import { useCodexRunBlocker, useRunBlocker } from "../onboarding/useReadiness";
import { primarySlugOf, useBotDirectory, type BotDirectory } from "./botData";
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
  // Every Bot's open handoffs, one read for the whole roster.
  const open = useOpenHandoffs();
  // The chats with a live card waiting on the owner (T3's live shell; not one an ended run left): a handoff's own chat counts for its Bot.
  const shell = useShellState(environmentId);
  const cardChats = useMemo(() => new Set((shell?.threads ?? []).filter(cardWaitsIn).map((thread) => thread.id as string)), [shell?.threads]);
  // Who each provider signs in with (Amazon Bedrock, Claude…): a signed-out Bot's line names it.
  const providers = useServerInfo(environmentId)?.providers;
  const signInNames = useMemo(() => Object.fromEntries((providers ?? []).map((provider) => [provider.instanceId, signInName(provider)] as const)), [providers]);
  const view = useMemo(() => {
    // The other Bot as its own row names it (no hidden characters).
    const names = new Map(directory.records.map((record) => [record.slug, displayName(record.spec?.name ?? "") || record.slug] as const));
    const nameOf = (slug: string) => names.get(slug) ?? slug;
    // One star even if two states say so (a move stopped half way): bot-kit primaryBotSlug.
    const primary = primarySlugOf(directory.records);
    const inputs = directory.records.map((record) =>
      toRosterInput(
        record,
        withPreviews && environmentId !== null && record.homeThread ? withChannelPreview(cachedPreview(environmentId, record.homeThread.id), channelPreviews.get(record.slug)) : undefined,
        open.status === "ready" ? rosterHandoffs(open.records, record.slug, nameOf, (threadId) => cardChats.has(threadId)) : null,
        record.slug === primary,
      ),
    );
    return buildRosterView(inputs, {
      sectionOrder: roster.sectionOrder,
      pinOrder: roster.pinOrder,
      phonePinLimit: PHONE_PIN_LIMIT,
      runBlocker: { blocker: runBlocker, botsInstanceId: BOTS_PROVIDER_INSTANCE_ID },
      codexRunBlocker: { blocker: codexRunBlocker, botsInstanceId: CODEX_BOTS_INSTANCE_ID },
      signInNames,
    });
    // previewVersion: a preview arrived.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directory.records, open, cardChats, environmentId, roster.sectionOrder, roster.pinOrder, withPreviews, withPreviews ? previewVersion : 0, channelPreviews, runBlocker, codexRunBlocker, signInNames]);
  return useMemo(() => ({ status, error, environmentId, view }), [status, error, environmentId, view]);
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
