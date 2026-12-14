/** Glue between the Bot directory's records and bot-kit's roster (no client, no React; the names rows last showed, ~/lib/bots knownNames.ts). */
import { chatPathSegment, firstRunLastLine, introHello, type FirstRunFacts } from "@open-bots/bot-kit/bots";
import type { BotFirstRun, BotState } from "@open-bots/bot-kit/domain";
import { HANDOFFS_PAUSED_FOR_ALL } from "@open-bots/bot-kit/handoffs";
import type { RosterBotInput, RosterHandoffs, RosterRow, RosterStatus } from "@open-bots/bot-kit/roster";
import { withCodexRunFailure, type ProjectSummary, type ThreadPreview, type ThreadSummary } from "@open-bots/t3-adapter";

import { botPath } from "../../app/shell/selection";
import { knownName, rememberName } from "../../lib/bots/knownNames";

/** The parts of a Bot directory record (`~/lib/bots` `BotRecord`) the roster reads. */
export interface RosterRecord {
  readonly slug: string;
  readonly project: ProjectSummary | null;
  readonly homeThread: ThreadSummary | null;
  readonly spec: { readonly name: string; readonly avatar: { readonly shape: string | null; readonly color: string | null; readonly glyph?: string | undefined } } | null;
  readonly state: {
    readonly placement: { readonly section: string | null; readonly pinned: boolean; readonly hidden: boolean; readonly label?: string | null | undefined };
    readonly firstRun?: BotFirstRun | undefined;
    readonly intro?: BotState["intro"] | undefined;
    readonly install?: BotState["install"] | undefined;
  } | null;
}

/**
 * A record as the roster's plain input. `preview` is its home thread's newest message from
 * `t3.thread.previewsAtom` (T3's shell carries none): undefined while unknown, null for none.
 * `handoffs`: its lines from the launcher's ledger (bot-kit handoffs `rosterHandoffs`), if any.
 * A chat with no message but OpenBot's first run previews the script's last line (its feed rows are ours, not T3's),
 * from `firstRunFacts` (FirstRun.tsx `useFirstRunFacts`) as the chat reads them, so the row says what the chat says;
 * another new Bot's, its hello's last line (bot-kit `introHello`).
 * `primary`: it is the one primary Bot (`~/lib/bots` primarySlugOf: the star).
 * Until its bot.json is read, a Bot goes by the name this browser last showed for it, else its slug.
 */
export function toRosterInput(record: RosterRecord, preview?: ThreadPreview | null, handoffs: RosterHandoffs | null = null, primary = false, firstRunFacts: FirstRunFacts | null = null): RosterBotInput {
  const placement = record.state?.placement;
  const thread = record.homeThread;
  const firstRunLine = preview === null ? firstRunLastLine(record.state?.firstRun, { botName: record.spec?.name, facts: firstRunFacts }) : null;
  // OpenBots' own first words, OpenBot's first run and any new Bot's hello: never "waiting on you"
  // before the person has sent anything (a brand-new install reads calm; Q-32). Once a message is
  // in the chat, the preview is T3's own and these lines are gone.
  const helloLine = preview === null && firstRunLine === null ? helloLastLine(record) : null;
  if (record.spec) rememberName(record.slug, record.spec.name);
  return {
    slug: record.slug,
    name: record.spec?.name ?? knownName(record.slug) ?? record.slug,
    label: placement?.label ?? null,
    avatar: record.spec ? { shape: record.spec.avatar.shape, color: record.spec.avatar.color, glyph: record.spec.avatar.glyph ?? null } : null,
    placement: { section: placement?.section ?? null, pinned: placement?.pinned ?? false, hidden: placement?.hidden ?? false },
    thread:
      thread === null
        ? null
        : {
            // A Codex run the launcher stopped for a failure the server couldn't read: the shell says
            // "interrupted", the preview says what failed (t3-adapter codexTurnFailure.ts).
            ...withCodexRunFailure(thread, preview?.codexRunFailure),
            lastMessage:
              preview === undefined
                ? undefined
                : preview
                  ? { messageId: preview.messageId, role: preview.role, text: preview.text, fromUser: preview.fromUser }
                  : firstRunLine !== null
                    ? { role: "assistant", text: firstRunLine, fromUser: false, scripted: true }
                    : helloLine !== null
                      ? { role: "assistant", text: helloLine, fromUser: false, scripted: true }
                      : null,
            // What its pending request is about (bot-kit uses it only while the shell names that request).
            pendingDetail: preview?.pending ?? null,
          },
    handoffs,
    primary,
  };
}

/** The palette's and tooltips' words for a state. */
/** A row whose Bot's last reply hands the next step back (bot-kit `waitingOnYou`), in words beside its quiet ring. */
export const WAITING_ON_YOU = "waiting on you";

export const STATUS_TEXT: Readonly<Record<RosterStatus, string>> = {
  "needs-you": "Needs you",
  error: "Failed",
  unread: "Unread",
  working: "Working",
  idle: "",
};

/** "/bots/<segment>" (the chat core's route; a hand-made folder named like a page is "~new"). */
export { botPath } from "../../app/shell/selection";

/**
 * Where a tap on a Bot's row opens: its home chat, or the side chat whose card the row stands for
 * (bot-kit roster `opensThreadId`), as that card's push and its Tasks row open it.
 */
export const rowPath = (row: Pick<RosterRow, "slug" | "opensThreadId">) =>
  row.opensThreadId === null ? botPath(row.slug) : `${botPath(row.slug)}/chats/${encodeURIComponent(chatPathSegment(row.opensThreadId))}`;

/**
 * What a roster Stop (or Stop all) says when it is done. A Stop pauses every handoff (Fable
 * as-built r1 F2), which surprised in QA v0.2, so the toast says so in those words, and on a
 * computer offers Turn back on (`turnBackOn`); a phone can't turn them on (Settings is the
 * computer's), so it says where. A short title and the pause as its description: at 390 one long
 * line wrapped to four (review of v0.3 polish).
 */
export function stopNotice(input: {
  /** The Bots it stopped; none when Stop all stopped only rooms or handoffs' runs (`rooms`: some room was working). */
  readonly stopped: ReadonlyArray<string>;
  readonly rooms?: boolean;
  readonly failed: ReadonlyArray<string>;
  readonly error: string | null;
  readonly pauseProblem: string | null;
  readonly phone: boolean;
}): { readonly title: string; readonly description: string | null; readonly tone: "info" | "error"; readonly turnBackOn: boolean } {
  const paused = input.pauseProblem === null ? `${HANDOFFS_PAUSED_FOR_ALL}${input.phone ? " from your computer" : ""}.` : null;
  if (input.failed.length > 0) return { title: `Couldn't stop ${input.failed.join(", ")}: ${input.error ?? "unknown"}`, description: paused, tone: "error", turnBackOn: false };
  if (input.stopped.length === 0 && input.pauseProblem !== null) return { title: `Couldn't stop the handoffs: ${input.pauseProblem}`, description: null, tone: "error", turnBackOn: false };
  // Stop all with no Bot working: the same pause line as the banner it leaves (QA v0.5).
  const stopped =
    input.stopped.length === 0 ? (input.rooms === true ? "Stopped your group chats" : "Stopped the handoffs") : input.stopped.length === 1 ? `Stopped ${input.stopped[0]!}` : `Stopped ${input.stopped.length} Bots`;
  if (input.pauseProblem !== null) return { title: `${stopped}, but OpenBots couldn't pause handoffs (${input.pauseProblem}).`, description: null, tone: "error", turnBackOn: false };
  return { title: stopped, description: paused, tone: "info", turnBackOn: !input.phone };
}

/** Rows Stop all would interrupt, and rows Mark all read would clear. */
export const stoppableRows = (rows: ReadonlyArray<RosterRow>) => rows.filter((row) => row.stoppable && row.threadId !== null);
export const unreadRows = (rows: ReadonlyArray<RosterRow>) => rows.filter((row) => row.unread && row.status !== "needs-you" && row.threadId !== null);

/**
 * Keys inside a desktop roster row, which is one tab stop (QA-032): ←/→ move between the row's
 * link (0) and its buttons (Pin, More), Esc goes back to the link, Shift+F10 or the context-menu
 * key opens the row's actions. `at` is the focused control. Null: not the row's key (⌥↑/⌥↓ and
 * the others stay global).
 */
export function rowKey(
  event: { readonly key: string; readonly shiftKey: boolean; readonly altKey: boolean; readonly ctrlKey: boolean; readonly metaKey: boolean },
  at: number,
  count: number,
): { readonly focus: number } | { readonly menu: true } | null {
  if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) return { menu: true };
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  if (event.key === "ArrowRight") return at < count - 1 ? { focus: at + 1 } : null;
  if (event.key === "ArrowLeft") return at > 0 ? { focus: at - 1 } : null;
  if (event.key === "Escape") return at > 0 ? { focus: 0 } : null;
  return null;
}

/** A new Bot's hello, its last line (the chat shows the same rows), or null. */
function helloLastLine(record: RosterRecord): string | null {
  const install = record.state?.install;
  if (install === undefined) return null;
  return introHello({ intro: record.state?.intro, install }, record.spec?.name).at(-1)?.text ?? null;
}
