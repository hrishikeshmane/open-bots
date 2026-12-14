// The pure halves the launcher shares with bot-web, loaded through kit.mjs (from the repo's
// TypeScript under Node's type stripping in a checkout, from the bundles in the release package):
// bot-kit `limits` (counts, ledger, decisions, words) and `routines/outcome` (reply markers:
// quiet, [ROUTINE_FAILURE], plan-limit notices). One implementation, so what the launcher enforces
// is what bot-web shows. Loaded on first use, so a launcher command that never touches limits
// never parses them.
import { importKit } from "../kit.mjs";

let limits = null;
let script = null;
let personaRefresh = null;
let clock = null;
let catchUp = null;
let fallback = null;

/** bot-kit/limits. */
export function loadLimitsKit() {
  limits ??= importKit("bot-kit/limits");
  return limits;
}

/** The adapter's script client (`withRoutinesSession`): the only way the launcher talks to T3's RPC. */
export function loadScriptClient() {
  script ??= importKit("t3-adapter/script");
  return script;
}

/** bot-kit/bots `planAgentsRefresh`: whether an untouched AGENTS.md is rewritten on ensure (control/personaRefresh.mjs). */
export function loadPersonaKit() {
  personaRefresh ??= importKit("bot-kit/bots/refresh");
  return personaRefresh;
}

/** bot-kit/routines/clock: a routine's wall time in its zone ⇄ the server's schedule, and the worker's `clockActions` (clock.mjs). */
export function loadClockKit() {
  clock ??= importKit("bot-kit/routines/clock");
  return clock;
}

/** bot-kit/routines/catchUp `catchUpsDue`: which missed routines "Catch up on start" runs once (service.mjs). */
export function loadCatchUpKit() {
  catchUp ??= importKit("bot-kit/routines/catchUp");
  return catchUp;
}

/** bot-kit/fallback `planFallback`, `shouldGoBack`, `signInKeyOf`…: the fallback switch (fallbackWorker.mjs). */
export function loadFallbackKit() {
  fallback ??= importKit("bot-kit/fallback");
  return fallback;
}
