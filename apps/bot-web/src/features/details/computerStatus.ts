/** The Computer row's one line (mockup: "Idle since 7:42 AM"), from T3's tabs and the home chat. */
import { lastComputerActivity, siteOf } from "@open-bots/bot-kit/chat";
import { sinceAt } from "@open-bots/bot-kit/routines";
import type { ComputerView, ThreadChatView } from "@open-bots/t3-adapter";

export interface ComputerStatus {
  readonly text: string;
  /** A server tab is open (the green dot). */
  readonly live: boolean;
  /** The server has a server browser: the row opens the computer view. */
  readonly available: boolean;
  /**
   * Why it is not available: the server has no browser, Bots don't get one yet (the launcher's
   * `agentBrowser`), or the launcher can't be asked right now and never said.
   */
  readonly reason?: "unsupported" | "not-yet" | "unknown";
}

export function computerStatus(
  computer: ComputerView,
  chat: Pick<ThreadChatView, "pending" | "activity" | "items"> | null,
  options: {
    readonly nowMs: number;
    readonly timeZone?: string;
    /**
     * Bots may drive T3's browser (the launcher's `agentBrowser.allowed`; default true for an older
     * launcher). False in the MVP: its tabs could not be kept apart from the user's sign-ins. Null:
     * the launcher doesn't answer and never said here, so it isn't known (never "Idle" by default).
     */
    readonly botBrowser?: boolean | null | undefined;
    /** The launcher is being asked for the first time (with `botBrowser` null): "Checking…". */
    readonly checking?: boolean;
  },
): ComputerStatus {
  if (computer.status === "unsupported") return { text: "Not available on this server", live: false, available: false, reason: "unsupported" };
  if (options.botBrowser === false) return { text: "Not available yet", live: false, available: false, reason: "not-yet" };
  if (options.botBrowser === null) return { text: options.checking ? "Checking…" : "Can't check right now", live: false, available: false, reason: "unknown" };
  if (computer.status === "loading") return { text: "Checking…", live: false, available: true };
  if (computer.status === "error") return { text: "Couldn't check the browser", live: false, available: true };
  const tab = computer.tabs.find((candidate) => candidate.runtime === "server") ?? null;
  if (tab) {
    const site = siteOf(tab.url) ?? tab.title ?? "a blank tab";
    if ((chat?.pending.approvals.length ?? 0) + (chat?.pending.questions.length ?? 0) > 0) return { text: `Paused on ${site} · needs you`, live: true, available: true };
    if (chat?.activity.working) return { text: `Using ${site}`, live: true, available: true };
    return { text: `Open · ${site}`, live: true, available: true };
  }
  const desktop = computer.tabs.find((candidate) => candidate.runtime !== "server");
  if (desktop) return { text: `In another window · ${siteOf(desktop.url) ?? "a tab"}`, live: false, available: true };
  const last = chat ? lastComputerActivity(chat.items) : null;
  return { text: last ? `Idle since ${sinceAt(last, options)}` : "Idle", live: false, available: true };
}
