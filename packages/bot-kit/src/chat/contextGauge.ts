/**
 * The ring's popover (research 25 §6.2): what loads into every turn, as plain lines. The total is
 * the provider's (T3's context snapshot); who the Bot is and its memory are estimates from the
 * files a session reads when it starts (bots/sessions.ts SESSION_START_FILES), about four bytes a
 * token, so they say "~". The chat (with tools and the provider's own instructions) is the rest.
 */
import { formatContextWindowTokens } from "./tokens.ts";

export interface GaugeLine {
  readonly key: "persona" | "memory" | "chat";
  readonly label: string;
  /** "~2k", or "the rest". */
  readonly value: string;
}

/** About four bytes a token (an estimate, labelled "~"). */
export const BYTES_PER_TOKEN = 4;

const estimate = (bytes: number) => `~${formatContextWindowTokens(Math.max(0, Math.round(bytes / BYTES_PER_TOKEN)))}`;

/**
 * The lines: who the Bot is (its persona files), its memory (USER.md, MEMORY.md), and this chat.
 * A part without bytes (memory not read yet, a phone without the launcher) is left out.
 */
export function gaugeLines(input: { readonly personaBytes: number | null; readonly memoryBytes: number | null }): ReadonlyArray<GaugeLine> {
  const lines: Array<GaugeLine> = [];
  if (input.personaBytes !== null && input.personaBytes > 0) lines.push({ key: "persona", label: "Who they are", value: estimate(input.personaBytes) });
  if (input.memoryBytes !== null && input.memoryBytes > 0) lines.push({ key: "memory", label: "Memory", value: estimate(input.memoryBytes) });
  lines.push({ key: "chat", label: "This chat and tools", value: "the rest" });
  return lines;
}

/**
 * "Summarised 2 times, last 19 Oct. Details from before then are summaries now." (the arena's B
 * copy), or null when the chat was never summarised.
 */
export function summarisedLine(compactions: number, lastAt: string | null, options: { readonly timeZone?: string; readonly locale?: string } = {}): string | null {
  if (compactions <= 0) return null;
  const times = compactions === 1 ? "once" : `${compactions} times`;
  let when = "";
  if (lastAt !== null && Number.isFinite(Date.parse(lastAt))) {
    try {
      when = `, last ${new Intl.DateTimeFormat(options.locale ?? "en-GB", { day: "numeric", month: "short", ...(options.timeZone ? { timeZone: options.timeZone } : {}) }).format(Date.parse(lastAt))}`;
    } catch {
      when = "";
    }
  }
  return `Summarised ${times}${when}. Details from before then are summaries now.`;
}
