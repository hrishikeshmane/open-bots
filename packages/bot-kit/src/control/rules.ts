/** Saved approval rules ("Always allow", docs/hld/saved-rules.md), a person's Allow of an edit, and "Allow edits this session". */
import type { AllowEditAnswer } from "@open-bots/t3-adapter/types";

import { revealText } from "../bots/hidden.ts";
import { record, text } from "./shape.ts";
import type { ControlResult, Transport } from "./transport.ts";

export interface RuleCardRef {
  readonly threadId: string;
  readonly requestId: string;
}

/** One saved approval rule (launcher rules.mjs): exact, narrow, from one card. */
export interface SavedRule {
  readonly id: string;
  /** "edit", "command", "web-host" or "destination" (docs/hld/saved-rules.md). */
  readonly kind: string;
  /** The exact bytes it matches, e.g. `{ path: "/…/notes/plan.md" }`: shown verbatim, never summarized. */
  readonly match: Readonly<Record<string, string | number>>;
  /** A destination rule's line as its card showed it ("mcp__connectors__slack_chat_post_message → #team-ops"); its match is only a salted id. */
  readonly label: string | null;
  readonly createdAt: string;
  readonly origin: RuleCardRef;
  readonly uses: number;
  readonly lastUsedAt: string | null;
  readonly suspended: { readonly at: string; readonly reason: string } | null;
}

export interface BotRulesView {
  readonly status: "ok" | "broken";
  readonly problem: string | null;
  readonly rules: ReadonlyArray<SavedRule>;
}

/** Most uses one rule gets in any 24 hours where the body or URL is unmatched (destination sends; web-host fetches in routines): the launcher's ruleDestination.mjs RULE_DAILY_CAP. Past it the card asks. */
export const RULE_DAILY_CAP = 20;

export interface RuleOffer {
  readonly offered: boolean;
  readonly kind: string | null;
  /** e.g. "Edit notes/plan.md". */
  readonly summary: string | null;
  /** The exact bytes the rule would match (an edit rule: the file's absolute path): shown verbatim. */
  readonly exact: string | null;
  /**
   * The card can't be answered any more (its session ended, or T3 closed it with nobody's answer: a
   * Stop, a restart): the offer is "Allow next time" (the rule only, nothing is answered).
   */
  readonly next: boolean;
  /** An "Allow next time" whose rule is already saved (and active): the card says so instead of offering it. */
  readonly saved: boolean;
  /** A web card's tool as Claude's own record names it ("WebFetch", "WebSearch"; T3 shows both alike), else null. */
  readonly tool: string | null;
  /** Why this tool and place never get a rule (a channel, a DM, an outside address…), for the card to say; null otherwise. */
  readonly note: string | null;
  /** Why not, when not offered. */
  readonly reason: string | null;
  /** An edit card's file is really here: a link leads its path somewhere else than it reads. Null when it reads as it is. */
  readonly leadsTo?: string | null;
}

/** Who closed a card, when the launcher knows: the away decliner, a saved rule, `openbots answer`. */
export type CardCloser = "away" | "rule" | "terminal";

export interface RuleUse {
  readonly ruleId: string;
  readonly requestId: string;
  readonly summary: string | null;
  readonly at: string | null;
}

/**
 * A rule's exact bytes for display: hidden characters (bidi controls, zero-width, tags) spelled out
 * as ⟦U+202E⟧, and every control character (C0, DEL, C1) too, so what is shown is never reordered
 * or hidden from what is matched (step 2 review).
 */
export function visibleRuleBytes(text: string): string {
  return revealText(text).replace(/[\u0000-\u001f\u007f-\u009f]/g, (char) => `⟦U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟧`);
}

/** A launcher rule as bot-web keeps it (anything malformed is dropped). */
export function normalizeSavedRule(raw: unknown): ReadonlyArray<SavedRule> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return [];
  const rule = raw as Record<string, unknown>;
  const origin = (rule.origin ?? {}) as Record<string, unknown>;
  const match = rule.match !== null && typeof rule.match === "object" && !Array.isArray(rule.match) ? (rule.match as Record<string, unknown>) : null;
  if (typeof rule.id !== "string" || typeof rule.kind !== "string" || match === null || typeof origin.threadId !== "string" || typeof origin.requestId !== "string") return [];
  const suspended = rule.suspended !== null && typeof rule.suspended === "object" ? (rule.suspended as Record<string, unknown>) : null;
  return [
    {
      id: rule.id,
      kind: rule.kind,
      match: Object.fromEntries(Object.entries(match).filter((entry): entry is [string, string | number] => typeof entry[1] === "string" || typeof entry[1] === "number")),
      label: typeof rule.label === "string" ? rule.label : null,
      createdAt: typeof rule.createdAt === "string" ? rule.createdAt : "",
      origin: { threadId: origin.threadId, requestId: origin.requestId },
      uses: typeof rule.uses === "number" ? rule.uses : 0,
      lastUsedAt: typeof rule.lastUsedAt === "string" ? rule.lastUsedAt : null,
      suspended: suspended !== null && typeof suspended.at === "string" && typeof suspended.reason === "string" ? { at: suspended.at, reason: suspended.reason } : null,
    },
  ];
}

/** What a person reads when the launcher that runs is older than the app it serves. */
export const OLDER_LAUNCHER = "OpenBots was updated, but the version before is still running, so nothing was allowed. Restart OpenBots on your computer, then try again.";

const nameOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);
const inTheWay = (raw: unknown): { readonly command: string | null; readonly threadId: string | null } => ({ command: nameOrNull(record(raw).command), threadId: nameOrNull(record(raw).threadId) });

/** The launcher's answer to an Allow (its handAllows.mjs states) as the adapter reads it. */
export function allowEditAnswer(raw: unknown): AllowEditAnswer {
  const value = record(raw);
  switch (value.state) {
    case "sent":
      return { state: "sent", session: value.session === true };
    case "waiting":
      return { state: "waiting", command: value.command === null || value.command === undefined ? null : inTheWay(value.command) };
    case "changed":
      return { state: "changed", place: nameOrNull(value.place) };
    case "direct":
      return { state: "direct" };
    case "gone":
      return /not a chat of this Bot/.test(nameOrNull(value.reason) ?? "") ? { state: "refused", why: "OpenBots doesn't know this chat's folder, so nothing was allowed. Reload the page, then try again." } : { state: "gone" };
    case "unavailable":
      return { state: "refused", why: "OpenBots can't read this chat right now, so nothing was allowed. Try again in a moment." };
    case "failed":
      return { state: "refused", why: "The server refused it, so nothing was allowed. Try again." };
    default:
      return { state: "unknown" };
  }
}

/** "Allow edits this session" in one chat, as the launcher keeps it. */
export interface EditGrantState {
  /** Since when it holds, or null. */
  readonly grantedAt: string | null;
  /** The edits it allowed by itself: request id to files. */
  readonly allowed: Readonly<Record<string, ReadonlyArray<string>>>;
  /** Its cards that wait for a command to end: request id to what runs (nulls when not known). */
  readonly waiting: Readonly<Record<string, { readonly command: string | null; readonly threadId: string | null }>>;
}

export const editGrantPath = (botId: string, threadId: string): string => `/v1/bots/${encodeURIComponent(botId)}/edit-grant?thread=${encodeURIComponent(threadId)}`;

export function normalizeEditGrant(raw: unknown): EditGrantState {
  const value = record(raw);
  return {
    grantedAt: nameOrNull(record(value.granted).at),
    allowed: Object.fromEntries(Object.entries(record(value.allowed)).map(([requestId, files]) => [requestId, Array.isArray(files) ? files.filter((file): file is string => typeof file === "string") : []])),
    waiting: Object.fromEntries(Object.entries(record(value.waiting)).map(([requestId, command]) => [requestId, inTheWay(command)])),
  };
}

/** The control client's calls for this area (`makeControlClient` composes them). */
export function rulesCalls({ call, mapped }: Transport) {
  return {
    /**
     * A person's Allow of a Claude Bot's edit: the launcher sends it once no command runs in the
     * Bot's folder, and waits at most `waitMs` before it says what is in the way (then: ask again).
     * An answer that never came, or can't be read, is `unknown`: it may have been allowed.
     */
    allowEdit: async (botId: string, card: RuleCardRef, input: { readonly place: string | null; readonly session: boolean; readonly waitMs: number }, signal?: AbortSignal): Promise<AllowEditAnswer> => {
      const result = await call("POST", `/v1/bots/${encodeURIComponent(botId)}/allow-edit`, { json: { ...card, ...input } }, {}, signal);
      if (result.ok) return allowEditAnswer(result.value);
      if (result.status === 404) return { state: "refused", why: OLDER_LAUNCHER };
      return result.status === 0 || result.status >= 500 ? { state: "unknown" } : { state: "refused", why: result.error };
    },
    /** "Allow edits this session" in one chat, which the launcher keeps: whether it holds, and what it allowed. */
    editGrant: async (botId: string, threadId: string): Promise<ControlResult<EditGrantState>> => mapped(call("GET", editGrantPath(botId, threadId)), normalizeEditGrant),
    /** Takes it back: later edits of that chat ask again. */
    revokeEditGrant: async (botId: string, threadId: string): Promise<ControlResult<null>> => mapped(call("DELETE", editGrantPath(botId, threadId)), () => null),
    /**
     * Saved approval rules ("Always allow", docs/hld/saved-rules.md). The launcher makes a rule
     * only from a card it reads from T3 itself: these calls name the card, never the rule.
     */
    rules: {
      /** The Bot's rules for its Rules page; `status: "broken"` (with `problem`) answers nothing. */
      list: async (botId: string): Promise<ControlResult<BotRulesView>> => {
        const result = await call("GET", `/v1/bots/${encodeURIComponent(botId)}/rules`);
        if (!result.ok) return result;
        const value = record(result.value);
        return { ok: true, value: { status: value.status === "ok" ? "ok" : "broken", problem: typeof value.problem === "string" ? value.problem : null, rules: (Array.isArray(value.rules) ? value.rules : []).flatMap((rule) => normalizeSavedRule(rule)) } };
      },
      /** May this card be "Always allow"? */
      check: async (botId: string, card: RuleCardRef): Promise<ControlResult<RuleOffer>> => {
        const result = await call("POST", `/v1/bots/${encodeURIComponent(botId)}/rules/check`, { json: card });
        if (!result.ok) return result;
        const value = record(result.value);
        return { ok: true, value: { offered: value.offered === true && typeof value.exact === "string", kind: typeof value.kind === "string" ? value.kind : null, summary: typeof value.summary === "string" ? value.summary : null, exact: typeof value.exact === "string" ? value.exact : null, next: value.next === true, saved: value.next === true && value.saved === true, tool: typeof value.tool === "string" ? value.tool : null, note: typeof value.note === "string" ? value.note : null, reason: typeof value.reason === "string" ? value.reason : null, ...(typeof value.leadsTo === "string" ? { leadsTo: value.leadsTo } : {}) } };
      },
      /**
       * "Always allow": the rule from the card, and Allow once for the card. `exact`: the bytes the
       * card showed (the offer's `exact`); the launcher refuses unless they are the rule's now.
       * `nextTime`: "Allow next time" on a card whose session ended (the offer's `next`): the rule only.
       * `place` (an edit; as `allowEdit`'s): its Allow once waits for a command to end too, and
       * `allowed` says how that went; unless it was sent, the caller goes on with `allowEdit`.
       */
      create: async (botId: string, card: RuleCardRef, exact: string, options: { readonly nextTime?: boolean; readonly place?: string | null } = {}): Promise<ControlResult<{ readonly rule: SavedRule | null; readonly answered: boolean; readonly summary: string | null; readonly allowed: AllowEditAnswer | null }>> => {
        const result = await call("POST", `/v1/bots/${encodeURIComponent(botId)}/rules`, { json: { ...card, exact, ...(options.nextTime ? { nextTime: true } : {}), ...(options.place === undefined ? {} : { place: options.place }) } });
        if (!result.ok) return result;
        const value = record(result.value);
        return { ok: true, value: { rule: normalizeSavedRule(value.rule)[0] ?? null, answered: value.answered === true, summary: typeof value.summary === "string" ? value.summary : null, allowed: value.allowed === undefined ? null : allowEditAnswer(value.allowed) } };
      },
      revoke: async (botId: string, ruleId: string): Promise<ControlResult<null>> => {
        const result = await call("DELETE", `/v1/bots/${encodeURIComponent(botId)}/rules/${encodeURIComponent(ruleId)}`);
        return result.ok ? { ok: true, value: null } : result;
      },
      /** The user's Deny lost the race to the rule (`deny-race`), or the user pauses it. */
      suspend: async (botId: string, ruleId: string, input: { readonly reason: "deny-race" | "paused"; readonly requestId?: string }): Promise<ControlResult<null>> => {
        const result = await call("POST", `/v1/bots/${encodeURIComponent(botId)}/rules/${encodeURIComponent(ruleId)}/suspend`, { json: input });
        return result.ok ? { ok: true, value: null } : result;
      },
      resume: async (botId: string, ruleId: string): Promise<ControlResult<null>> => {
        const result = await call("POST", `/v1/bots/${encodeURIComponent(botId)}/rules/${encodeURIComponent(ruleId)}/resume`, { json: {} });
        return result.ok ? { ok: true, value: null } : result;
      },
      /** The cards rules allowed in a thread: the feed's "Allowed by rule". */
      uses: async (botId: string, threadId: string): Promise<ControlResult<ReadonlyArray<RuleUse>>> => {
        const result = await call("GET", `/v1/bots/${encodeURIComponent(botId)}/rules/uses?thread=${encodeURIComponent(threadId)}`);
        if (!result.ok) return result;
        const uses = record(result.value).uses;
        return {
          ok: true,
          value: (Array.isArray(uses) ? uses : []).flatMap((use) => {
            const entry = record(use);
            return typeof entry.ruleId === "string" && typeof entry.requestId === "string"
              ? [{ ruleId: entry.ruleId, requestId: entry.requestId, summary: typeof entry.summary === "string" ? entry.summary : null, at: typeof entry.at === "string" ? entry.at : null }]
              : [];
          }),
        };
      },
      /** Who closed each card of a thread, when the launcher knows (closers.mjs): the feed's "Declined while you were away". */
      closers: async (botId: string, threadId: string): Promise<ControlResult<Readonly<Record<string, CardCloser>>>> => {
        const result = await call("GET", `/v1/bots/${encodeURIComponent(botId)}/rules/closers?thread=${encodeURIComponent(threadId)}`);
        if (!result.ok) return result;
        const closers: Record<string, CardCloser> = {};
        for (const [requestId, closer] of Object.entries(record(record(result.value).closers))) if (closer === "away" || closer === "rule" || closer === "terminal") closers[requestId] = closer;
        return { ok: true, value: closers };
      },
      /** Claims a card: the user has it on screen (`user`, always granted), or a tab's edit grant would answer it (`grant`). */
      claim: async (card: RuleCardRef, owner: "user" | "grant"): Promise<ControlResult<{ readonly claimed: boolean; readonly holder: string | null }>> => {
        const result = await call("POST", "/v1/rules/claims", { json: { ...card, owner } });
        if (!result.ok) return result;
        const value = record(result.value);
        return { ok: true, value: { claimed: value.claimed === true, holder: typeof value.holder === "string" ? value.holder : null } };
      },
      release: async (card: RuleCardRef, owner: "user" | "grant"): Promise<ControlResult<null>> => {
        const result = await call("DELETE", "/v1/rules/claims", { json: { ...card, owner } });
        return result.ok ? { ok: true, value: null } : result;
      },
    },
  };
}
