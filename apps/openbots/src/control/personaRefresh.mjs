// Bringing each Bot's AGENTS.md up to date with the OpenBots that runs it, on ensure.
//
// Every line of AGENTS.md is generated from bot.json plus the working rules every Bot gets, so
// a new OpenBots with new rules (say, a new line on saving routines) leaves old Bots on the
// old ones until their next save. Here, for every Bot with a stored state, AGENTS.md is rewritten
// from bot.json when, and only when, the folder is still exactly what OpenBots wrote: bot.json
// and AGENTS.md match the digests `BotState.generated` recorded (bot-kit `planAgentsRefresh`), and
// the fresh render differs. A hand edit (drift, which the edit page reports) is never touched.
// Claude and Codex Bots alike: Codex reads AGENTS.md too (its own form, by the instance's driver).
//
// The write: AGENTS.md by fsguard's temp file + rename (no symlink followed, a hard-linked file
// refused, its mode kept), right after bot.json and AGENTS.md are read again and still match.
// The temp file is made outside the Bot folder, in a launcher dir the Bot can't see
// (`botFolderTempDirs`): in the folder, a command the Bot already runs could change it or hold
// it open before the rename and so choose what AGENTS.md says. Read back after the rename; only
// a file that holds what was written gets the state's digest (else it is reported), with the
// revision the state was read at (If-Match), once more on a 412 when the digest it holds is
// still the old one. Each refreshed Bot's threads then get their sessions
// restarted when quiet (`sessionRestarts.mjs`, the RC-02 machinery), so the next turn reads it.
//
// The only place the launcher writes AGENTS.md. Its other writes in Bot folders: creating and
// deleting one, `.mcp.json`'s `connectors` entry (bots.mjs), the root `.claude/settings.json`
// Read denies (botFolderSettings.mjs), memory files (memory.mjs).
import * as fs from "node:fs";
import * as path from "node:path";

import { CODEX_BOTS_INSTANCE_ID } from "./botState.mjs";
import { botFolderPaths, botFolderTempDirs, getBotState, putBotState } from "./bots.mjs";
import { GuardError, readManaged, writeManaged } from "./fsguard.mjs";
import { storedThreadIds } from "./transcripts.mjs";

const AGENTS_FILE = "AGENTS.md";
const SPEC_FILE = "bot.json";
/** Larger than any bot.json or AGENTS.md OpenBots writes (a spec is capped well below). */
const MAX_FILE_BYTES = 1024 * 1024;

/** The persona driver of a Bot's provider instance, as a save renders it (Codex reads only AGENTS.md). */
export const personaDriverOf = (instanceId) => (instanceId === CODEX_BOTS_INSTANCE_ID ? "codex" : "claudeAgent");

const readText = (root, segments) => readManaged(root, segments, { maxBytes: MAX_FILE_BYTES, singleLink: true })?.toString("utf8") ?? null;

const fileMode = (file) => {
  try {
    return fs.lstatSync(file).mode & 0o666;
  } catch {
    return 0o644;
  }
};

/**
 * One pass over every Bot: `{ refreshed: [{ botId, projectId, threadIds }], kept: [{ botId,
 * reason }], failed: [{ botId, error }] }`. `kit` is bot-kit `bots/refresh.ts` (`planAgentsRefresh`).
 * Never throws for one Bot.
 */
export function refreshAgentsFiles(paths, options) {
  const steps = refreshSteps(paths, options);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/**
 * The same pass for the launcher, whose one thread answers everything: given back after every few
 * Bots. Each Bot is read, planned, read again and written in one turn, as in one go.
 */
export async function refreshAgentsFilesInTurns(paths, { perTurn = 6, ...options }) {
  const steps = refreshSteps(paths, options);
  let step = steps.next();
  for (let count = 1; !step.done; count += 1) {
    if (count % perTurn === 0) await new Promise((resolve) => setImmediate(resolve));
    step = steps.next();
  }
  return step.value;
}

/** The pass: it pauses (yields) before each Bot. */
function* refreshSteps(paths, { kit, now = () => new Date().toISOString() }) {
  const root = path.resolve(paths.projectsDir);
  const refreshed = [];
  const kept = [];
  const failed = [];
  for (const folder of botFolderPaths(paths)) {
    yield;
    const botId = path.basename(folder);
    try {
      let stored;
      try {
        stored = getBotState(paths, botId);
      } catch (error) {
        if (error instanceof GuardError && error.status === 404) continue; // no state: not a Bot OpenBots saved
        throw error;
      }
      const state = stored.body;
      const revision = stored.headers.etag;
      const generated = state.generated ?? {};
      const read = () => ({ botJson: readText(root, [botId, SPEC_FILE]), agents: readText(root, [botId, AGENTS_FILE]) });
      const before = read();
      const plan = kit.planAgentsRefresh({ ...before, generated, driver: personaDriverOf(state.providerInstanceId) });
      if (plan.kind === "current") continue;
      if (plan.kind === "kept") {
        kept.push({ botId, reason: plan.reason });
        continue;
      }
      // Right before writing: nothing changed since the plan (a save in between wins).
      const again = read();
      if (again.botJson !== before.botJson || again.agents !== before.agents) {
        kept.push({ botId, reason: "changed-meanwhile" });
        continue;
      }
      // Read back after the rename (`verify`): a file that doesn't hold what was written gets no digest (a failure, reported).
      writeManaged(root, [botId, AGENTS_FILE], Buffer.from(plan.contents, "utf8"), {
        mode: fileMode(path.join(root, botId, AGENTS_FILE)),
        tempDirs: botFolderTempDirs(paths),
        verify: true,
      });
      recordDigest(paths, botId, { state, revision }, generated[AGENTS_FILE], plan.digest, now);
      refreshed.push({ botId, projectId: typeof state.projectId === "string" ? state.projectId : null, threadIds: storedThreadIds(state) });
    } catch (error) {
      failed.push({ botId, error: error?.message ?? String(error) });
    }
  }
  return { refreshed, kept, failed };
}

/** The state's AGENTS.md digest, over the revision it was read at; once more after a 412 when it still holds the old one. */
function recordDigest(paths, botId, read, oldDigest, digest, now) {
  const write = ({ state, revision }) =>
    putBotState(paths, botId, { ...state, generated: { ...(state.generated ?? {}), [AGENTS_FILE]: digest }, updatedAt: now() }, { ifMatch: revision });
  try {
    write(read);
  } catch (error) {
    if (!(error instanceof GuardError) || error.status !== 412) throw error;
    const current = getBotState(paths, botId);
    // Someone else recorded another digest meanwhile (a save): theirs stands.
    if ((current.body.generated ?? {})[AGENTS_FILE] !== oldDigest) return;
    write({ state: current.body, revision: current.headers.etag });
  }
}
