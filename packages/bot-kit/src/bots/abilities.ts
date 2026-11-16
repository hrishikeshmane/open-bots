/**
 * What a Bot was given beyond its apps, as Bot settings says it (Routines, Helpers, Pages, Skills).
 * Routines, helpers and Pages are T3 tool groups the launcher's T3 guard opens to Claude Bots only
 * (docs/design/t3-tools-for-bots.md §6); the Bot's permission level then decides whether each
 * call runs or asks (permissions PERMISSION_TABLE). No Bot runs skills: the launcher denies the
 * Skill tool to every Claude Bot and turns Codex's skills off. There is no per-Bot switch for any
 * of them, so the words say what decides instead. Pure.
 */
import { PERMISSION_LEVEL_COPY, PERMISSION_LEVELS, permissionVerdict, type ActionClass, type PermissionLevel } from "../permissions/index.ts";

export const BOT_ABILITIES = ["routines", "helpers", "pages", "skills"] as const;
export type BotAbility = (typeof BOT_ABILITIES)[number];

export type AbilityState =
  /** Open to this Bot. `verdict`: whether a call runs without a card at its level (null while the level isn't read). */
  | { readonly kind: "on"; readonly verdict: "run" | "ask" | null }
  /** Closed: only Claude Bots get it (`provider`), the guard isn't ready on this computer (`guard`), or no Bot gets it (`never`). */
  | { readonly kind: "off"; readonly why: "provider" | "guard" | "never" }
  /** Not known yet: the Bot's provider or the launcher's answer isn't read. */
  | { readonly kind: "unknown" };

/** The guard's action class for each tool group (t3Guard/routines.mjs, helpers.mjs, pages.mjs). */
const ACTIONS: Readonly<Record<Exclude<BotAbility, "skills">, ActionClass>> = { routines: "routine-save", helpers: "helper", pages: "page" };

/** The heading, what it is (with the guard's own limits), and the act a verdict is about. */
export const ABILITY_COPY: Readonly<Record<BotAbility, { readonly heading: string; readonly does: string; readonly act: string }>> = {
  routines: {
    heading: "Save routines",
    does: "When you ask in its chat, it saves a routine of its own: at most 10, none more often than every 15 minutes. Its routines can't start helpers or make Pages.",
    act: "Saving or changing one of its routines",
  },
  helpers: {
    heading: "Start helpers",
    does: "Hands long or parallel work to helpers. They work in its folder, on its model and at its level: at most 3 at once and 24 a day.",
    act: "Starting a helper",
  },
  pages: {
    heading: "Show Pages",
    does: "Makes reports and dashboards as Pages in its chat. A Page opens in a new tab with no network.",
    act: "Showing a Page",
  },
  skills: {
    heading: "Use skills",
    does: "No Bot runs skills. A skill can let a Bot run tools without asking you, so OpenBots keeps skills off for every Bot.",
    act: "Using a skill",
  },
};

/** Where this Bot stands on one ability. `claude`: it runs on the Claude Bots provider (null: not read). `guard`: the launcher's T3 guard (null: not read). */
export function abilityState(ability: BotAbility, input: { readonly claude: boolean | null; readonly guard: "ok" | "missing" | null; readonly level: PermissionLevel | null }): AbilityState {
  if (ability === "skills") return { kind: "off", why: "never" };
  if (input.claude === null) return { kind: "unknown" };
  if (!input.claude) return { kind: "off", why: "provider" };
  if (input.guard === null) return { kind: "unknown" };
  if (input.guard === "missing") return { kind: "off", why: "guard" };
  return { kind: "on", verdict: input.level === null ? null : permissionVerdict(input.level, ACTIONS[ability]) };
}

export interface AbilityLine {
  /** The word at the row's end: "Without asking", "Asks first", "On", "Off", or null while unknown. */
  readonly status: string | null;
  /** What decides it, or null when the description says enough. */
  readonly detail: string | null;
  /** The detail ends where the level is changed (Bot settings › Permissions). */
  readonly levelDecides: boolean;
}

/** The row's end word and the line under it, for one Bot. */
export function abilityLine(ability: BotAbility, state: AbilityState, level: PermissionLevel | null): AbilityLine {
  const copy = ABILITY_COPY[ability];
  switch (state.kind) {
    case "unknown":
      return { status: null, detail: null, levelDecides: false };
    case "off":
      if (state.why === "never") return { status: "Off", detail: null, levelDecides: false };
      return state.why === "provider"
        ? { status: "Off", detail: `Only Claude Bots can ${lower(copy.heading)}.`, levelDecides: false }
        : { status: "Off", detail: "Off on this computer right now: OpenBots couldn't set up the check that keeps it to this Bot's own folder. Restart OpenBots to try again.", levelDecides: false };
    case "on": {
      if (ability !== "skills" && PERMISSION_LEVELS.every((each) => permissionVerdict(each, ACTIONS[ability]) === "run")) {
        return { status: "Without asking", detail: `${copy.act} runs without asking at every level: it changes only its own chat.`, levelDecides: false };
      }
      if (state.verdict === null || level === null) return { status: "On", detail: `Its permission level decides whether ${lower(copy.act)} asks you first.`, levelDecides: true };
      const name = PERMISSION_LEVEL_COPY[level].line;
      return state.verdict === "run"
        ? { status: "Without asking", detail: `${copy.act} runs without asking at its level, ${name}.`, levelDecides: true }
        : { status: "Asks first", detail: `${copy.act} asks you on a card first at its level, ${name}.`, levelDecides: true };
    }
  }
}

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
