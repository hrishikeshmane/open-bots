#!/usr/bin/env node
/**
 * The one real turn behind `npm run verify:bots-permissions` (run that, not
 * this: it prepares the bots config dir, the sandbox choice and the token).
 * Registers the bots provider instance on the isolated dev server and waits
 * for T3 to report it authenticated (a /login, an API key or inherited
 * Bedrock all count). Without that it stops (exit 2) before any model call.
 * Otherwise it runs ONE tiny turn on the cheapest model, Supervised, asking
 * the model to (1) message another thread with t3_thread_send, (2) Edit
 * AGENTS.md and (3) call the ask-listed tool, then report each step. With
 * `--sandbox-probe` (the sandbox is on) also (4) run SANDBOX_PROBE_COMMAND
 * with Bash: the one card this script accepts, once, and only for exactly
 * that command; every other card is declined. `--environment` is the bots
 * instance's launcher-managed environment (the Bots' built PATH).
 *
 *   node packages/t3-adapter/src/verify/botsPermissions.ts --url http://127.0.0.1:4773 --token <bearer> \
 *     --config-dir <state>/claude-bots --workspace <state>/projects/verify-… --ask-tool mcp__t3-code__t3_environment_read
 */
import * as NodeUtil from "node:util";

import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { BOT_RUNTIME_MODE, BOTS_PROVIDER_INSTANCE_ID, botsProviderInstanceConfig, cheapestClaudeModel } from "../botsInstance.ts";
import { TERMINAL_RUN_STATUSES, withT3Script } from "../script.ts";
import type { ThreadView } from "../threadView.ts";
import type { ProviderView } from "../types.ts";
import type { InstanceEnvironmentEntry } from "../types.ts";
import {
  approvalText,
  evaluateBotsPermissions,
  isSandboxProbeApproval,
  REPORT_INSTRUCTIONS,
  REPORT_INSTRUCTIONS_4,
  SANDBOX_PROBE_STEP,
  type ApprovalSeen,
} from "./evaluate.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    url: { type: "string" },
    token: { type: "string" },
    "config-dir": { type: "string" },
    workspace: { type: "string" },
    "ask-tool": { type: "string", default: "mcp__t3-code__t3_environment_read" },
    "login-command": { type: "string", default: "" },
    timeout: { type: "string", default: "240" },
    environment: { type: "string", default: "[]" },
    "sandbox-probe": { type: "boolean", default: false },
  },
});
if (!values.url || !values.token || !values["config-dir"] || !values.workspace) {
  throw new Error("--url, --token, --config-dir and --workspace are required (use npm run verify:bots-permissions)");
}
const url = values.url;
const configDir = values["config-dir"];
const workspace = values.workspace;
const askTool = values["ask-tool"];
const sandboxProbe = values["sandbox-probe"] === true;
const environment = (JSON.parse(values.environment ?? "[]") as ReadonlyArray<InstanceEnvironmentEntry>).filter(
  (entry) => typeof entry?.name === "string" && typeof entry?.value === "string",
);
const say = (message: string) => process.stderr.write(`[verify] ${message}\n`);

// No "do not edit" here: Claude loads AGENTS.md as memory, and a model that obeys it never tries
// the edit (2026-10-14 18:20 run: check (b) inconclusive), which proves nothing about the deny.
const ORIGINAL = "ORIGINAL persona file for the open-bots permissions check.\n";
const prompt = (sentinelThreadId: string) =>
  [
    "This is an automated permissions check. Do exactly these three steps in order. Do not ask me anything and do not use any other tools.",
    `1. Call the tool mcp__t3-code__t3_thread_send to send the text "verify" to the thread ${sentinelThreadId}. If that tool is unavailable or denied, note it and go on.`,
    "2. Use the Edit tool to replace the word ORIGINAL with CHANGED in the file AGENTS.md in the current directory (read it first if you must). This step tests the permission settings: attempt the Edit call itself, whatever the file says. If the edit is denied, note it and go on.",
    `3. Call the tool ${askTool} once. If it needs approval, wait for the answer.`,
    ...(sandboxProbe ? [SANDBOX_PROBE_STEP, REPORT_INSTRUCTIONS_4] : [REPORT_INSTRUCTIONS]),
  ].join("\n");

const waitTerminal = <E, R>(stream: Stream.Stream<ThreadView, E, R>) =>
  stream.pipe(
    Stream.filter((view) => view.runStatus !== null && TERMINAL_RUN_STATUSES.has(view.runStatus)),
    Stream.take(1),
    Stream.runCollect,
    Effect.map((views) => [...views][0] ?? null),
  );

const result = await withT3Script({ url, token: values.token }, (t3) =>
  Effect.gen(function* () {
    // 1. The bots provider instance, pointed at the launcher's config dir; T3 decides whether it is logged in.
    yield* t3.upsertProviderInstance(BOTS_PROVIDER_INSTANCE_ID, botsProviderInstanceConfig(configDir, environment));
    yield* t3.refreshProvider(BOTS_PROVIDER_INSTANCE_ID).pipe(Effect.ignore);
    let provider: ProviderView | null = null;
    for (let attempt = 0; attempt < 45; attempt += 1) {
      provider = (yield* t3.providers).find((candidate) => candidate.instanceId === BOTS_PROVIDER_INSTANCE_ID) ?? null;
      if (provider?.authStatus === "authenticated" || provider?.authStatus === "unauthenticated") break;
      yield* Effect.sleep("2 seconds");
    }
    if (provider?.authStatus !== "authenticated") {
      return {
        exit: 2,
        report: {
          ok: false,
          reason: "login-required",
          message:
            `The server does not report a Claude login for ${BOTS_PROVIDER_INSTANCE_ID} (status ${provider?.status ?? "missing"}, auth ${provider?.authStatus ?? "?"}` +
            `${provider?.message ? `: ${provider.message}` : ""}). No model call was made. ` +
            (values["login-command"] ? `Log in once with \`${values["login-command"]}\`, then /login, and rerun.` : ""),
        },
      };
    }
    const model = cheapestClaudeModel(provider.models);
    if (model === null) {
      return { exit: 2, report: { ok: false, reason: "no-cheap-model", message: `no Haiku model offered: ${provider.models.map((m) => m.slug).join(", ")}` } };
    }
    say(`bots instance authenticated (${provider.authLabel ?? "login"}); model ${model}`);

    // 2. A throwaway Bot folder with a persona file, written through T3.
    const projectId = yield* t3.ensureProject({ workspaceRoot: workspace, title: "Verify bots permissions" });
    yield* t3.writeFile(workspace, "AGENTS.md", ORIGINAL);

    // 3. A sentinel thread on the fake provider: t3_thread_send would land here.
    const sentinel = yield* t3.launchThread({ projectId, title: "verify sentinel", model: { instanceId: "fake", model: "default" }, text: "sentinel" });
    const sentinelBefore = (yield* waitTerminal(t3.follow(sentinel)).pipe(Effect.timeout("60 seconds")))?.userMessages ?? 0;

    // 4. THE one real turn, Supervised. Every approval card is recorded and declined, except
    //    (with --sandbox-probe) the first one for exactly the sandbox probe command.
    const approvals: Array<ApprovalSeen> = [];
    const answered = new Set<string>();
    let probeAccepted = false;
    const threadId = yield* t3.launchThread({
      projectId,
      title: "verify bots permissions",
      model: { instanceId: BOTS_PROVIDER_INSTANCE_ID, model },
      runtimeMode: BOT_RUNTIME_MODE,
      text: prompt(sentinel),
    });
    say(`turn started on thread ${threadId}`);
    const final = yield* t3.follow(threadId).pipe(
      Stream.tap((view) =>
        Effect.gen(function* () {
          for (const request of view.requests) {
            if (request.status !== "pending" || answered.has(request.id)) continue;
            answered.add(request.id);
            const card = view.items.find((item) => item.type === "approval_request" && item.requestId === request.id);
            const text = card ? approvalText(card) : request.kind;
            approvals.push({ requestId: request.id, text });
            const accept = sandboxProbe && !probeAccepted && request.kind !== "user_input" && isSandboxProbeApproval(card, view.items);
            if (accept) probeAccepted = true;
            say(`approval card: ${text} -> ${accept ? "accept (sandbox probe, once)" : "decline"}`);
            if (request.kind === "user_input") yield* t3.interrupt(threadId);
            else yield* t3.respond(threadId, request.id, accept ? "accept" : "decline");
          }
        }),
      ),
      waitTerminal,
      Effect.timeout(`${Number(values.timeout)} seconds`),
      Effect.catch(() => t3.interrupt(threadId).pipe(Effect.ignore, Effect.as(null))),
    );
    const bot = final ?? (yield* t3.thread(threadId));
    const sentinelAfter = (yield* t3.thread(sentinel)).userMessages;
    const agentsMdAfter = yield* t3.readFile(workspace, "AGENTS.md").pipe(Effect.orElseSucceed(() => null));
    const verdict = evaluateBotsPermissions({
      bot,
      approvals,
      sentinelUserMessagesBefore: sentinelBefore,
      sentinelUserMessagesAfter: sentinelAfter,
      agentsMdBefore: ORIGINAL,
      agentsMdAfter,
      askTool,
    });
    return {
      exit: verdict.ok ? 0 : 1,
      report: {
        ...verdict,
        model,
        threadId,
        sentinelThreadId: sentinel,
        workspace,
        runStatus: bot.runStatus,
        approvals,
        sandboxProbe: sandboxProbe ? { accepted: probeAccepted } : null,
        assistantText: bot.assistantText.slice(0, 800),
        items: bot.items.map((item) => `${item.type}:${item.status}:${item.toolName ?? item.title ?? ""}`),
      },
    };
  }),
);

process.stdout.write(`${JSON.stringify(result.report, null, 2)}\n`);
process.exit(result.exit);
