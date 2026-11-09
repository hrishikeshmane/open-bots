/**
 * The one safety line every chat header carries (docs/design/simplify-v04.md change 3, §6 row 5):
 * "Asks first · No apps", "Asks first · 2 rules · Gmail · Slack", "Asks first · edits allowed this
 * session · No apps". One vocabulary everywhere: "Asks first" as the short label, "asks before it
 * acts" in sentences; "Supervised" is T3's name for the mode and never shows. Pure.
 *
 * It never claims more than is true (design review of M1). With the Bot's permission level known,
 * the mode part is that level's words (PERMISSION_LEVEL_COPY) and the sentence adds what else runs
 * without asking. Without it, a Bot asks before it changes or sends anything, except what its
 * saved rules allow and the edits you allowed for this session; reading
 * (a read-only command, a file read) runs without a card, so the sentence says "changes or sends".
 * A raw chat's line states its mode with T3's descriptions (apps/web/src/components/chat/
 * runtimeModeConfig.ts), so one in another mode says so in the same slot.
 */

import { PERMISSION_LEVEL_COPY, type PermissionLevel } from "../permissions/index.ts";

/** The short label (headers, template cards). */
export const ASKS_FIRST = "Asks first";
/** The same promise in a sentence ("It asks before it acts."). */
export const ASKS_BEFORE_IT_ACTS = "asks before it acts";
/** The edits grant's part of the line (adapter `editGrants`: "Allow edits this session"). */
export const EDITS_ALLOWED_THIS_SESSION = "edits allowed this session";

const MODES: Readonly<Record<string, { readonly label: string; readonly description: string }>> = {
  "approval-required": { label: ASKS_FIRST, description: "Asks before commands and file changes." },
  "auto-accept-edits": { label: "Auto-accept edits", description: "Auto-approves edits, asks before other actions." },
  auto: { label: "Auto", description: "Supported providers approve routine actions; others still ask." },
  "full-access": { label: "Full access", description: "Allows commands and edits without asking." },
};

/** What the Bot can reach, as `useBotAccess` gives it (bot-kit connectors `botAccess`); null until known. */
export interface SafetyLineAccess {
  readonly state: "none" | "apps" | "paused";
  /** "No apps", "Gmail · Slack +2", "Apps paused". */
  readonly compact: string;
  /** "Can access: Gmail (reads freely; asks before changing or sending)", "No apps", … */
  readonly line: string;
}

export interface SafetyLine {
  /** "Asks first · 2 rules · No apps": always starts with the mode, never dropped for room. */
  readonly label: string;
  /** The mode part alone ("Asks first"). */
  readonly mode: string;
  /** "2 rules", "1 rule", or null without saved rules. */
  readonly rules: string | null;
  /** The apps part ("No apps", "Gmail · Slack"), or null while unknown (a raw chat has none). */
  readonly apps: string | null;
  /** The tooltip and accessible description: what asking first covers, its exceptions, what it can reach. */
  readonly description: string;
  /** The description under a shown label: without an apps sentence the label already says ("No apps"). */
  readonly detail: string;
  /** True only when the chat really asks first (approval-required). */
  readonly asksFirst: boolean;
  /** "warning" for a mode that doesn't ask, "paused" while the Bot's apps are paused. */
  readonly tone: "default" | "paused" | "warning";
  /** Where a tap leads: its Rules while it has some (what acts without asking), else its Apps; a raw chat has none. */
  readonly opens: "rules" | "apps" | null;
}

const sentence = (text: string) => (/[.)]$/.test(text) ? text : `${text}.`);

/** "except what 2 saved rules allow and the edits you allowed this session", or "". */
function exceptions(rules: number, edits: boolean): string {
  const parts = [...(rules > 0 ? [`what ${rules} saved ${rules === 1 ? "rule allows" : "rules allow"}`] : []), ...(edits ? ["the edits you allowed this session"] : [])];
  return parts.length === 0 ? "" : `, except ${parts.join(" and ")}`;
}

/** " Also without asking: what 2 saved rules allow and the edits you allowed this session.", or "". */
function alsoAllowed(rules: number, edits: boolean): string {
  const parts = [...(rules > 0 ? [`what ${rules} saved ${rules === 1 ? "rule allows" : "rules allow"}`] : []), ...(edits ? ["the edits you allowed this session"] : [])];
  return parts.length === 0 ? "" : ` Also without asking: ${parts.join(" and ")}.`;
}

/**
 * The header's line for a chat. A Bot's (`bot`) says what it asks before, its exceptions (saved
 * rules that answer for it, the session's edits grant) and what it can reach. A raw chat's states
 * its mode. Honest about the mode either way: a Bot's chat is held at approval-required, but while it
 * isn't, it says so.
 */
export function chatSafetyLine(input: {
  readonly runtimeMode: string;
  readonly bot: boolean;
  readonly access: SafetyLineAccess | null;
  /** Active saved rules (Always allow, Allow next time, handoff pairs): not suspended, from a readable store. */
  readonly rules?: number;
  /** "Allow edits this session" holds for this chat's session. */
  readonly editsThisSession?: boolean;
  /**
   * The Bot's permission level (Settings › Permissions), when the launcher said: the mode part says
   * it ("Asks for important things") and the sentence what runs without asking. Unknown: "Asks first".
   */
  readonly level?: PermissionLevel | null;
}): SafetyLine {
  const known = MODES[input.runtimeMode];
  const asksFirst = input.runtimeMode === "approval-required";
  const rules = input.bot && asksFirst ? Math.max(0, input.rules ?? 0) : 0;
  const edits = input.bot && asksFirst && input.editsThisSession === true;
  const access = input.bot ? input.access : null;
  const level = input.bot && asksFirst && input.level ? PERMISSION_LEVEL_COPY[input.level] : null;
  const mode = level?.line ?? known?.label ?? input.runtimeMode;
  const rulesPart = rules > 0 ? `${rules} ${rules === 1 ? "rule" : "rules"}` : null;
  const apps = access?.compact ?? null;
  const parts = [mode, ...(rulesPart ? [rulesPart] : []), ...(edits ? [EDITS_ALLOWED_THIS_SESSION] : []), ...(apps ? [apps] : [])];
  const base =
    level !== null
      ? `${level.summary}${alsoAllowed(rules, edits)}`
      : input.bot && asksFirst
        ? `Asks before it changes or sends anything${exceptions(rules, edits)}.`
        : (known?.description ?? "Its approval mode is one OpenBots doesn't know.");
  return {
    label: parts.join(" · "),
    mode,
    rules: rulesPart,
    apps,
    description: access === null ? base : `${base} ${sentence(access.line)}`,
    detail: access === null || access.line === access.compact ? base : `${base} ${sentence(access.line)}`,
    asksFirst,
    tone: !asksFirst ? "warning" : access?.state === "paused" ? "paused" : "default",
    opens: !input.bot ? null : rules > 0 ? "rules" : "apps",
  };
}
