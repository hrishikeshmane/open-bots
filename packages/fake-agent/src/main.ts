#!/usr/bin/env node
/**
 * open-bots fake agent: a tiny ACP (Agent Client Protocol) agent over stdio.
 *
 * The isolated dev T3 server registers it as an `acpRegistry` provider
 * instance with `source: "local"` (apps/openbots/src/t3Settings.mjs), so every
 * turn runs through T3's real orchestration, streaming and approval paths
 * without calling any model. Modeled on T3's own test fixture
 * (vendor/t3code/apps/server/scripts/acp-mock-agent.ts).
 *
 * Each prompt picks a step script (src/script/select.ts) that the engine
 * (src/script/engine.ts) plays against T3. Format and catalogue: README.md.
 *
 * Env:
 *   OPEN_BOTS_FAKE_CHUNK_DELAY_MS   delay between streamed chunks (default 35)
 *   OPEN_BOTS_FAKE_DEFAULT_SCRIPT   script to run for plain prompts (default: echo)
 *   OPEN_BOTS_FAKE_SCRIPT_DIR       extra script directories (path-delimited)
 *   OPEN_BOTS_FAKE_TRACE_DIR        write every ACP message in and out to
 *                                   <dir>/fake-agent-<pid>.ndjson (debugging)
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as EffectAcpAgent from "effect-acp/agent";
import * as AcpError from "effect-acp/errors";
import type * as AcpSchema from "effect-acp/schema";
import * as Effect from "effect/Effect";

import { instructionsReply, loadSessionInstructions } from "./instructions.ts";
import { extractUserRequest } from "./scenarios.ts";
import { callBotMcpTool } from "./bot-mcp.ts";
import { runScript, type ScriptHost } from "./script/engine.ts";
import { selectScript } from "./script/select.ts";
import { SessionRegistry } from "./sessions.ts";
import { callT3McpTool } from "./t3-mcp.ts";

const chunkDelayMs = Math.max(0, Number(process.env.OPEN_BOTS_FAKE_CHUNK_DELAY_MS ?? "35") || 0);

/** Opt-in protocol trace (OPEN_BOTS_FAKE_TRACE_DIR): one JSON line per ACP message. */
const traceFile = process.env.OPEN_BOTS_FAKE_TRACE_DIR
  ? NodePath.join(process.env.OPEN_BOTS_FAKE_TRACE_DIR, `fake-agent-${process.pid}.ndjson`)
  : null;
function writeTrace(entry: Record<string, unknown>): void {
  if (traceFile === null) return;
  try {
    NodeFS.appendFileSync(traceFile, `${JSON.stringify({ t: new Date().toISOString(), ...entry })}\n`);
  } catch {
    // tracing never breaks the agent
  }
}
const trace = (entry: Record<string, unknown>) => Effect.sync(() => writeTrace(entry));

const MODELS = [
  { value: "default", name: "Fake (no model)" },
  { value: "fake-slow", name: "Fake, slow stream" },
] as const;

let currentModel: string = MODELS[0].value;

/**
 * A reasoning level as an ACP agent reports one (`category: "thought_level"`): T3 offers it as the
 * model's effort, so the model picker's effort menu and its trip to the agent can be tested here.
 * Nothing reads it: a set is traced (`OPEN_BOTS_FAKE_TRACE_DIR`) and the reply stays the same.
 */
const THOUGHT_LEVELS = [
  { value: "low", name: "Low" },
  { value: "medium", name: "Medium" },
  { value: "high", name: "High" },
] as const;
let currentThought: string = "medium";

/**
 * Sessions and their running prompts (unique ids, per-prompt cancel): sessions.ts. Each reads its
 * folder's instruction files when it starts, like Claude and Codex (instructions.ts, `/persona`).
 */
const sessions = new SessionRegistry(undefined, (cwd) => loadSessionInstructions(cwd));

/**
 * `--resume`: a session's conversation outlives this process, as Claude's does (its transcript):
 * each message is kept in `<OPEN_BOTS_FAKE_STATE_DIR or the temp dir>/openbots-fake-sessions/<id>.json`,
 * read back on `session/resume`, so `/recall` shows what carried over (security review L4).
 */
const resumes = process.argv.includes("--resume") || process.env.OPEN_BOTS_FAKE_RESUME === "1";
const defaultScript = process.env.OPEN_BOTS_FAKE_DEFAULT_SCRIPT;
/**
 * `--answers-failures`: a second fake that stands in for a fallback model (scripts/qa/fallback-e2e.ts):
 * `/fail …` is answered as plain text, so a retry the launcher sends it answers where the first fake failed.
 */
const answersFailures = process.argv.includes("--answers-failures");
const historyDir = NodePath.join(process.env.OPEN_BOTS_FAKE_STATE_DIR ?? NodeOS.tmpdir(), "openbots-fake-sessions");
const historyFile = (id: string) => NodePath.join(historyDir, `${id.replace(/[^A-Za-z0-9_-]/g, "_")}.json`);
function loadHistory(id: string): Array<string> {
  try {
    const value: unknown = JSON.parse(NodeFS.readFileSync(historyFile(id), "utf8"));
    return Array.isArray(value) ? value.filter((line): line is string => typeof line === "string").slice(-50) : [];
  } catch {
    return [];
  }
}
function saveHistory(id: string, history: ReadonlyArray<string>): void {
  if (!resumes) return;
  try {
    NodeFS.mkdirSync(historyDir, { recursive: true, mode: 0o700 });
    NodeFS.writeFileSync(historyFile(id), JSON.stringify(history.slice(-50)), { mode: 0o600 });
  } catch {
    // history never breaks the agent
  }
}
const recallReply = (history: ReadonlyArray<string>) =>
  history.length === 0
    ? "**Fake agent** (no model was called): nothing came before in this conversation."
    : `**Fake agent** (no model was called). Earlier in this conversation:\n${history.map((line, index) => `${index + 1}. ${line}`).join("\n")}`;

function configOptions(): ReadonlyArray<AcpSchema.SessionConfigOption> {
  return [
    {
      configId: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: currentModel,
      options: MODELS.map((model) => ({ value: model.value, name: model.name })),
    },
    {
      configId: "thought_level",
      name: "Reasoning",
      category: "thought_level",
      type: "select",
      currentValue: currentThought,
      options: THOUGHT_LEVELS.map((level) => ({ value: level.value, name: level.name })),
    },
  ];
}

function promptText(request: AcpSchema.PromptRequest): string {
  return request.prompt
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("\n")
    .trim();
}

const program = Effect.gen(function* () {
  const agent = yield* EffectAcpAgent.AcpAgent;

  yield* agent.handleInitialize(() =>
    Effect.succeed({
      protocolVersion: 2,
      info: { name: "open-bots-fake-agent", version: "0.0.3" },
      capabilities: { session: {} },
    }),
  );

  yield* agent.handleAuthenticate(() => Effect.succeed({}));

  yield* agent.handleCreateSession((request) =>
    Effect.sync(() => ({ sessionId: sessions.create(request.cwd).id, configOptions: configOptions() })),
  );

  // `--resume` (or OPEN_BOTS_FAKE_RESUME=1): resume a session by its id, as real Claude does after
  // T3 detaches it (ClaudeAdapterV2 `resume: nativeThreadId`): the next run keeps the same native
  // conversation. Without it T3's resume fails and it starts a fresh one, which hid the rooms
  // finding (docs/hld/handoffs-rooms.md "Rooms phase 1 as built") from every fake-agent test.
  if (resumes) {
    yield* agent.handleResumeSession((request) =>
      Effect.gen(function* () {
        const id = String(request.sessionId);
        if (sessions.get(id) === undefined) sessions.create(request.cwd, id).history = loadHistory(id);
        yield* trace({ event: "resume", sessionId: id });
        return { configOptions: configOptions() };
      }),
    );
  }

  yield* agent.handleSetSessionConfigOption((request) =>
    Effect.sync(() => {
      if (request.configId === "model" && typeof request.value === "string") {
        currentModel = request.value;
      }
      if (request.configId === "thought_level" && typeof request.value === "string") {
        currentThought = request.value;
        writeTrace({ event: "config", configId: request.configId, value: request.value });
      }
      return { configOptions: configOptions() };
    }),
  );

  yield* agent.handleCancel(({ sessionId }) =>
    Effect.gen(function* () {
      const running = sessions.cancel(String(sessionId));
      yield* trace({ event: "cancel", sessionId: String(sessionId), running });
    }),
  );

  // T3 closes a session when it detaches it (and on Stop before it restarts the runtime).
  yield* agent.handleCloseSession(({ sessionId }) =>
    Effect.gen(function* () {
      sessions.close(String(sessionId));
      yield* trace({ event: "close", sessionId: String(sessionId) });
      return {};
    }),
  );

  yield* agent.handlePrompt((request) => {
    const sessionId = String(request.sessionId);
    const { session, running, prompt, superseded, idPrefix } = sessions.startPrompt(sessionId, process.cwd());
    return Effect.gen(function* () {
      if (superseded) yield* trace({ event: "superseded", sessionId });
      const request_ = extractUserRequest(promptText(request));
      const asked = answersFailures && /^\s*\/fail\b/i.test(request_) ? request_.replace(/^\s*\/fail\b\s*/i, "") || "hello" : request_;
      const earlier = [...session.history];
      const selection = selectScript(asked, {
        ...(defaultScript === undefined ? {} : { defaultScript }),
        personaReply: () => instructionsReply(session.instructions, session.token),
        recallReply: () => recallReply(earlier),
      });
      session.history.push(asked.replace(/\s+/g, " ").slice(0, 200));
      saveHistory(sessionId, session.history);
      const host: ScriptHost<AcpError.AcpError> = {
        update: (update) => agent.client.sessionUpdate({ sessionId, update }),
        requestPermission: (permission) => agent.client.requestPermission({ ...permission, sessionId }),
        elicit: ({ message, requestedSchema }) =>
          agent.client.elicit({ sessionId, mode: "form", message, requestedSchema }),
        callT3Tool: (tool, args) => Effect.promise(() => callT3McpTool(tool, args)),
        callMcp: (server, tool, args) => Effect.promise(() => callBotMcpTool(session.cwd, server, tool, args)),
        sleep: (ms) => Effect.sleep(`${ms} millis`),
        isCancelled: () => running.cancelled,
      };
      yield* trace({ event: "prompt", sessionId, prompt, script: selection.name });
      // ACP v2: an agent says it took the message before it works on it. From v0.1.16 T3 ends a v2
      // agent's turn only once it saw that (#52428); without it every turn ran on until a Stop.
      yield* agent.client.sessionUpdate({
        sessionId,
        update: { sessionUpdate: "user_message_chunk", messageId: `${idPrefix}-user`, content: { type: "text", text: request_ } },
      });
      const outcome = yield* runScript(selection.ops, host, {
        idPrefix,
        cwd: session.cwd,
        chunkMs: currentModel === "fake-slow" ? 250 : (selection.chunkMs ?? chunkDelayMs),
        vars: selection.vars,
      });
      yield* trace({ event: "prompt-end", sessionId, prompt, outcome });
      if (outcome.type === "fail") {
        if (outcome.crash === true) process.exit(1);
        // ACP v2: a turn that failed ends in idle too. Without it server v0.1.18 counts the agent as still
        // at work, and refuses to move the chat to another model (the fallback switch).
        yield* agent.client.sessionUpdate({
          sessionId,
          update: { sessionUpdate: "state_update", state: "idle", stopReason: "error", error: { code: outcome.code ?? -32603, message: outcome.message } },
        });
        return yield* (outcome.code === undefined ? AcpError.AcpRequestError.internalError(outcome.message) : new AcpError.AcpRequestError({ code: outcome.code, errorMessage: outcome.message }));
      }
      yield* agent.client.sessionUpdate({
        sessionId,
        update: { sessionUpdate: "state_update", state: "idle", stopReason: outcome.stopReason },
      });
      return {};
    }).pipe(
      // Clear only our own marker: a newer prompt may already own the session.
      Effect.ensuring(Effect.sync(() => sessions.finishPrompt(session, running))),
    );
  });

  return yield* Effect.never;
}).pipe(
  Effect.provide(
    EffectAcpAgent.layerStdio(
      traceFile === null
        ? {}
        : {
            logIncoming: true,
            logOutgoing: true,
            logger: (event) =>
              event.stage === "raw" ? Effect.void : trace({ dir: event.direction, stage: event.stage, payload: event.payload }),
          },
    ),
  ),
  Effect.scoped,
  Effect.provide(NodeServices.layer),
);

NodeRuntime.runMain(program);
