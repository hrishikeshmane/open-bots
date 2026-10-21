// "Describe a Bot" (docs/research/23-grok-marketplace.md §3(c), §5.5): the owner's description
// becomes ONE model turn on the server's text generation, the path its chat titles already take
// (T3's `textGenerationModelSelection`, which the launcher pins: claude-bots on a Haiku, or the
// fake agent on a dev launcher without --with-claude). The server has no generic text call, so the
// turn runs the room-host way: a throwaway project on a fresh folder, one Supervised chat, one
// message, every approval declined and every question turned down, the final reply read, then the
// chat, the project, the folder and the turn's transcripts removed. Never a Bot's own chat.
//
//   POST /v1/drafts {text}
//     `text`: what the owner wrote or pasted (12 to 20,000 characters, bot-kit describe.ts
//     describeTextProblem). The prompt is bot-kit's `describePrompt(text)`; the reply goes back as
//     the model wrote it, and bot-web turns it into a draft (`parseDescribeReply`) through the one
//     import pipeline. The text is never stored or logged: the folder `<state>/drafts/<id>/` (0700)
//     holds nothing and goes when the turn ends, with the turn's Claude transcripts and session
//     files, its Codex rollouts and the server's log of the chat (transcripts.mjs, by folder and
//     by the chat's own session ids), swept again later for what a closing session writes back.
//     → 200 { reply, model: { instanceId, model } }
//
// 400: no text, or too little (describeTextProblem's words); 413: more than 20,000 characters;
// 409: a draft is already being written (one at a time); 502: the model didn't answer (the run
// failed, took longer than 150 s, or gave no reply); 503: the launcher isn't connected to the
// server (or its session didn't open), or the server's text generation isn't set to an OpenBots instance.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { importKit } from "../kit.mjs";
import { BOTS_TEXT_INSTANCES, FAKE_MODEL_SELECTION, readT3Settings } from "../t3Settings.mjs";
import { ensureRoot, GuardError } from "./fsguard.mjs";
import { folderSpellings, removeBotTranscripts } from "./transcripts.mjs";

/** The phone's scopes for these routes (control/scopes.mjs): a draft runs a model turn on the computer's server, so it stays there. */
export const DRAFT_ROUTE_SCOPES = Object.freeze({
  "POST /v1/drafts": "admin",
});

/** How long the one turn may take before it is interrupted. */
export const DRAFT_TIMEOUT_MS = 150_000;
/** When a draft's transcripts are swept again: a Claude session the chat delete closes writes its transcript back within a second (QA-2 B2), the server's log later. */
export const DRAFT_RESWEEP_MS = Object.freeze([3_000, 15_000, 120_000]);
/** The draft chat's title (never shown: the chat is gone when the turn ends). */
const DRAFT_TITLE = "Describe a Bot";

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The model the draft runs on: the server's text generation selection (its settings.json), only on
 * an instance OpenBots hardens (claude-bots, codex-bots) or the dev launcher's fake agent. Throws a 503.
 */
export function draftModel(settings) {
  const selection = isRecord(settings) ? settings.textGenerationModelSelection : null;
  if (!isRecord(selection) || typeof selection.instanceId !== "string" || selection.instanceId === "" || typeof selection.model !== "string" || selection.model === "") {
    throw new GuardError(503, "The server's text generation isn't set yet. Restart OpenBots and try again.", "no_text_generation");
  }
  const instances = isRecord(settings.providerInstances) ? settings.providerInstances : {};
  const fake = selection.instanceId === FAKE_MODEL_SELECTION.instanceId && isRecord(instances[selection.instanceId]) && instances[selection.instanceId].driver === "acpRegistry";
  if (!BOTS_TEXT_INSTANCES.includes(selection.instanceId) && !fake) {
    throw new GuardError(503, `The server's text generation runs on "${selection.instanceId}", which OpenBots doesn't set up. Restart OpenBots and try again.`, "no_text_generation");
  }
  return { instanceId: selection.instanceId, model: selection.model };
}

/**
 * The ids a failed turn ran (the adapter's DraftTurnError `draft`, under the session's wrapping
 * `cause`s), or null: the failure came before any turn (the server session didn't open).
 */
function draftIdsOf(error) {
  const seen = new Set();
  for (let current = error; isRecord(current); current = current.cause) {
    if (seen.has(current)) break;
    seen.add(current);
    if (isRecord(current.draft)) {
      const { projectId = null, threadId = null, nativeIds = [] } = current.draft;
      return { projectId: typeof projectId === "string" ? projectId : null, threadId: typeof threadId === "string" ? threadId : null, nativeIds: Array.isArray(nativeIds) ? nativeIds.filter((id) => typeof id === "string") : [] };
    }
  }
  return null;
}

/** The draft's reason for a 502, short and plain (never a stack). */
const reasonOf = (error) => String(error?.message ?? error).replace(/\s+/g, " ").trim().slice(0, 200) || "no reason given";

/**
 * `connect(body)`: the launcher's T3 session (limits/t3.mjs t3Connector), or null (no T3 here).
 * `log(line)`: one line per draft (model, time, reply length; never the text).
 */
export function draftsRoutes({ paths, connect = null, readJson, timeoutMs = DRAFT_TIMEOUT_MS, resweepMs = DRAFT_RESWEEP_MS, schedule = (run, ms) => void setTimeout(run, ms).unref?.(), log = () => {}, loadDescribe = () => importKit("bot-kit/bots/describe") }) {
  let busy = false;
  const sweep = (folder, spellings, ids) => {
    return removeBotTranscripts(paths, `draft-${path.basename(folder)}`, {
      threadIds: ids.threadId === null ? [] : [ids.threadId],
      projectId: ids.projectId,
      knownSessions: new Set(ids.nativeIds),
      seatSpellings: spellings,
    });
  };
  return [
    [
      "POST",
      ["v1", "drafts"],
      async (request) => {
        const body = await readJson(request);
        if (!isRecord(body)) throw new GuardError(400, "a JSON object");
        const extra = Object.keys(body).filter((key) => key !== "text");
        if (extra.length > 0) throw new GuardError(400, `unknown field ${extra[0].slice(0, 40)}`);
        if (typeof body.text !== "string") throw new GuardError(400, "Describe the Bot you want first.");
        const kit = await loadDescribe();
        if (body.text.length > kit.DESCRIBE_MAX_CHARS) throw new GuardError(413, kit.describeTextProblem(body.text) ?? "That's too long; shorten it.", "too_long");
        const problem = kit.describeTextProblem(body.text);
        if (problem !== null) throw new GuardError(400, problem, "too_short");
        if (connect === null) throw new GuardError(503, "the launcher isn't connected to the server");
        const model = draftModel(readT3Settings(paths.t3SettingsFile));
        if (busy) throw new GuardError(409, "A draft is already being written.", "busy");
        busy = true;
        const started = Date.now();
        let folder = null;
        let spellings = [];
        let ids = { projectId: null, threadId: null, nativeIds: [] };
        try {
          const root = ensureRoot(paths.draftsDir);
          const fresh = path.join(root, crypto.randomBytes(9).toString("hex"));
          // Exclusive: a name that is taken is never this draft's to remove.
          fs.mkdirSync(fresh, { mode: 0o700 });
          folder = fresh;
          spellings = folderSpellings(folder);
          const prompt = kit.describePrompt(body.text);
          let result;
          try {
            result = await connect((session) => session.draftTurn({ workspaceRoot: folder, title: DRAFT_TITLE, model, prompt, timeoutMs }));
          } catch (error) {
            const ran = draftIdsOf(error);
            log(`draft: failed on ${model.instanceId}/${model.model} after ${Date.now() - started} ms: ${reasonOf(error)}`);
            if (ran === null) throw new GuardError(503, `the launcher couldn't reach the server: ${reasonOf(error)}`, "server_unreachable");
            ids = ran;
            throw new GuardError(502, `The model didn't answer: ${reasonOf(error)}.`, "no_answer");
          }
          ids = { projectId: result.projectId ?? null, threadId: result.threadId ?? null, nativeIds: Array.isArray(result.nativeIds) ? result.nativeIds : [] };
          const reply = typeof result.reply === "string" ? result.reply : "";
          log(`draft: ${model.instanceId}/${model.model}, ${Date.now() - started} ms, a reply of ${reply.length} characters`);
          return { reply, model };
        } finally {
          busy = false;
          if (folder !== null) {
            fs.rmSync(folder, { recursive: true, force: true });
            const first = sweep(folder, spellings, ids);
            if (first.kept.length > 0) log(`draft: left after a draft: ${first.kept.join("; ")}`);
            const done = { ...ids, nativeIds: [...ids.nativeIds] };
            for (const delay of resweepMs) {
              schedule(() => {
                const again = sweep(folder, spellings, done);
                if (again.kept.length > 0) log(`draft: left after a draft: ${again.kept.join("; ")}`);
              }, delay);
            }
          }
        }
      },
    ],
  ];
}
