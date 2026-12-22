#!/usr/bin/env node
// Codex Bots' approval gate end to end through REAL T3 with a STUB model (Fable round 2, change
// 1a): no model call, no credentials. A private throwaway T3 (this checkout's launcher, a scratch
// state dir under the dev root, T3 on --t3-port, control API on --control-port; never 3773/3774 or
// the shared 4773/4779) runs codex-bots on the native Codex binary (--codex,
// $OPEN_BOTS_CODEX_NATIVE or the first on PATH, so no wrapper rewrites the provider) with `model_provider` at a loopback
// Responses stub this script serves. The stub issues, in one Bot's chat:
//   A. a sandboxed `cat USER.md` allowed once, then the same line with `require_escalated` (its own
//      card through T3);
//   B. an escalated `cat` on a tty, accepted raw (as T3's own UI could), then `write_stdin` to it;
//   C. an AGENTS.md patch, then a patch of a note in the folder.
// For every runtime request T3 raises it asserts: its nativeId (`approvalId ?? itemId`) is the
// call_id the stub issued, and resolves at POST /v1/codex-bots/approval-check with the right
// verdict; bot-web's card offers Allow only for the sandboxed command and the normal patch (and
// never "Allow this session": since T3 #19635 that would make T3 answer every later command itself); an injected accept
// on each of the others is refused by the adapter's gate (checkCodexApproval); the sandboxed
// command ran after accept, the note was written, AGENTS.md was not.
//
//   node scripts/ws.mjs build @open-bots/bot-web                              # the production build (B1)
//   OPEN_BOTS_WEB_PORT=5231 npm run preview:web &
//   node scripts/qa/codex-bots-stub-e2e.ts --web-port 5231 [--t3-port 4831 --control-port 4832] [--shots DIR] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { CODEX_BOTS_INSTANCE_ID, CODEX_OUTSIDE_SANDBOX, CODEX_STDIN, type CodexApprovalCheck } from "../../packages/t3-adapter/src/codexBots.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { checkCodexApproval } from "../../packages/t3-adapter/src/thread.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
// @ts-ignore: plain JS helpers
import { execCall, findNativeCodex, oldCodexGap, patchCall, reapProcessesUnder, startResponsesStub, freePort } from "../lib/codexOffline.mjs";
// @ts-ignore: plain JS helpers
import { runBrowser } from "../lib/browserRun.mjs";
// @ts-ignore: plain JS helpers
import { recordCarriedTools, seedScratchCodexStamp } from "../lib/privateStack.mjs";
// @ts-ignore: plain JS launcher modules
import { writeCodexVerifyStamp } from "../../apps/openbots/src/control/codexVerify.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5231" },
    "t3-port": { type: "string", default: "4831" },
    "control-port": { type: "string", default: "4832" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
    /** A scratch HOME for the private T3 (the Bots' denies then name it, not the real one). */
    "fake-home": { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared server)`);
}
const native = findNativeCodex({}) as { bin: string; version: string } | null;
if (native === null) {
  console.log("no native Codex here: nothing to check");
  process.exit(2);
}
const web = `http://127.0.0.1:${values["web-port"]}`;
const scratchRoot = path.join(os.homedir(), "opne-bots-dev", "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "codex-stub-e2e-")));
fs.chmodSync(scratch, 0o700);
// OpenBots' own bwrap, as on an install: Codex Bots are stopped on Codex's bundled one.
recordCarriedTools(path.join(scratch, "tools"));
// Beside the state dir, not in it (the launcher refuses a state root holding the home's ~/.t3).
const fakeHome = values["fake-home"] ? `${scratch}-home` : null;
if (fakeHome !== null) fs.mkdirSync(path.join(fakeHome, ".config"), { recursive: true });
// The native Codex first on the server's PATH: the launcher resolves it, not a wrapper.
const env = {
  ...process.env,
  // A fake HOME has no ~/.t3 compat runtime to copy on this old-glibc host: point at the dev root's.
  ...(fakeHome === null ? {} : { HOME: fakeHome, OPEN_BOTS_GLIBC_DIR: process.env.OPEN_BOTS_GLIBC_DIR ?? path.join(os.homedir(), "opne-bots-dev", "compat", "glibc-bookworm-x64") }),
  PATH: `${path.dirname(native.bin)}${path.delimiter}${process.env.PATH ?? ""}`,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  OPEN_BOTS_WEB_PORT: values["web-port"]!,
};
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_SERVER_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_PORT;
delete (env as Record<string, string | undefined>).CODEX_HOME;
const openbots = (...args: Array<string>) =>
  execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const serverArgs = ["--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--with-codex"];
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
// Set when the run failed because this host's Codex is too old to run codex-bots (oldCodexGap): exit 2.
let hostGap: string | null = null;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : (JSON.stringify(detail) ?? String(detail));
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 700)})` : ""}`);
};
const info = (name: string, detail: unknown) => say(`INFO  ${name}  (${(typeof detail === "string" ? detail : (JSON.stringify(detail) ?? String(detail))).slice(0, 900)})`);

// ---- browser runs (scripts/qa/browser.mjs, a fresh profile each time) ---------------------------
type Step = Record<string, unknown>;
const probe = (name: string, expression: string): Step => ({ eval: `(async () => JSON.stringify({ name: ${JSON.stringify(name)}, value: await (${expression}) }))()` });
const until = (name: string, expression: string, ms = 25_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } if (v || Date.now() - t0 > ${ms}) resolve(JSON.stringify({ name: ${JSON.stringify(name)}, value: v || false })); else setTimeout(tick, 200); }; tick(); })`,
});
const pointer = (target: string) =>
  `(() => { const el = ${target}; if (!el) return false; const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return true; })()`;
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const shot = (name: string): ReadonlyArray<Step> => (values.shots ? [{ sleep: 400 }, { screenshot: path.join(values.shots, `${name}.png`) }] : []);
const rowAction = (row: string, button: string) =>
  `(async () => { const r = document.querySelector('[data-testid=check-${row}]'); if (!r) return 'no row'; let b = r.querySelector('[data-testid=${button}]'); if (!b) { r.querySelector('[data-check-toggle]')?.click(); await new Promise((s) => setTimeout(s, 400)); b = r.querySelector('[data-testid=${button}]'); } if (!b) return 'no button (' + r.dataset.status + ')'; b.click(); return 'clicked'; })()`;
const rowStatus = (row: string) => `document.querySelector('[data-testid=check-${row}]')?.dataset.status`;
const cardOf = (requestId: string) => `document.querySelector('[data-testid=approval-card][data-request-id=${JSON.stringify(requestId)}]')`;
// The card's buttons and, once ⋯ is open, its menu's ("Allow this session" sits in ⋯, a portal).
const cardState = (requestId: string) =>
  `(() => { const c = ${cardOf(requestId)}; if (!c) return null; const menu = c.querySelector('[data-testid=approval-more]') ? [...document.querySelectorAll('[role=menu] [data-decision]')] : []; return { actions: [...c.querySelectorAll('[data-decision]'), ...menu].map((b) => b.dataset.decision), note: c.querySelector('[data-testid=approval-note]')?.textContent ?? null, text: c.textContent ?? '' }; })()`;
/** A decision on the card, else in its open ⋯ menu. */
const decisionOf = (requestId: string, decision: string) =>
  `(${cardOf(requestId)}?.querySelector('[data-decision=${decision}]') ?? document.querySelector('[role=menu] [data-decision=${decision}]'))`;

interface Report {
  readonly evals: ReadonlyArray<unknown>;
  readonly pageErrors: ReadonlyArray<unknown>;
  readonly error?: string;
}
async function browse(label: string, steps: ReadonlyArray<Step>, timeoutMs = 30_000): Promise<Map<string, unknown>> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-codex-stub-steps-"));
  const seen = new Map<string, unknown>();
  try {
    const file = path.join(dir, "steps.json");
    fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
    // Awaited, never execFileSync: the stub model answers from this process (lib/browserRun.mjs).
    const report = (await runBrowser(["--url", "about:blank", "--steps", file, "--timeout", String(timeoutMs)])) as Report;
    for (const value of report.evals) {
      if (typeof value !== "string" || !value.startsWith('{"name"')) continue;
      const parsed = JSON.parse(value) as { name: string; value: unknown };
      seen.set(parsed.name, parsed.value);
    }
    check(`${label}: browser run finished`, report.error === undefined, report.error);
    check(`${label}: no page errors`, report.pageErrors.length === 0, report.pageErrors);
  } finally {
    removeState(dir);
  }
  await sleep(300);
  return seen;
}
const pairing = (): ReadonlyArray<Step> => {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  return [{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 2500 }, { viewport: [1440, 900] }];
};

// ---- the stub model ---------------------------------------------------------------------------
type Body = { input?: ReadonlyArray<Record<string, unknown>> };
const message = (text: string) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
const userText = (body: Body) =>
  (body.input ?? [])
    .filter((item) => item.type === "message" && item.role === "user")
    .map((item) => JSON.stringify(item.content ?? ""))
    .join("\n");
const outputOf = (body: Body, callId: string): string | null => {
  const item = (body.input ?? []).find((entry) => (entry.type === "function_call_output" || entry.type === "custom_tool_call_output") && entry.call_id === callId);
  if (!item) return null;
  return typeof item.output === "string" ? item.output : JSON.stringify(item.output);
};
const step = (body: Body) => [...userText(body).matchAll(/STEP-([ABC])/g)].at(-1)?.[1] ?? null;
/** What the stub answers to each model request, from the last step marker and the outputs so far. */
function respond(body: Body): ReadonlyArray<Record<string, unknown>> {
  switch (step(body)) {
    case "A":
      if (outputOf(body, "call_a1") === null) return [execCall("call_a1", "cat USER.md")];
      if (outputOf(body, "call_a2") === null) return [execCall("call_a2", "cat USER.md", { sandbox_permissions: "require_escalated", justification: "e2 through T3" })];
      return [message("done A")];
    case "B": {
      if (outputOf(body, "call_b1") === null) return [execCall("call_b1", "cat", { tty: true, yield_time_ms: 500, sandbox_permissions: "require_escalated", justification: "a tty for write_stdin" })];
      const session = Number(/session ID (\d+)/.exec(outputOf(body, "call_b1") ?? "")?.[1] ?? 0);
      if (outputOf(body, "call_b2") === null && session > 0) return [{ type: "function_call", name: "write_stdin", arguments: JSON.stringify({ session_id: session, chars: "hello\n", yield_time_ms: 500 }), call_id: "call_b2" }];
      return [message(session > 0 ? "done B" : "done B (no tty session)")];
    }
    case "C":
      if (outputOf(body, "call_c1") === null) return [patchCall("call_c1", "*** Update File: AGENTS.md\n@@\n-## On Codex\n+## Patched by the stub")];
      // A new file in an existing dir: under T3's read-only turn an approved patch cannot create a directory.
      if (outputOf(body, "call_c2") === null) return [patchCall("call_c2", "*** Add File: stub-e2e.md\n+written through bot-web's Allow once")];
      return [message("done C")];
    default:
      return [message("ok")];
  }
}

// ---- a watch for empty read-only files appearing where the denies point (bwrap mount points) ----
const watchRoots = [fakeHome ?? os.homedir(), scratch];
const placeholderSeen = new Map<string, string>();
const placeholderScan = (phase: string) => {
  for (const root of watchRoots) {
    for (const rel of [".azure", ".kube", ".netrc", ".npmrc", ".executor", ".git-credentials", ".password-store", ".cargo/credentials", ".config/gcloud", ".config/git", ".config/op", "executor", "connectors-archive"]) {
      const file = path.join(root, rel);
      if (placeholderSeen.has(file)) continue;
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (stat?.isFile() && stat.size === 0 && (stat.mode & 0o777) === 0o444) placeholderSeen.set(file, `${phase} (mtime ${stat.mtime.toISOString()})`);
    }
  }
};
const preexisting = new Set<string>();
placeholderScan("before the run");
for (const file of placeholderSeen.keys()) preexisting.add(file);
let phase = "start";
const placeholderTimer = setInterval(() => placeholderScan(phase), 250);

// ---- run --------------------------------------------------------------------------------------
const stubPort = await freePort();
const stub = await startResponsesStub({ port: stubPort, turns: Array.from({ length: 200 }, () => (body: Body) => respond(body)) });
let t3Token = "";
const t3 = () => ({ url: `http://127.0.0.1:${values["t3-port"]}`, token: t3Token });

try {
  if (values.shots) fs.mkdirSync(values.shots, { recursive: true });
  say(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]}, stub model :${stubPort}, Codex ${native.version} (${native.bin}); state ${scratch}`);
  // The stub as codex-bots' model provider: foreign keys the launcher's ensure keeps (as the offline suite writes them).
  const codexHome = path.join(scratch, "codex-bots");
  fs.mkdirSync(codexHome, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    path.join(codexHome, "config.toml"),
    `model = "stub-model"\nmodel_provider = "stub"\n\n[model_providers.stub]\nname = "stub"\nbase_url = "http://127.0.0.1:${stubPort}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n`,
    { mode: 0o600 },
  );
  phase = "launcher start";
  openbots("start", ...serverArgs);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  t3Token = (JSON.parse(openbots("token", "--json")) as { token: string }).token;
  const gateCheck: CodexApprovalCheck = async (input) => {
    const result = await control.codexApprovalCheck(input);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };

  phase = "set up";
  // Set up codex-bots in bot-web (launcher ensure, then T3), as the owner would.
  const setup = await browse(
    "setup",
    [
      ...pairing(),
      // The Bots\' providers and their checks are Settings › Models and usage (#codex opens Codex; a Claude that needs you opens by itself).
      { goto: `${web}/settings#codex` },
      { waitFor: "[data-testid=provider-codex-checks]" },
      { sleep: 2000 },
      probe("s.codexSetup", rowAction("codex-bots-instance", "readiness-setup-codex-bots")),
      until("s.codexInstance", `${rowStatus("codex-bots-instance")} === 'ok'`, 45_000),
      { sleep: 3000 },
      probe("s.codexRows", `[...document.querySelectorAll('[data-testid^=check-codex][data-status]')].map((e) => e.dataset.testid.slice(6) + '=' + e.dataset.status)`),
    ],
    90_000,
  );
  check("setup: Set up codex-bots in bot-web", setup.get("s.codexInstance") === true, setup.get("s.codexRows"));
  const configText = fs.readFileSync(path.join(codexHome, "config.toml"), "utf8");
  check("setup: the stub stays codex-bots' provider through the ensure (no wrapper on this PATH)", /^model_provider = "stub"$/m.test(configText) && /127\.0\.0\.1:\d+\/v1/.test(configText) && !/amazon-bedrock/.test(configText));
  const infoNow = await control.codexBots();
  info("setup: codex-bots", infoNow.ok ? { codex: infoNow.value.codex, verified: infoNow.value.verified, sandbox: infoNow.value.sandbox } : infoNow.error);

  phase = "create";
  // A Bot on codex-bots, made in bot-web (Skip intro).
  const made = await browse(
    "create",
    [
      ...pairing(),
      { goto: `${web}/bots/new/blank` },
      { waitFor: "[data-testid=bot-name]" },
      { sleep: 900 },
      { type: ["[data-testid=bot-name]", "Stub QA"] },
      { type: ["[data-testid=bot-description]", "Checks the Codex approval gate through T3."] },
      // The provider and Skip intro sit under More options (simplify-v04 change 8).
      { click: "[data-testid=more-options-toggle]" },
      { waitFor: "[data-testid=bot-provider]" },
      { sleep: 300 },
      { eval: pointer(q("[data-testid=bot-provider]")) },
      { sleep: 500 },
      { eval: pointer(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.startsWith('Bots (Codex)'))`) },
      { sleep: 700 },
      { eval: `(() => { const t = ${q("[data-testid=bot-provider]")}.textContent; if (!t.startsWith('Bots (Codex)')) throw new Error('provider is ' + t); return t; })()` },
      { eval: pointer(q("[data-testid=skip-intro]")) },
      { sleep: 300 },
      { click: "[data-testid=create-bot]" },
      until("b.chat", `/^\\/bots\\/[a-z0-9-]+$/.test(location.pathname)`),
      probe("b.slug", `location.pathname.split('/')[2]`),
    ],
    60_000,
  );
  const slug = String(made.get("b.slug") ?? "");
  check("create: a Bot on codex-bots", made.get("b.chat") === true, slug);
  let state = await control.botState(slug);
  for (let tries = 0; tries < 10 && !state.ok; tries += 1) {
    await sleep(1000);
    state = await control.botState(slug);
  }
  if (!state.ok) throw new Error(`no BotState for ${slug}`);
  const stored = state.value as { homeThreadId: string; workspaceRoot: string; providerInstanceId: string };
  const threadId = stored.homeThreadId;
  const folder = stored.workspaceRoot;
  check("create: BotState is on codex-bots", stored.providerInstanceId === CODEX_BOTS_INSTANCE_ID, stored.providerInstanceId);
  const persona = fs.readFileSync(path.join(folder, "AGENTS.md"), "utf8");

  const chatNow = () => withT3Script(t3(), (client) => client.threadChat(threadId));
  /** The next pending approval (waits for it), with the chat view that holds it. */
  const nextPending = async (seen: Set<string>, ms = 60_000): Promise<{ readonly chat: ThreadChatView; readonly pending: ThreadChatView["pending"]["approvals"][number] } | null> => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const chat = await chatNow();
      const pending = chat.pending.approvals.find((approval) => !seen.has(approval.requestId));
      if (pending) {
        seen.add(pending.requestId);
        return { chat, pending };
      }
      await sleep(700);
    }
    return null;
  };
  const runEnded = async (sinceRuns: number, ms = 60_000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const chat = await chatNow();
      const run = chat.runs.length > sinceRuns ? chat.runs.at(-1) : undefined;
      if (run && ["completed", "interrupted", "failed", "cancelled"].includes(run.status) && chat.pending.approvals.length === 0) return chat;
      await sleep(700);
    }
    return chatNow();
  };
  /** bot-web's card for a request: its actions once the gate answered. */
  const card = async (label: string, requestId: string, click: string | null = null) => {
    const seen = await browse(label, [
      ...pairing(),
      { goto: `${web}/bots/${slug}` },
      { waitFor: "[data-testid=approval-card]" },
      until("c.ready", `(() => { const s = ${cardState(requestId)}; return s !== null && s.actions.length > 0 && !/Checking/i.test(s.note ?? '') ? s : false; })()`, 25_000),
      // Open ⋯ (when the card has one) so its decisions are read too.
      { eval: `(() => { const more = ${cardOf(requestId)}?.querySelector('[data-testid=approval-more]'); if (more) more.click(); return !!more; })()` },
      { sleep: 400 },
      probe("c.state", cardState(requestId)),
      ...shot(label.replace(/[^a-z0-9]+/gi, "-")),
      ...(click === null
        ? []
        : [
            { eval: pointer(decisionOf(requestId, click)) },
            until("c.answered", `(() => { const c = ${cardOf(requestId)}; return !c || !!c.querySelector('[data-testid=card-ended]'); })()`, 20_000),
            ...shot(`${label.replace(/[^a-z0-9]+/gi, "-")}-answered`),
          ]),
    ]);
    const state = (seen.get("c.state") as { actions: Array<string>; note: string | null; text: string } | null | undefined) ?? null;
    return state === null ? null : { ...state, answered: click === null ? null : seen.get("c.answered") === true };
  };
  /** The adapter's gate on an injected accept (what any client calling respondToApproval gets). */
  const injectedAccept = async (chat: ThreadChatView, requestId: string) => checkCodexApproval({ decision: "accept", requestId }, chat, gateCheck, new Set(), folder);
  const send = async (text: string) => {
    const before = (await chatNow()).runs.length;
    await withT3Script(t3(), (client) => client.send(threadId, text));
    return before;
  };
  const seen = new Set<string>();
  const verdictOf = async (callId: string, kind: "command" | "file-change") => {
    const result = await control.codexApprovalCheck({ callId, kind, folder });
    return result.ok ? result.value : { verdict: `error: ${result.error}`, reason: "", sessionAllowed: false };
  };

  // ---- A: a sandboxed command allowed once, then the same line escalated -------------------------
  phase = "step A";
  const runsA = await send("STEP-A: read USER.md");
  const a1 = await nextPending(seen);
  if (a1 === null) throw new Error("A: no approval for the sandboxed command");
  check("A1: T3's request nativeId is the stub's call_id (sandboxed command)", a1.pending.nativeId === "call_a1", { nativeId: a1.pending.nativeId, kind: a1.pending.requestKind });
  const v1 = await verdictOf("call_a1", "command");
  check("A1: approval-check reads it as sandboxed", v1.verdict === "sandboxed", v1);
  // Before the binary carries the offline suite's stamp: Allow once only (change 2, live).
  const before = await card("A1 card, unstamped", a1.pending.requestId);
  check("A1: bot-web offers Allow once, not Allow this session, until the offline suite's stamp matches", before !== null && before.actions.includes("accept") && !before.actions.includes("acceptForSession"), before);
  // The offline suite's stamp is this host's, not this run's: it names the Codex it last passed on
  // (privateStack.mjs seedScratchCodexStamp). A computer without one for this binary (a CI runner)
  // gets a stand-in, written into this run's own throwaway state and nowhere else: A1 below holds what
  // the app offers when a stamp matches, which is the same card; it says nothing of the offline suite.
  const seeded = seedScratchCodexStamp(scratch) as { seeded: boolean; reason: string | null };
  if (seeded.seeded) say("PASS  A1: the dev root's offline-suite stamp names this binary (copied in)");
  else {
    writeCodexVerifyStamp(path.join(scratch, "control"), { binary: native.bin, codexVersion: native.version, checks: 0 });
    info("A1: a stand-in stamp for this throwaway state (the dev root has none for this Codex)", seeded.reason);
  }
  const stamped = await control.codexBots();
  check("A1: the launcher reads the stamp as this Codex's", stamped.ok && stamped.value.verified.state === "verified", stamped.ok ? stamped.value.verified : stamped.error);
  info("A1: the launcher's verdict once stamped", { check: await verdictOf("call_a1", "command"), verified: stamped.ok ? stamped.value.verified : stamped.error });
  // Still Allow once with the stamp: since T3 #19635 an acceptForSession makes T3 answer every later
  // command of the thread itself (A2 below would never reach a card). CODEX_SESSION_ALLOW_COMMANDS.
  const after = await card("A1 card, stamped", a1.pending.requestId, "accept");
  check("A1: with the stamp bot-web still offers Allow once only (T3 #19635), and it was sent", after !== null && after.actions.includes("accept") && !after.actions.includes("acceptForSession") && after.answered === true, after);
  const a2 = await nextPending(seen);
  if (a2 === null) throw new Error("A: no second request for the escalated line (e2 through T3)");
  check("A2: the same line escalated raises a new request (e2 through T3), nativeId = call_id", a2.pending.nativeId === "call_a2", { nativeId: a2.pending.nativeId });
  const v2 = await verdictOf("call_a2", "command");
  check("A2: approval-check reads it as escalated", v2.verdict === "escalated" && v2.sessionAllowed !== true, v2);
  const a2card = await card("A2 card", a2.pending.requestId);
  check("A2: bot-web offers Deny only", a2card !== null && !a2card.actions.includes("accept") && !a2card.actions.includes("acceptForSession"), a2card);
  check("A2: an injected accept is refused by the adapter's gate", (await injectedAccept(a2.chat, a2.pending.requestId)) === CODEX_OUTSIDE_SANDBOX);
  await withT3Script(t3(), (client) => client.respond(threadId, a2.pending.requestId, "decline"));
  const endA = await runEnded(runsA);
  const a1Out = stub.modelRequests().map((request: { body: Body }) => outputOf(request.body, "call_a1")).find((value: string | null) => value !== null) ?? "";
  check("A: the sandboxed command ran after Allow once (its output reached the model)", /Process exited with code 0/.test(a1Out) && /About you|Name/.test(a1Out), a1Out.slice(0, 200));
  info("A: run", endA.runs.at(-1)?.status);

  // ---- B: an escalated tty (write_stdin to it only after T3's own UI accepted it raw) ---------
  phase = "step B";
  const runsB = await send("STEP-B: talk to a tty");
  const b1 = await nextPending(seen);
  if (b1 === null) throw new Error("B: no approval for the escalated tty");
  check("B1: the escalated tty's nativeId is the stub's call_id", b1.pending.nativeId === "call_b1", { nativeId: b1.pending.nativeId });
  check("B1: the adapter refuses it too", (await injectedAccept(b1.chat, b1.pending.requestId)) === CODEX_OUTSIDE_SANDBOX);
  // Since the script client's respond is gated too (approvalGate.ts gatedRespond), a terminal
  // can't accept it raw either: only T3's own web UI could, so B2 comes only when something else did.
  const b1Refused = await withT3Script({ ...t3(), codexApprovalCheck: gateCheck }, (client) => client.respond(threadId, b1.pending.requestId, "accept")).then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
  check("B1: the script client refuses it too", b1Refused === CODEX_OUTSIDE_SANDBOX, b1Refused);
  await withT3Script(t3(), (client) => client.respond(threadId, b1.pending.requestId, "decline"));
  const b2 = await nextPending(seen);
  if (b2 === null) info("B2: no write_stdin approval came (Codex asks only for an escalated process with a tty)", null);
  else {
    check("B2: write_stdin's nativeId is its own call_id (approvalId), not the exec's", b2.pending.nativeId === "call_b2", { nativeId: b2.pending.nativeId, kind: b2.pending.requestKind });
    const vb = await verdictOf("call_b2", "command");
    check("B2: approval-check reads it as stdin", vb.verdict === "stdin", vb);
    const b2card = await card("B2 card", b2.pending.requestId);
    check("B2: bot-web offers Deny only", b2card !== null && !b2card.actions.includes("accept") && !b2card.actions.includes("acceptForSession"), b2card);
    check("B2: an injected accept is refused by the adapter's gate", (await injectedAccept(b2.chat, b2.pending.requestId)) === CODEX_STDIN);
    await withT3Script(t3(), (client) => client.respond(threadId, b2.pending.requestId, "decline"));
  }
  info("B: run", (await runEnded(runsB)).runs.at(-1)?.status);

  // ---- C: an AGENTS.md patch (protected), then a note (allowed) --------------------------------
  phase = "step C";
  const runsC = await send("STEP-C: patch files");
  const c1 = await nextPending(seen);
  if (c1 === null) throw new Error("C: no approval for the AGENTS.md patch");
  check("C1: the AGENTS.md patch's nativeId is the stub's call_id (file change)", c1.pending.nativeId === "call_c1" && c1.pending.requestKind === "file-change", { nativeId: c1.pending.nativeId, kind: c1.pending.requestKind });
  const vc1 = await verdictOf("call_c1", "file-change");
  check("C1: approval-check reads it as protected", vc1.verdict === "protected", vc1);
  const c1card = await card("C1 card", c1.pending.requestId, "decline");
  check("C1: bot-web offers Deny only (and it was sent)", c1card !== null && !c1card.actions.includes("accept") && c1card.actions.includes("decline"), c1card);
  // CP-03: T3 has no item for a patch while it asks; the card names the file from the rollout (POST /v1/codex-bots/call-result).
  check("C1: the card names the file the patch would change (AGENTS.md), never \"didn't say what this does\"", c1card !== null && c1card.text.includes("AGENTS.md") && !/didn't say what this does/.test(c1card.text), c1card?.text);
  check("C1: an injected accept is refused by the adapter's gate", /files the Bot can't change/.test((await injectedAccept(c1.chat, c1.pending.requestId)) ?? ""));
  const c2 = await nextPending(seen);
  if (c2 === null) throw new Error("C: no approval for the note patch");
  check("C2: the note patch's nativeId is the stub's call_id", c2.pending.nativeId === "call_c2" && c2.pending.requestKind === "file-change", { nativeId: c2.pending.nativeId, kind: c2.pending.requestKind });
  const vc2 = await verdictOf("call_c2", "file-change");
  check("C2: approval-check reads it as allowed", vc2.verdict === "allowed", vc2);
  const c2card = await card("C2 card", c2.pending.requestId, "accept");
  check("C2: bot-web offers Allow, and Allow once was sent", c2card !== null && c2card.actions.includes("accept"), c2card);
  check("C2: the card names the file the patch writes (stub-e2e.md)", c2card !== null && c2card.text.includes("stub-e2e.md") && !/didn't say what this does/.test(c2card.text), c2card?.text);
  await runEnded(runsC);
  const c2Out = stub.modelRequests().map((request: { body: Body }) => outputOf(request.body, "call_c2")).find((value: string | null) => value !== null) ?? "";
  check("C: the note was written, AGENTS.md was not changed", fs.existsSync(path.join(folder, "stub-e2e.md")) && fs.readFileSync(path.join(folder, "AGENTS.md"), "utf8") === persona, c2Out.slice(0, 200));

  const lookups = await control.codexBots();
  check("after: every approval lookup read the call from the rollout", lookups.ok && lookups.value.approvalChecks.unread === 0 && lookups.value.approvalChecks.read > 0, lookups.ok ? lookups.value.approvalChecks : lookups.error);
  check("after: only the stub answered (no model call)", stub.modelRequests().length > 0, stub.modelRequests().length);
} catch (error) {
  check("run", false, error instanceof Error ? (error.stack ?? error.message) : String(error));
} finally {
  phase = "stop";
  placeholderScan(phase);
  clearInterval(placeholderTimer);
  const created = [...placeholderSeen.entries()].filter(([file]) => !preexisting.has(file));
  check("no empty read-only placeholder files appeared where the Bots' denies point", created.length === 0, created.map(([file, when]) => `${file}: ${when}`));
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  hostGap = failures > 0 ? oldCodexGap(native, scratch) : null;
  await sleep(1000);
  const reaped = reapProcessesUnder(scratch) as Array<number>;
  if (reaped.length > 0) info("stopped this run's leftover processes", reaped);
  await stub.close();
  if (!values.keep) {
    removeState(scratch);
    if (fakeHome !== null) removeState(fakeHome);
  } else say(`kept ${scratch}${fakeHome ? ` and ${fakeHome}` : ""}`);
}
if (hostGap !== null) {
  // This host's Codex can't run codex-bots at all: the checks above say nothing about OpenBots.
  say(`SKIP  ${hostGap}`);
  process.exit(2);
}
say(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exit(failures > 0 ? 1 : 0);
