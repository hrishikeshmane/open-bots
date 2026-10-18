/**
 * Bringing a Bot's AGENTS.md up to date with the OpenBots that runs it. Every line of AGENTS.md
 * is generated from bot.json (its persona and identity fields) plus the working rules every Bot
 * gets (`OPEN_BOTS_RULES`, and `CODEX_RULES` on Codex), so a new OpenBots with new rules leaves
 * old Bots on the old ones until their next save. The launcher's ensure runs `planAgentsRefresh`
 * for each Bot (control/personaRefresh.mjs) and rewrites the ones it may: only when the folder is
 * still exactly what OpenBots wrote (bot.json and AGENTS.md match the digests `BotState.generated`
 * recorded), so a hand edit, which the edit page reports as drift, is never overwritten.
 *
 * Pure (no I/O), and loaded by the launcher from source under Node's type stripping.
 */
import * as Result from "effect/Result";

import { BOT_SPEC_FILE, decodeBotSpecIssues, integrityOf, PERSONA_FILES } from "../domain/index.ts";
import { renderPersonaFiles } from "./persona.ts";

/** Why a Bot's AGENTS.md is left as it is. */
export type AgentsKeptReason =
  /** BotState records no digest for bot.json or AGENTS.md (made before digests, or by a script). */
  | "not-recorded"
  /** bot.json isn't the one OpenBots wrote (edited by hand, or a save that didn't finish). */
  | "spec-changed"
  /** AGENTS.md was edited by hand (drift: the edit page says so; a save asks first). */
  | "agents-edited"
  /** No bot.json or no AGENTS.md in the folder. */
  | "missing"
  /** bot.json no longer decodes as a BotSpec. */
  | "invalid-spec";

export type AgentsRefresh =
  | { readonly kind: "refresh"; readonly contents: string; readonly digest: string }
  | { readonly kind: "current" }
  | { readonly kind: "kept"; readonly reason: AgentsKeptReason };

/**
 * What to do with one Bot's AGENTS.md: `refresh` (the new contents and the digest to record),
 * `current` (already what bot.json renders to), or `kept` (and why). `driver` is the driver of
 * the Bot's provider instance, as for a save (`codex` puts the soul and identity inline).
 */
export function planAgentsRefresh(input: {
  readonly botJson: string | null;
  readonly agents: string | null;
  readonly generated: Readonly<Record<string, string>>;
  readonly driver: string | null;
}): AgentsRefresh {
  const specDigest = input.generated[BOT_SPEC_FILE];
  const agentsDigest = input.generated[PERSONA_FILES.rules];
  if (input.botJson === null || input.agents === null) return { kind: "kept", reason: "missing" };
  if (specDigest === undefined || agentsDigest === undefined) return { kind: "kept", reason: "not-recorded" };
  if (integrityOf(input.botJson) !== specDigest) return { kind: "kept", reason: "spec-changed" };
  if (integrityOf(input.agents) !== agentsDigest) return { kind: "kept", reason: "agents-edited" };
  let json: unknown;
  try {
    json = JSON.parse(input.botJson);
  } catch {
    return { kind: "kept", reason: "invalid-spec" };
  }
  const decoded = decodeBotSpecIssues(json);
  if (!Result.isSuccess(decoded)) return { kind: "kept", reason: "invalid-spec" };
  const contents = renderPersonaFiles(decoded.success, { driver: input.driver })[PERSONA_FILES.rules];
  if (contents === undefined || contents === input.agents) return { kind: "current" };
  return { kind: "refresh", contents, digest: integrityOf(contents) };
}
