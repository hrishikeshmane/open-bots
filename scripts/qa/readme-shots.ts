#!/usr/bin/env node
// The README's and the user guides' screenshots, taken on PRIVATE throwaway stacks with no model
// call and no credentials: this checkout's launcher, a scratch state dir, its own ports (never
// 3773/3774, 4773/4779 or 5174), and the built web app (`node scripts/ws.mjs build @open-bots/bot-web`
// first). The computer's name is "openbots-demo" (a `hostnamectl` stub first on PATH: the server reads
// `hostnamectl --pretty` for its label; Settings must say "on openbots-demo" or the run stops), and
// the owner is "Alex", so no host or user name shows. Before every screenshot the page's text is
// checked for this machine's host name, user name, home folder, the scratch folder and the
// private-word list (`scripts/scan-private.mjs`'s): a hit stops the run before the file is written.
// The browser's clock is in a time zone where it is mid-morning, so times read like a working day.
//
//   1. A dev stack with `--with-claude`: claude-bots runs the NATIVE Claude binary against a local
//      Anthropic Messages stub this script serves (as rules-e2e.ts does), so the chat shows a real
//      model name, and nothing leaves the machine. Six Bots are made from the templates through the
//      web app (intro skipped), placed, given memory, a routine run that fails ("[ROUTINE_FAILURE]")
//      and a few messages. Chief of Staff and Inbox Triage are on Ask first, so a file change and a
//      command each wait on a card. Shots: New Bot, a handoff (its card, then its answer waiting), an
//      app request and its grant dialog (1440 light), the hero chat, the approval card, the Bot panel
//      (and its routines, and its Advanced tab), Settings › General in Warm, Tasks (one Bot caught
//      mid-turn: the stub holds its reply), the phone home and chat, a group chat of three (1440 and
//      390: two mentioned, then the lead) and Settings › This device on a phone (a stub PushManager and
//      push service, as phone-loop-e2e.ts has).
//   2. A normal-mode stack (no claude on PATH) for the installed app's saved copy at 390 once
//      OpenBots is stopped (its service worker on).
//   3. A dev stack on the fake agent for a new install's first visit: OpenBot's first run, then Connect
//      apps' grid. The apps runtime is the fake Executor over HTTP (scripts/qa/fake-executor-http.mjs,
//      `external` mode) serving Executor's public catalog feed as it is (catalog.executor.sh, read
//      once), so the grid shows the real apps and their own icons.
//   Stacks 1 and 2 mark OpenBot as made already in the browser (prefs `welcome.openBotAt`), so their
//   shots keep the template Bots only.
//   Scratch ports and paths show as a default install shows them (127.0.0.1:4773/:4779,
//   ~/.openbots), rewritten in the page's text before a shot; nothing else is changed.
//   The pictures docs/showcase holds (SHOWCASE) are recompressed losslessly into OUT/showcase, and
//   copied into docs/showcase with --write-docs. Read every one before committing it.
//
//   node scripts/qa/readme-shots.ts --out /tmp/readme-shots [--t3-port 4861 --control-port 4862 --web-port 5261]
//     [--stack-step 10] [--write-docs] [--keep] [--stacks 1,2,3]   (--stacks 2,3: only those; --write-docs copies what the run took)
//   (stack 2 runs on those ports + the step, stack 3 on + twice the step)
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { newRoomMessageId } from "../../packages/bot-kit/src/control/rooms.ts";
import { PREFS_KEY } from "../../packages/bot-kit/src/prefs/index.ts";
import { parseWordList, privateWordsFile } from "../scan-private.mjs";
import { botsProviderInstanceConfig } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
import { writeExecutorConfig } from "../../apps/openbots/src/control/executor.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { startFakeExecutorHttp } from "./fake-executor-http.mjs";
import { devRoot, realHome } from "../lib/ownHome.mjs";
import { findNativeClaude, launcherClaudePath, nativeClaudeBin } from "../lib/nativeClaude.mjs";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    out: { type: "string", default: path.join(os.tmpdir(), "readme-shots") },
    "t3-port": { type: "string", default: "4861" },
    "control-port": { type: "string", default: "4862" },
    "web-port": { type: "string", default: "5261" },
    claude: { type: "string" },
    "stack-step": { type: "string", default: "10" },
    "write-docs": { type: "boolean", default: false },
    stacks: { type: "string", default: "1,2,3" },
    keep: { type: "boolean", default: false },
  },
});
const ports = { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! };
const stacks = new Set(values.stacks!.split(",").map((name) => name.trim()));
const step = Number(values["stack-step"]);
const shifted = (by: number) => ({ t3: String(Number(ports.t3) + by), control: String(Number(ports.control) + by), web: String(Number(ports.web) + by) });
const prodPorts = shifted(step);
const firstPorts = shifted(2 * step);
if (new Set([...Object.values(ports), ...Object.values(prodPorts), ...Object.values(firstPorts)]).size !== 9) throw new Error("--stack-step makes two stacks share a port");
// The owner's T3s, the shared dev stack and the owner's test installs.
const RESERVED = ["3773", "3774", "4773", "4779", "5174", "4412", "4883", "4889", "5284", "4983", "4989", "5384", "5083", "5089", "5484"];
for (const port of [...Object.values(ports), ...Object.values(prodPorts), ...Object.values(firstPorts)]) {
  if (RESERVED.includes(port)) throw new Error(`port ${port} is not this run's`);
}
const native = findNativeClaude(values.claude) as { path?: string; version?: string; error?: string };
if (!native.path) throw new Error(`no native Claude here (${native.error})`);
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async <A>(label: string, read: () => Promise<A>, ok: (value: A) => boolean, ms = 60_000): Promise<A> => {
  const deadline = Date.now() + ms;
  let last: A | undefined;
  while (Date.now() < deadline) {
    last = await read();
    if (ok(last)) return last;
    await sleep(400);
  }
  throw new Error(`timed out: ${label} (${JSON.stringify(last)?.slice(0, 400)})`);
};

// ---- the stub model ------------------------------------------------------------------------------
/** `delayMs`: the model "thinks" that long first, so a Bot is caught working (the Tasks page). */
type Reply = { readonly text?: string; readonly tool?: { readonly name: string; readonly input: Record<string, unknown> }; readonly delayMs?: number };
let folders: Record<string, string> = {};
const REPLIES: ReadonlyArray<{ readonly when: RegExp; readonly reply: () => Reply }> = [
  {
    when: /Prepare my morning brief/,
    reply: () => ({ text: "[ROUTINE_FAILURE] Google Calendar isn't connected\n\nI couldn't read today's calendar, so there's no brief yet. Give me Google Calendar in Apps and I'll run it again." }),
  },
  // Between the failed brief and today's plan, so the hero's first visible row is not the failure
  // (the failed brief belongs in the Bot panel and Tasks pictures, where it is the point).
  {
    when: /What did I say I'd read this week/,
    reply: () => ({
      text: [
        "Two things, from your notes:",
        "",
        "- The Q3 retro notes, before Thursday's planning",
        "- Research Analyst's venue shortlist for the offsite, when it lands",
        "",
        "Neither is due today.",
      ].join("\n"),
    }),
  },
  {
    when: /What does my day look like/,
    reply: () => ({
      text: [
        "Here's today:",
        "",
        "| Time | What | Walk in knowing |",
        "| --- | --- | --- |",
        "| 9:30 | Standup | Nothing new from you |",
        "| 11:00 | Q4 planning with Dana | She wants the budget sheet first |",
        "| 14:00 | Focus block | Nothing booked |",
        "| 16:30 | 1:1 with Sam | He asked about the offsite dates |",
        "",
        "Two things need you: Dana's budget sheet before 11, and an answer to Sam on the offsite. Want me to save this as today's plan?",
      ].join("\n"),
    }),
  },
  {
    when: /save it as today's plan/i,
    reply: () => ({
      text: "Saving it to notes/today.md.",
      tool: { name: "Write", input: { file_path: path.join(folders["chief-of-staff"] ?? "", "notes", "today.md"), content: "# Today\n\n- 11:00 Q4 planning: bring the budget sheet\n- 16:30 Sam: offsite dates\n" } },
    }),
  },
  {
    when: /folder for October's receipts/,
    reply: () => ({ text: "Making receipts/2026-10 for them.", tool: { name: "Bash", input: { command: "mkdir -p receipts/2026-10", description: "Make the October receipts folder" } } }),
  },
  {
    when: /What's slipping this week/,
    reply: () => ({ text: "Two things: the vendor contract is three days behind legal review, and the Q4 roadmap deck has no owner for the pricing slide. Everything else is on track." }),
  },
  {
    when: /train from Lisbon to Porto/,
    reply: () => ({ text: "The 9:09 Alfa Pendular gets you to Porto Campanhã at 11:58, 34 EUR in second class. There's a later one at 13:09 if you'd rather stay for lunch." }),
  },
  {
    when: /Reconcile October's card statement/,
    reply: () => ({ delayMs: 240_000, text: "Reconciled: 42 of 44 lines match a receipt. The two left are a 38 EUR taxi on Oct 9 and a 112 EUR dinner on Oct 21; I've asked their owners for receipts." }),
  },
  {
    when: /spend on travel in September/,
    reply: () => ({ text: "September travel came to 3,420 EUR across 11 receipts: flights 2,180, hotels 960, trains and taxis 280. Two receipts are still missing a project code." }),
  },
  // A room's wake: the envelope names the seat ("you=@Name"), so each member gets its own line.
  {
    when: /<room-[0-9a-f]+[^>]*>[\s\S]*you=@\S*Chief[\s\S]*Who books the flights/,
    reply: () => ({ text: "I will, once you approve the dates. Nothing is booked until then." }),
  },
  {
    when: /<room-[0-9a-f]+[^>]*>[\s\S]*you=@\S*Research[\s\S]*Lisbon/,
    reply: () => ({ text: "Lisbon fits. Three venues near the old town hold 8 people on Nov 12-14, and every office flies in under four hours. The best one is 410 EUR a night with a meeting room." }),
  },
  {
    when: /<room-[0-9a-f]+[^>]*>[\s\S]*you=@\S*Expense[\s\S]*Lisbon/,
    reply: () => ({ text: "At that venue it comes to about 9,200 EUR: rooms 3,280, flights 4,600, food and trains 1,320. That's under 10k with 800 to spare." }),
  },
  {
    when: /<room-[0-9a-f]+[^>]*>[\s\S]*you=@\S*Chief[\s\S]*Lisbon/,
    reply: () => ({ text: "Then Lisbon it is. I'll hold Nov 12-14 on everyone's calendar once you say go, and ask Sam to confirm the dates." }),
  },
  {
    when: /Where should we hold the offsite/,
    reply: () => ({
      text: [
        "Lisbon works best: three venues within walking distance of the old town, and flights from all three offices are under four hours.",
        "",
        "I'll ask Inbox Triage to draft the email to Ana. Nothing goes out until you say so.",
        "",
        "```openbots-handoff",
        JSON.stringify({ to: "inbox-triage", task: "Draft an email to Ana with the offsite plan below. Don't send it.", context: "Lisbon, Nov 12-14, 8 people.\nVenue shortlist: Palácio Chiado, LX Factory, Hotel Avenida.\nBudget: about 1,200 EUR a person.", reply: true }),
        "```",
      ].join("\n"),
    }),
  },
  // The handoff as Inbox Triage gets it (an envelope the launcher wrote), then the app request.
  {
    when: /<handoff-[^>]*>[\s\S]*Draft an email to Ana/,
    reply: () => ({ text: "Here's a draft for Ana. I didn't send it.\n\n> Hi Ana,\n>\n> Here's the plan for the offsite: Lisbon, Nov 12-14, for the 8 of us. The shortlist is Palácio Chiado, LX Factory and Hotel Avenida, at about 1,200 EUR a person.\n>\n> Could you hold those dates?" }),
  },
  {
    when: /Check my Gmail for new receipts/,
    reply: () => ({ text: `I can't reach Gmail yet: give me read access and I'll file the new receipts.\n\n\`\`\`openbots-app\n${JSON.stringify({ app: "gmail", why: "To find receipts in your mail and file them by month. I won't send anything.", access: ["read"] })}\n\`\`\`` }),
  },
];
// Chat titles (a call with no tools), from the chat's first message.
const TITLES: ReadonlyArray<readonly [RegExp, string]> = [
  [/Draft an email to Ana/, "Email to Ana"],
  [/offsite/i, "Offsite venue"],
  [/Gmail for new receipts/, "New receipts"],
  [/travel in September/, "September travel"],
  [/slipping this week/, "This week's risks"],
  [/train from Lisbon/, "Train to Porto"],
  [/October's receipts/, "October receipts"],
  [/morning brief/i, "Morning brief"],
];
const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((block) => (block && typeof block === "object" && (block as { type?: unknown }).type === "text" ? String((block as { text?: unknown }).text ?? "") : "")).join("\n") : "";
let requests = 0;
const stub = http.createServer((req, res) => {
  const chunks: Array<Buffer> = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", async () => {
    requests += 1;
    if (!(req.url ?? "").startsWith("/v1/messages") || (req.url ?? "").includes("count_tokens")) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 1200 }));
      return;
    }
    let body: { messages?: Array<{ role: string; content: unknown }>; tools?: Array<unknown>; model?: string } = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      // not JSON
    }
    const messages = body.messages ?? [];
    const last = messages.findLast((message) => message.role === "user" && textOf(message.content).trim() !== "");
    const lastIsToolResult = Array.isArray(messages.at(-1)?.content) && (messages.at(-1)!.content as Array<{ type?: string }>).some((block) => block?.type === "tool_result");
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
    const scripted = last ? REPLIES.find((entry) => entry.when.test(textOf(last.content))) : undefined;
    const title = () => TITLES.find(([when]) => messages.some((message) => when.test(textOf(message.content))))?.[1] ?? "Today's plan";
    const reply: Reply = !hasTools ? { text: title() } : lastIsToolResult ? { text: "Done." } : scripted ? scripted.reply() : { text: "On it." };
    if (reply.delayMs) await sleep(reply.delayMs);
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const usage = { input_tokens: 1800, output_tokens: 240, cache_creation_input_tokens: 0, cache_read_input_tokens: 9000 };
    send("message_start", { type: "message_start", message: { id: `msg_stub_${requests}`, type: "message", role: "assistant", model: body.model ?? "claude-stub", content: [], stop_reason: null, stop_sequence: null, usage } });
    let index = 0;
    if (reply.text) {
      send("content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } });
      send("content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text: reply.text } });
      send("content_block_stop", { type: "content_block_stop", index });
      index += 1;
    }
    if (reply.tool) {
      send("content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: `toolu_stub_${requests}`, name: reply.tool.name, input: {} } });
      send("content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(reply.tool.input) } });
      send("content_block_stop", { type: "content_block_stop", index });
    }
    send("message_delta", { type: "message_delta", delta: { stop_reason: reply.tool ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 240 } });
    send("message_stop", { type: "message_stop" });
    res.end();
  });
});
// Longer than the client keeps an idle socket: a socket the stub closed while Claude still holds it
// fails its next request (a retry, or "Couldn't reach Claude", in the chat).
stub.keepAliveTimeout = 600_000;
stub.headersTimeout = 610_000;
const stubUrl = await new Promise<string>((resolve) => stub.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(stub.address() as { port: number }).port}`)));
const STUB_ENV: Record<string, string> = {
  ANTHROPIC_BASE_URL: stubUrl,
  ANTHROPIC_API_KEY: "sk-ant-readme-shots-not-a-key",
  CLAUDE_CODE_USE_BEDROCK: "0",
  CLAUDE_CODE_USE_VERTEX: "0",
  // A busy host can drop a stub connection now and then: Claude retries it as it would a real one.
  CLAUDE_CODE_MAX_RETRIES: "3",
  DISABLE_TELEMETRY: "1",
  DISABLE_AUTOUPDATER: "1",
  DISABLE_ERROR_REPORTING: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
};

// ---- Web Push for Settings › This device: a push service that takes anything, and the browser's
// PushManager answering with its endpoint and a key (phone-loop-e2e.ts checks the real thing).
const pushService = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => res.writeHead(201).end());
});
const pushOrigin = await new Promise<string>((resolve) => pushService.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(pushService.address() as { port: number }).port}`)));
const device = crypto.createECDH("prime256v1");
device.generateKeys();
const PUSH_STUB = `(() => {
  const KEY = ${JSON.stringify({ p256dh: device.getPublicKey().toString("base64url"), auth: crypto.randomBytes(16).toString("base64url") })};
  const ENDPOINT = ${JSON.stringify(`${pushOrigin}/push/readme-shots`)};
  const toBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
  const toB64 = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
  const make = (serverKey) => ({
    endpoint: ENDPOINT,
    expirationTime: null,
    options: { applicationServerKey: toBytes(serverKey).buffer, userVisibleOnly: true },
    getKey: (name) => toBytes(KEY[name]).buffer,
    toJSON: () => ({ endpoint: ENDPOINT, expirationTime: null, keys: KEY }),
    unsubscribe: async () => { localStorage.removeItem("shots:push-key"); return true; },
  });
  try {
    Object.defineProperty(Notification, "permission", { get: () => "granted", configurable: true });
    Notification.requestPermission = async () => "granted";
  } catch {}
  if (typeof PushManager === "undefined") return;
  PushManager.prototype.subscribe = async function (options) {
    const key = options.applicationServerKey;
    const b64 = toB64(key instanceof Uint8Array ? key : new Uint8Array(key));
    localStorage.setItem("shots:push-key", b64);
    return make(b64);
  };
  PushManager.prototype.getSubscription = async function () {
    const b64 = localStorage.getItem("shots:push-key");
    return b64 ? make(b64) : null;
  };
})();`;

/** Every picture docs/showcase holds: the README's and the user guides'. */
const SHOWCASE = [
  "web-chat-approval-1440-dark.png",
  "phone-home-390-dark.png",
  "tasks-1440-dark.png",
  "new-bot-templates-1440-dark.png",
  "bot-panel-1440-dark.png",
  "bot-settings-1440-dark.png",
  "details-routines-1440-dark.png",
  "approval-card-1440-dark.png",
  "connect-apps-1440-light.png",
  "connect-01b-app-request-card-1440-light.png",
  "connect-02b-grant-dialog-1440-light.png",
  "room-1440-dark.png",
  "handoff-01-card-1440-dark.png",
  "handoff-02-answer-waits-1440-dark.png",
  "openbot-first-run-1440-dark.png",
  "settings-appearance-1440-warm.png",
  "phone-chat-approval-390-dark.png",
  "phone-room-390-dark.png",
  "this-device-390-dark.png",
  "offline-390-dark.png",
];

// ---- privacy: what no shot may show ---------------------------------------------------------------
const COMPUTER = "openbots-demo";
const OWNER = "Alex";
const privateRules: Array<{ label: string; test: (text: string) => boolean }> = (() => {
  const words = privateWordsFile({ ...process.env, OPEN_BOTS_DEV_DIR: process.env.OPEN_BOTS_DEV_DIR ?? devRoot() });
  try {
    return parseWordList(fs.readFileSync(words, "utf8"));
  } catch {
    say("no private-word list here: the shots are checked for this machine's names and folders only");
    return [];
  }
})();
const hostWords = [os.hostname(), os.hostname().split(".")[0]!, os.userInfo().username, realHome()].filter((word) => word.length >= 3);
/** The first private thing in `text`, by label (never the word itself), or null. */
const privateHit = (text: string, scratchDir: string): string | null => {
  const lower = text.toLowerCase();
  for (const word of hostWords) if (lower.includes(word.toLowerCase())) return "this machine's host, user or home name";
  if (text.includes(scratchDir) || /\/tmp\//.test(text)) return "a scratch path";
  for (const rule of privateRules) if (rule.test(text)) return rule.label;
  return null;
};
/** A time zone where it is about 10:00 now (a real city, so no "GMT-8" shows anywhere). */
const WORKDAY_ZONES = ["Pacific/Honolulu", "America/Anchorage", "America/Los_Angeles", "America/Denver", "America/Chicago", "America/New_York", "America/Sao_Paulo", "Atlantic/Azores", "Europe/London", "Europe/Berlin", "Europe/Athens", "Europe/Istanbul", "Asia/Dubai", "Asia/Karachi", "Asia/Dhaka", "Asia/Bangkok", "Asia/Singapore", "Asia/Tokyo", "Australia/Brisbane", "Pacific/Noumea", "Pacific/Auckland"];
const hourIn = (zone: string) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "numeric", hourCycle: "h23" }).format(new Date())) + new Date().getMinutes() / 60;
const workdayZone = WORKDAY_ZONES.reduce((best, zone) => (Math.abs(hourIn(zone) - 10.5) < Math.abs(hourIn(best) - 10.5) ? zone : best));

// ---- scratch state, the server's name ------------------------------------------------------------
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-readme-shots-")));
fs.chmodSync(scratch, 0o700);
const bin = path.join(scratch, "bin");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "hostnamectl"), `#!/bin/sh\necho ${COMPUTER}\n`, { mode: 0o755 });
const devTools = path.join(devRoot(), "tools");
const systemPath = "/usr/local/bin:/usr/bin:/bin";
const baseEnv = (): Record<string, string | undefined> => {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const name of Object.keys(env)) if ((name.startsWith("OPEN_BOTS_") && name !== "OPEN_BOTS_CACHE_DIR") || name === "CLAUDE_CONFIG_DIR" || name === "CODEX_HOME") delete env[name];
  return env;
};
const devState = path.join(scratch, "dev");
fs.mkdirSync(devState, { mode: 0o700 });
if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(devState, "tools"), { recursive: true });
// OPEN_BOTS_DEV_ROOM_ESTIMATED_IN_ROW: the room host reads no seat turn's tokens today (the script client's
// threadUsage keeps only numeric tokens), so without it the room pauses after two turns, before its shot.
// `claude` is the native binary itself (nativeClaudeBin refuses otherwise): never a wrapper on PATH.
const claudeBin = nativeClaudeBin(native.path, path.join(scratch, "claude-bin"), `${bin}:${systemPath}`);
// OPEN_BOTS_CLAUDE_SETTINGS: none, so no provider setting of this computer's owner reaches the Bots (a look would write it in).
const devEnv = { ...baseEnv(), ...STUB_ENV, PATH: `${bin}:${claudeBin}:${systemPath}`, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_ROOM_ESTIMATED_IN_ROW: "1000", OPEN_BOTS_DEV_DIR: devState, OPEN_BOTS_CLAUDE_SETTINGS: path.join(scratch, "no-claude-settings.json"), OPEN_BOTS_WEBPUSH_TEST_SERVICE: pushOrigin, OPEN_BOTS_SERVER_PORT: ports.t3, OPEN_BOTS_CONTROL_PORT: ports.control, OPEN_BOTS_WEB_PORT: ports.web };
const prodState = path.join(scratch, "prod");
fs.mkdirSync(prodState, { mode: 0o700 });
if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(prodState, "tools"), { recursive: true });
const prodEnv = { ...baseEnv(), PATH: `${bin}:${systemPath}`, OPEN_BOTS_HOME: prodState };
const launcher = (env: Record<string, string | undefined>, ...args: Array<string>) =>
  execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const dev = (...args: Array<string>) => launcher(devEnv, "--dev", ...args);
const prod = (...args: Array<string>) => launcher(prodEnv, ...args);
const pairLink = (text: string) => /open: (\S+)/.exec(text)?.[1] ?? null;
const t3Url = `http://127.0.0.1:${ports.t3}`;
const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(dev("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
/**
 * How often the launcher's looks wrote claude-bots (its log says it once the write is done). A look rewrites an
 * instance that isn't as the launcher wants it; the server then ends its turns, and until it is probed again a new Bot gets another provider.
 */
const launcherWrites = () => {
  try {
    return fs.readFileSync(path.join(devState, "logs", "supervisor.log"), "utf8").split("\n").filter((line) => /providers: (registered|updated) claude-bots/.test(line)).length;
  } catch {
    return 0;
  }
};
const operate = () => t3("orchestration:operate", "orchestration:read");

type Chrome = { send: (method: string, params?: Record<string, unknown>) => Promise<unknown>; newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void };
let chrome = null as Chrome | null;
type Page = {
  goto: (url: string) => Promise<unknown>;
  waitFor: (selector: string, options?: { timeout?: number }) => Promise<unknown>;
  evaluate: (expression: string) => Promise<unknown>;
  click: (selector: string) => Promise<void>;
  screenshot: (file: string) => Promise<string>;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  close: () => Promise<void>;
};
/** Every shot's page, with T3's surface grain off (a 3.5% noise the eye can't see at a glance, but
 *  it makes each PNG up to ~2 MB): `--surface-grain: none` before the app's first paint. Off stack 3,
 *  OpenBot counts as made in this browser already, so its first visit makes no Bot. */
const newPage = async (options: Record<string, unknown>) => {
  const page = await chrome!.newPage(options);
  await page.send("Emulation.setTimezoneOverride", { timezoneId: workdayZone });
  const take = page.screenshot.bind(page);
  page.screenshot = async (file: string) => {
    const text = (await page.evaluate(`[document.title, document.body.innerText, ...[...document.querySelectorAll("input, textarea")].map((el) => el.value), ...[...document.querySelectorAll("[title], [aria-label], img[alt]")].map((el) => (el.getAttribute("title") ?? "") + " " + (el.getAttribute("aria-label") ?? "") + " " + (el.getAttribute("alt") ?? ""))].join("\\n")`)) as string;
    const hit = privateHit(text, scratch);
    if (hit) throw new Error(`${path.basename(file)} would show ${hit}: not taken`);
    return take(file);
  };
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `document.addEventListener("DOMContentLoaded", () => { const style = document.createElement("style"); style.textContent = ":root { --surface-grain: none !important; }"; document.head.append(style); });
if (location.port !== ${JSON.stringify(firstPorts.web)} && localStorage.getItem(${JSON.stringify(PREFS_KEY)}) === null) localStorage.setItem(${JSON.stringify(PREFS_KEY)}, JSON.stringify({ welcome: { openBotAt: "2026-10-01T00:00:00.000Z" } }));`,
  });
  return page;
};
let firstUp = false;
let fakeApps: { url: string; close: () => Promise<void> } | null = null;
let devUp = false;
let prodUp = false;
/** A shot's region (CSS px) cropped out of a full-page shot, with ImageMagick. */
const crop = (file: string, into: string, box: { x: number; y: number; width: number; height: number }, scale = 1) =>
  execFileSync("convert", [file, "-crop", `${Math.round(box.width * scale)}x${Math.round(box.height * scale)}+${Math.round(box.x * scale)}+${Math.round(box.y * scale)}`, "+repage", into]);
/** Shows text the way a default install shows it (its ports, `~/.openbots`): text nodes only. */
const asDefaultInstall = (page: Page, swaps: ReadonlyArray<readonly [string, string]>) =>
  page.evaluate(`(() => {
    const swaps = ${JSON.stringify(swaps)};
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) for (const [from, to] of swaps) if (node.nodeValue.includes(from)) node.nodeValue = node.nodeValue.split(from).join(to);
  })()`);
const rectOf = async (page: Page, selector: string, pad = 0) =>
  (await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.max(0, r.x - ${pad}), y: Math.max(0, r.y - ${pad}), width: r.width + ${pad * 2}, height: r.height + ${pad * 2} }; })()`)) as { x: number; y: number; width: number; height: number } | null;

try {
  chrome = (await launchChrome()) as Chrome;
  if (stacks.has("1")) {
    // ---- 1. the dev stack on the stub ------------------------------------------------------------------
    say(`dev stack: server :${ports.t3}, launcher :${ports.control}, web :${ports.web}; stub ${stubUrl}; Claude ${native.version}; state ${scratch}`);
    // The service worker on, as an installed app has it (Settings › This device needs it).
    dev("start", "--with-claude", "--service-worker", "--port", ports.t3, "--web-port", ports.web, "--control-port", ports.control);
    devUp = true;
    const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(devState, "control", "token"), "utf8").trim() });
    // Settings › General › Your name: the owner row shows a person, not the computer's name.
    const named = await control.owner.set(OWNER);
    if (!named.ok) throw new Error(`owner: ${named.error}`);
    // The launcher's first look registers claude-bots itself: its write must not land on the registration below.
    await until("the launcher's first look registered claude-bots", async () => launcherWrites(), (writes) => writes > 0, 100_000);
    const ensured = await control.ensureBotsProvider();
    if (!ensured.ok) throw new Error(`ensure: ${ensured.error}`);
    const settingsFile = path.join(ensured.value.configDir, "settings.json");
    const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as Record<string, unknown> & { env?: Record<string, string> };
    settings.env = { ...(settings.env ?? {}), ...STUB_ENV };
    settings.skipWebFetchPreflight = true;
    fs.writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
    const info = await control.ensureBotsProvider();
    if (!info.ok) throw new Error(`ensure: ${info.error}`);
    const environment = [...info.value.providerEnvironment.map((entry) => (entry.name === "PATH" ? { name: "PATH", value: launcherClaudePath(native.path!, entry.value) } : entry)), ...Object.entries(STUB_ENV).map(([name, value]) => ({ name, value }))];
    await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(info.value.configDir, environment, true)));
    await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) => client.refreshProvider("claude-bots"));
    say(`bots models: ${JSON.stringify(info.value.models)}`);

    const page = await newPage({ width: 1440, height: 900, dark: true });
    const web = `http://127.0.0.1:${ports.web}`;
    await page.goto(pairLink(dev("pair", "--web-port", ports.web))!);
    await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
    await sleep(3000);

    // Four Bots from the templates through Customize (intro skipped: no first message; the preview's
    // Create would send the intro), then the New Bot page for the guide.
    const TEMPLATES = ["chief-of-staff", "inbox-triage", "research-analyst", "expense-manager", "project-tracker", "travel-planner"];
    for (const template of TEMPLATES) {
      await page.goto(`${web}/bots/new`);
      // The row opens its preview; Customize is there (the row has no "⋯").
      await page.waitFor(`[data-testid=template-create-${template}]`);
      await page.click(`[data-testid=template-create-${template}]`);
      await page.waitFor("[data-testid=template-preview-customize]");
      await page.click("[data-testid=template-preview-customize]");
      await page.waitFor("[data-testid=create-bot]");
      await sleep(800);
      await page.click("[data-testid=more-options-toggle]");
      await sleep(400);
      const skip = await page.evaluate(`document.querySelector('[data-testid=skip-intro]')?.getAttribute('aria-checked') ?? document.querySelector('[data-testid=skip-intro]')?.getAttribute('data-checked')`);
      if (skip !== "true" && skip !== "") await page.click("[data-testid=skip-intro]");
      await page.click("[data-testid=create-bot]");
      await until(`${template} created`, () => page.evaluate("location.pathname") as Promise<string>, (where) => typeof where === "string" && where.startsWith(`/bots/${template}`), 60_000);
      await sleep(1500);
      say(`made ${template}`);
    }
    // New Bot: a dialog over the app, its templates down to the fold.
    await page.goto(`${web}/bots/new`);
    await page.waitFor("[data-testid=template-create-chief-of-staff]");
    await sleep(1500);
    await page.evaluate("document.activeElement?.blur()");
    const gallery = path.join(out, "new-bot-templates-full-1440-dark.png");
    await page.screenshot(gallery);
    const galleryDialog = await rectOf(page, "[role=dialog]", 24);
    if (galleryDialog) crop(gallery, path.join(out, "new-bot-templates-1440-dark.png"), galleryDialog);

    const listing = await control.listBots();
    if (!listing.ok) throw new Error(`list: ${listing.error}`);
    folders = Object.fromEntries(TEMPLATES.map((slug) => [slug, path.join(listing.value.root, slug)]));
    type State = { homeThreadId: string; projectId: string; model: string | null; providerInstanceId: string | null; placement: Record<string, unknown> };
    const states: Record<string, State> = {};
    const PLACEMENT: Record<string, Record<string, unknown>> = {
      "chief-of-staff": { section: "Daily", pinned: true, hidden: false, label: null },
      "inbox-triage": { section: "Daily", pinned: true, hidden: false, label: "Priority" },
      "research-analyst": { section: "Work", pinned: true, hidden: false, label: "Offsite" },
      "expense-manager": { section: "Personal", pinned: false, hidden: false, label: null },
      "project-tracker": { section: "Work", pinned: false, hidden: false, label: null },
      "travel-planner": { section: "Personal", pinned: false, hidden: false, label: null },
    };
    for (const slug of TEMPLATES) {
      const read = await control.botState(slug);
      if (!read.ok) throw new Error(`state ${slug}: ${read.error}`);
      const state = read.value as State;
      const put = await control.putBotState(slug, { ...state, placement: { ...state.placement, ...PLACEMENT[slug] }, updatedAt: new Date().toISOString() }, { ifMatch: read.etag ?? null });
      if (!put.ok) throw new Error(`placement ${slug}: ${put.error}`);
      states[slug] = state;
      say(`${slug}: ${state.providerInstanceId}/${state.model}, home ${state.homeThreadId}`);
    }
    const elsewhere = TEMPLATES.filter((slug) => states[slug]!.providerInstanceId !== "claude-bots");
    if (elsewhere.length > 0) throw new Error(`the create form picked another provider than claude-bots for ${elsewhere.join(", ")} (the launcher wrote claude-bots ${launcherWrites()} times)`);
    // Chief of Staff and Inbox Triage on "Ask first" (Settings › Permissions), so a file change and a
    // command each wait on a card; the others keep the default (only important things ask).
    for (const slug of ["chief-of-staff", "inbox-triage"]) {
      const level = await control.permissions.setBot(slug, "ask");
      if (!level.ok) throw new Error(`permissions ${slug}: ${level.error}`);
    }

    // Memory: what the Bots learned so far.
    const memory: Record<string, { readonly memory: string; readonly user: string }> = {
      "chief-of-staff": {
        memory: "# Memory\n\n## Open loops\n\n- 2026-10-16: Send Sam the offsite dates by Friday.\n- 2026-10-15: Dana wants the Q4 budget sheet before planning.\n\n## Preferences\n\n- 2026-10-14: Morning brief under 15 lines, decisions first.\n",
        user: "- Name: Alex\n- Role and team: Head of Operations\n- Time zone and working hours: Europe/Lisbon, 9:00-18:00\n- People who always get a fast reply: Dana, Sam\n- Meetings that can always be declined: vendor demos\n",
      },
      "inbox-triage": { memory: "# Memory\n\n- 2026-10-15: Newsletters go to the digest, never the inbox.\n- 2026-10-14: Receipts are kept by month.\n", user: "- Name: Alex\n" },
      "research-analyst": { memory: "# Memory\n\n- 2026-10-16: Offsite: 8 people, Nov 12-14, about 1,200 EUR each.\n", user: "- Name: Alex\n" },
    };
    for (const [slug, files] of Object.entries(memory)) {
      for (const [file, contents] of [["MEMORY.md", files.memory], ["USER.md", files.user]] as const) {
        const current = await control.memoryFile(slug, file);
        const saved = await control.putMemoryFile(slug, file, contents, { ifMatch: current.ok ? (current.etag ?? null) : null });
        if (!saved.ok) say(`memory ${slug}/${file}: ${saved.error}`);
      }
    }

    const chatOf = (slug: string) => withT3Script(operate(), (client) => client.threadChat(states[slug]!.homeThreadId));
    const quiet = (slug: string, ms = 90_000) => until(`${slug} quiet`, () => chatOf(slug), (chat) => !chat.activity.working, ms);
    const cardIn = (slug: string, ms = 90_000) => until(`${slug} card`, () => chatOf(slug), (chat) => chat.pending.approvals.some((approval) => approval.live), ms);

    // A routine that ran and failed (the morning brief, without Calendar).
    const routines = await withT3Script(operate(), (client) => client.listRoutines);
    const brief = routines.find((routine) => routine.title === "Morning brief");
    if (brief) {
      await withT3Script(operate(), (client) => client.setScheduledTaskEnabled(brief.id, true));
      await withT3Script(operate(), (client) => client.runRoutineNow(brief.id));
      await sleep(3000);
      await quiet("chief-of-staff");
    } else say("no Morning brief routine found");

    // The fake Executor (dev only, no sign-in): Gmail and Calendar signed in, Slack not. After the Bots
    // are made, so no template gets an app; before the chats, so the app request can be answered.
    const fixture = JSON.parse(fs.readFileSync(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"), "utf8")) as { apps: Array<Record<string, unknown>>; accountInfo: Record<string, Record<string, unknown>> };
    fixture.apps = fixture.apps.filter((app) => ["gmail", "google-calendar", "slack"].includes(String(app.slug)));
    fixture.accountInfo.acc_fake_work_mail = { ...fixture.accountInfo.acc_fake_work_mail, label: "alex@example.com" };
    const fixtureFile = path.join(scratch, "executor-fixture.json");
    fs.writeFileSync(fixtureFile, JSON.stringify(fixture));
    dev("executor", "setup", "--fake", "--fixture", fixtureFile);
    await until("the fake Executor answers", () => control.executor(), (read) => read.ok && read.value.configured && read.value.reachable, 60_000);

    // Conversations.
    const send = (slug: string, text: string) => withT3Script(operate(), (client) => client.send(states[slug]!.homeThreadId, text));
    await send("research-analyst", "Where should we hold the offsite? Lisbon or Porto, 8 people, mid November.");
    await send("expense-manager", "How much did we spend on travel in September?");
    await send("project-tracker", "What's slipping this week?");
    await send("travel-planner", "Find me a train from Lisbon to Porto on Nov 15, in the morning.");
    await quiet("project-tracker");
    await quiet("travel-planner");
    await quiet("research-analyst");
    await quiet("expense-manager");
    await send("expense-manager", "Check my Gmail for new receipts.");
    await quiet("expense-manager");

    const devSwaps = [[devState, "~/.openbots"]] as const;
    // The handoff: its card in Research Analyst's chat, Send once, then Inbox Triage's answer waiting.
    const handoffShot = async (file: string, above: number) => {
      await sleep(1500);
      await asDefaultInstall(page, devSwaps);
      const full = path.join(os.tmpdir(), `readme-shots-handoff-${process.pid}.png`);
      await page.screenshot(full);
      // A waiting card is docked above the composer; its answer is in the feed, under the reply that handed it off.
      const box = (await page.evaluate(`(() => { const card = document.querySelector('[data-testid=handoff-card]'); if (!card) return null; const r = card.getBoundingClientRect(); const top = Math.max(0, r.y - ${above}); const composer = document.querySelector('[data-testid=composer]')?.getBoundingClientRect(); const docked = composer && composer.top >= r.bottom - 24 && composer.top - r.bottom < 40; const left = Math.max(0, Math.min(r.x, docked ? composer.left : r.x) - 16); const right = Math.max(r.right, docked ? composer.right : r.right) + 16; const bottom = docked ? composer.bottom : r.bottom; return { x: left, y: top, width: right - left, height: bottom - top + 16 }; })()`)) as { x: number; y: number; width: number; height: number } | null;
      if (box) crop(full, path.join(out, file), box);
      fs.rmSync(full, { force: true });
    };
    await page.goto(`${web}/bots/research-analyst`);
    await page.waitFor("[data-testid=handoff-card] [data-action=send]", { timeout: 60_000 });
    await handoffShot("handoff-01-card-1440-dark.png", 8);
    await page.click("[data-testid=handoff-card] [data-action=send]");
    await page.waitFor("[data-testid=handoff-card] [data-action=send-answer]", { timeout: 180_000 });
    await handoffShot("handoff-02-answer-waits-1440-dark.png", 8);

    // The app request and its grant dialog, in the light theme.
    const light = await newPage({ width: 1440, height: 900, dark: false });
    await light.goto(`${web}/bots/expense-manager`);
    await light.waitFor("[data-testid=app-request-card]", { timeout: 60_000 }).catch(async () => {
      say(`no app request card yet: ${JSON.stringify(await light.evaluate("document.querySelector('[data-testid=main-pane]')?.innerText"))?.slice(0, 600)}`);
      // A turn that couldn't reach the stub (a busy host): its own Try again, once.
      await light.evaluate("[...document.querySelectorAll('button')].find((el) => el.innerText.trim() === 'Try again')?.click()");
      await light.waitFor("[data-testid=app-request-card]", { timeout: 120_000 });
    });
    await sleep(2000);
    const lightFull = path.join(os.tmpdir(), `readme-shots-light-${process.pid}.png`);
    await light.screenshot(lightFull);
    const request = (await light.evaluate(`(() => { const card = document.querySelector('[data-testid=app-request-card]'); if (!card) return null; const r = card.getBoundingClientRect(); const top = Math.max(0, r.y - 110); return { x: Math.max(0, r.x - 16), y: top, width: r.width + 32, height: r.bottom - top + 16 }; })()`)) as { x: number; y: number; width: number; height: number } | null;
    if (request) crop(lightFull, path.join(out, "connect-01b-app-request-card-1440-light.png"), request);
    await light.click("[data-testid=app-request-give]");
    await light.waitFor("[data-testid=app-grant-dialog]", { timeout: 30_000 });
    await sleep(1500);
    await light.screenshot(lightFull);
    const grant = await rectOf(light, "[data-testid=app-grant-dialog]", 16);
    if (grant) crop(lightFull, path.join(out, "connect-02b-grant-dialog-1440-light.png"), grant);
    fs.rmSync(lightFull, { force: true });
    await light.close();

    await send("inbox-triage", "Make a folder for October's receipts.");
    await cardIn("inbox-triage");
    await send("chief-of-staff", "What did I say I'd read this week?");
    await quiet("chief-of-staff");
    await send("chief-of-staff", "What does my day look like?");
    await quiet("chief-of-staff");
    await send("chief-of-staff", "Yes, save it as today's plan.");
    await cardIn("chief-of-staff");
    await sleep(2000);

    // ---- shots: desktop ------------------------------------------------------------------------------
    await page.goto(`${web}/bots/chief-of-staff`);
    await page.waitFor("[data-testid=approval-card]", { timeout: 30_000 });
    await sleep(4000);
    // Opened once, then again: the first open marks the chat read, so the hero has no "New" line
    // (the chat would open at it, mid-way, on the failed brief: useUnreadLine.ts).
    await page.goto(`${web}/bots/chief-of-staff`);
    await page.waitFor("[data-testid=approval-card]", { timeout: 30_000 });
    await sleep(4000);
    await asDefaultInstall(page, devSwaps);
    await sleep(300);
    // The hero opens on work, not on a failure: its first row in view must not be the failed brief.
    const firstRow = (await page.evaluate(`(() => { const top = document.querySelector('[data-testid=chat-pill-toggle]')?.getBoundingClientRect().bottom ?? 56; const row = [...document.querySelectorAll('[data-testid=main-pane] [data-row]')].find((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.bottom > top + 8; }); return row ? { kind: row.getAttribute('data-row'), text: row.innerText.slice(0, 200) } : null; })()`)) as { kind: string | null; text: string } | null;
    if (firstRow === null || firstRow.kind === "error" || firstRow.kind === "unread" || /failed|couldn't/i.test(firstRow.text)) throw new Error(`the hero's first visible row is a failure or missing: ${JSON.stringify(firstRow)}`);
    say(`hero's first row: ${firstRow.kind}: ${firstRow.text.split("\n")[0]}`);
    const hero = path.join(out, "web-chat-approval-1440-dark.png");
    await page.screenshot(hero);
    // The card is docked on the composer: the crop takes both, so its foot isn't cut.
    const card = await rectOf(page, "[data-testid=approval-card]", 12);
    const composer = await rectOf(page, "[data-testid=composer]", 12);
    if (card) {
      const bottom = composer && composer.y >= card.y ? composer.y + composer.height : card.y + card.height;
      const left = Math.min(card.x, composer?.x ?? card.x);
      const right = Math.max(card.x + card.width, composer ? composer.x + composer.width : 0);
      crop(hero, path.join(out, "approval-card-1440-dark.png"), { x: left, y: card.y, width: right - left, height: bottom - card.y });
    }
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    // The Bot panel is closed at rest (simplify-v04 change 1), so the hero has none: the header's toggle
    // opens it (shell design §5: Needs you, the screen, Routines and the safety foot).
    await page.click('[aria-label="Toggle details"]');
    await page.waitFor("[data-testid=details-pane]", { timeout: 30_000 });
    await page.waitFor("[data-testid=details-routines]", { timeout: 30_000 });
    await sleep(2000);
    await asDefaultInstall(page, devSwaps);
    await sleep(300);
    const withPanel = path.join(out, "bot-panel-1440-dark.png");
    await page.screenshot(withPanel);
    const details = await rectOf(page, "[data-testid=details-pane]");
    if (details) crop(withPanel, path.join(out, "details-pane-1440-dark.png"), details);
    // The panel down to its safety line (routines.md): what needs you, the screen, the routines.
    const foot = await rectOf(page, "[data-testid=details-safety]", 16);
    if (details) crop(withPanel, path.join(out, "details-routines-1440-dark.png"), { x: details.x, y: details.y, width: details.width, height: Math.min(details.height, foot ? foot.y + foot.height - details.y : details.height) });
    say(`texts: ${JSON.stringify(await page.evaluate("[document.querySelector('[data-testid=account-row]')?.innerText, document.querySelector('[data-testid=composer]')?.innerText, document.querySelector('[data-testid=details-safety]')?.innerText, document.querySelector('[data-testid=details-routines]')?.innerText]"))}`);
    // The panel's Advanced tab: profile, rules, permissions, memory and the rest, one row each.
    await page.click("[data-testid=bot-panel-tab-advanced]");
    await page.waitFor("[data-testid=advanced-profile]", { timeout: 30_000 });
    await sleep(1200);
    await asDefaultInstall(page, devSwaps);
    await sleep(300);
    await page.screenshot(path.join(out, "bot-settings-1440-dark.png"));
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(800);

    // Settings › General in Warm: the five theme tiles, and the name the Bots call you on this computer.
    // Notifications allowed in this browser, as on a computer that said yes once.
    await chrome!.send("Browser.grantPermissions", { origin: web, permissions: ["notifications"] });
    await page.goto(`${web}/settings`);
    await page.waitFor("[data-testid=theme-tile][data-value=warm]", { timeout: 30_000 });
    await page.click("[data-testid=theme-tile][data-value=warm]");
    await sleep(1500);
    await page.evaluate("document.activeElement?.blur(); for (const el of document.querySelectorAll('[role=dialog] *')) if (el.scrollTop > 0) el.scrollTop = 0;");
    await sleep(500);
    await asDefaultInstall(page, devSwaps);
    const general = (await page.evaluate("document.querySelector('[role=dialog]')?.innerText ?? ''")) as string;
    if (!general.includes(`on ${COMPUTER}`)) throw new Error(`Settings doesn't say "on ${COMPUTER}": the server's computer name isn't the stand-in`);
    await page.screenshot(path.join(out, "settings-appearance-1440-warm.png"));
    // Back to the computer's own look (dark here) for every later shot: the choice is this browser's.
    await page.click("[data-testid=theme-tile][data-value=system]");
    await sleep(800);
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });

    // Tasks: what waits on you (two cards and a handoff's answer), what is working (Expense Manager,
    // caught mid-turn: the stub holds its reply), and what finished today.
    await send("expense-manager", "Reconcile October's card statement against the receipts.");
    await until("expense-manager working", () => chatOf("expense-manager"), (chat) => chat.activity.working, 60_000);
    await page.goto(`${web}/tasks`);
    await page.waitFor("[data-testid=task-row]", { timeout: 30_000 });
    await sleep(3000);
    await page.evaluate("document.activeElement?.blur()");
    await asDefaultInstall(page, devSwaps);
    await page.screenshot(path.join(out, "tasks-1440-dark.png"));
    say(`tasks: ${JSON.stringify(await page.evaluate("document.querySelector('[data-testid=tasks-page]')?.innerText"))}`);

    // ---- shots: phone ----------------------------------------------------------------------------------
    const phone = await newPage({ width: 390, height: 844, dark: true });
    await phone.goto(`${web}/`);
    await phone.waitFor("[data-testid=roster]", { timeout: 30_000 });
    await sleep(3500);
    await phone.screenshot(path.join(out, "phone-home-390-dark.png"));
    await phone.goto(`${web}/bots/chief-of-staff`);
    await phone.waitFor("[data-testid=approval-card]", { timeout: 30_000 });
    await sleep(3500);
    await asDefaultInstall(phone, devSwaps);
    await sleep(300);
    await phone.screenshot(path.join(out, "phone-chat-approval-390-dark.png"));

    // A room: three of the Bots, two mentioned, then the lead on its own.
    const made = await control.rooms.create({ name: "Offsite", purpose: "Plan the November offsite", bots: ["chief-of-staff", "research-analyst", "expense-manager"], lead: "chief-of-staff" });
    if (!made.ok) throw new Error(`room: ${made.error}`);
    const room = made.value;
    const mention = (slug: string) => `@${room.members.find((member) => member.slug === slug)!.mentionName}`;
    const replies = async () => {
      const log = await control.rooms.log(room.slug);
      return log.ok ? log.value.filter((line) => line.kind === "reply").length : 0;
    };
    const roomSay = async (text: string, after: number) => {
      const posted = await control.rooms.post(room.slug, { id: newRoomMessageId(Date.now(), (count) => crypto.getRandomValues(new Uint8Array(count))), text });
      if (!posted.ok) throw new Error(`room post: ${posted.error}`);
      await until(`${after} room replies`, replies, (count) => count >= after, 180_000);
    };
    await roomSay(`${mention("research-analyst")} ${mention("expense-manager")} can we do the offsite in Lisbon for under 10k?`, 2);
    await roomSay("Good. Lisbon then?", 3);
    await sleep(2000);
    await page.goto(`${web}/rooms/${room.slug}`);
    await page.waitFor("[data-testid=room-feed]", { timeout: 30_000 });
    await sleep(3500);
    // The phone first: the turn below adds a line its screen has no room for.
    await phone.goto(`${web}/rooms/${room.slug}`);
    await phone.waitFor("[data-testid=room-feed]", { timeout: 30_000 });
    await sleep(3500);
    await phone.screenshot(path.join(out, "phone-room-390-dark.png"));
    // Then a question that names nobody: the lead answers it. The desktop shot is taken at rest, after.
    const before = await replies();
    const asked = await control.rooms.post(room.slug, { id: newRoomMessageId(Date.now(), (count) => crypto.getRandomValues(new Uint8Array(count))), text: "Who books the flights?" });
    if (!asked.ok) throw new Error(`room post: ${asked.error}`);
    await until(`${before + 1} room replies`, replies, (count) => count > before, 180_000);
    await sleep(3000);
    await page.evaluate("document.activeElement?.blur()");
    await page.screenshot(path.join(out, "room-1440-dark.png"));
    say(`room texts: ${JSON.stringify(await page.evaluate("document.querySelector('[data-testid=room-feed]')?.innerText"))}`);
    await phone.close();

    // Settings › This device on a phone, pushes turned on.
    await chrome!.send("Browser.grantPermissions", { origin: web, permissions: ["notifications"] });
    const device390 = await newPage({ width: 390, height: 844, dark: true });
    await device390.send("Page.addScriptToEvaluateOnNewDocument", { source: PUSH_STUB });
    await device390.goto(`${web}/settings#this-device`);
    await device390.waitFor("[data-testid=device-push]", { timeout: 30_000 });
    await device390.evaluate("navigator.serviceWorker.ready.then(() => true)");
    await sleep(1500);
    await device390.click("[data-testid=device-push]");
    await device390.waitFor("[data-testid=device-reply-offer]", { timeout: 30_000 });
    await sleep(1500);
    await device390.evaluate(`document.querySelector("[data-testid=settings-this-device]")?.scrollIntoView({ block: "start" })`);
    await sleep(500);
    await device390.screenshot(path.join(out, "this-device-390-dark.png"));
    await device390.close();

    await page.close();
    dev("stop");
    devUp = false;

  }
  if (stacks.has("2")) {
    // ---- 2. a fresh normal-mode install: its saved app with OpenBots stopped ----------------------------
    prod("start", "--port", prodPorts.t3, "--web-port", prodPorts.web, "--control-port", prodPorts.control);
    prodUp = true;
    // Your name here too: the saved app's phone header shows the owner's initials.
    const prodControl = controlPaths(resolveLayout({ dev: false, env: prodEnv }), { env: prodEnv });
    const prodNamed = await makeControlClient({ url: `http://127.0.0.1:${prodPorts.control}`, token: fs.readFileSync(path.join(prodControl.controlDir, "token"), "utf8").trim() }).owner.set(OWNER);
    if (!prodNamed.ok) say(`owner (prod): ${prodNamed.error}`);
    const prodWeb = `http://127.0.0.1:${prodPorts.web}`;
    const fresh = await newPage({ width: 1440, height: 900, dark: true });
    await fresh.goto(pairLink(prod("pair"))!);
    // Setup shows only while something keeps Bots from running; on a host where Claude Code is
    // found, nothing does, so the pairing opens the app and setup has no picture.
    await fresh.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
    await fresh.close();
    const saved = await newPage({ width: 390, height: 844, dark: true });
    await saved.goto(`${prodWeb}/`);
    await saved.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
    await saved.evaluate("navigator.serviceWorker.ready.then(() => true)");
    await sleep(2000);
    await saved.goto(`${prodWeb}/`);
    await until("the app's offline copy controls the page", () => saved.evaluate("!!navigator.serviceWorker.controller") as Promise<boolean>, (on) => on === true, 30_000);
    await sleep(3000);
    prod("stop");
    prodUp = false;
    await saved.goto(`${prodWeb}/`);
    await saved.waitFor("[data-testid=reach-banner], [data-testid=connection-notice][data-state=computer-unreachable]", { timeout: 60_000 });
    await sleep(1500);
    await saved.screenshot(path.join(out, "offline-390-dark.png"));
    say(`offline: ${JSON.stringify(await saved.evaluate("(document.querySelector('[data-testid=reach-banner]') ?? document.querySelector('[data-testid=connection-notice]'))?.innerText"))}`);
    await saved.close();

  }
  if (stacks.has("3")) {
    // ---- 3. a new install's first visit: OpenBot's first run, then Connect apps' grid ----------------
    // Executor's public feed as it is today, served by the fake Executor; icons from the feed itself.
    const feed = await fetch("https://catalog.executor.sh/index.json", { signal: AbortSignal.timeout(30_000) });
    if (!feed.ok) throw new Error(`the catalog feed answered ${feed.status}`);
    type FeedApp = { id: string; package: string; name: string; description?: string; category?: string; auth?: Array<{ method: string; kind: string; label?: string }>; icons?: Array<{ src: string; mimeType?: string; theme?: string }> };
    const entries = ((await feed.json()) as { apps: Array<FeedApp> }).apps.map((app) => {
      const auth = app.auth ?? [];
      return {
        id: app.id,
        package: app.package,
        name: app.name,
        description: app.description ?? "",
        ...(app.category ? { category: app.category } : {}),
        auth,
        icons: (app.icons ?? []).map((icon) => ({ ...icon, src: new URL(icon.src, "https://catalog.executor.sh/").href })),
        _kind: auth.length === 0 ? "none" : auth.some((method) => method.kind === "oauth2") ? "dcr" : "key",
      };
    });
    say(`catalog feed: ${entries.length} apps`);
    const firstState = path.join(scratch, "first");
    fs.mkdirSync(firstState, { mode: 0o700 });
    if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(firstState, "tools"), { recursive: true });
    const firstWeb = `http://127.0.0.1:${firstPorts.web}`;
    const appsKey = crypto.randomBytes(24).toString("hex");
    const appsKeyFile = path.join(scratch, "first-apps.key");
    fs.writeFileSync(appsKeyFile, appsKey, { mode: 0o600 });
    fakeApps = (await startFakeExecutorHttp({ key: appsKey, allowHttpOrigins: [firstWeb], entries })) as { url: string; close: () => Promise<void> };
    const firstEnv = { ...baseEnv(), PATH: `${bin}:${systemPath}`, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: firstState, OPEN_BOTS_SERVER_PORT: firstPorts.t3, OPEN_BOTS_CONTROL_PORT: firstPorts.control, OPEN_BOTS_WEB_PORT: firstPorts.web };
    const firstPaths = controlPaths(resolveLayout({ dev: true, env: firstEnv }), { env: firstEnv });
    writeExecutorConfig(firstPaths, { version: 1, mode: "external", url: fakeApps.url, keyFile: appsKeyFile, dataDir: path.join(firstState, "fake-executor-data") }, { dev: true });
    const first = (...args: Array<string>) => launcher(firstEnv, "--dev", ...args);
    first("start", "--port", firstPorts.t3, "--web-port", firstPorts.web, "--control-port", firstPorts.control);
    firstUp = true;
    const firstT3 = { url: `http://127.0.0.1:${firstPorts.t3}`, token: (JSON.parse(first("token", "--json", "--scope", "providers:manage", "--scope", "orchestration:operate", "--scope", "orchestration:read")) as { token: string }).token };
    await withT3Script(firstT3, (client) => client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }));
    await makeControlClient({ url: `http://127.0.0.1:${firstPorts.control}`, token: fs.readFileSync(path.join(firstPaths.controlDir, "token"), "utf8").trim() }).ensureBotsProvider();
    const hello = await newPage({ width: 1440, height: 900, dark: true });
    await hello.goto(pairLink(first("pair", "--web-port", firstPorts.web))!);
    await until("OpenBot's chat opens", () => hello.evaluate("location.pathname") as Promise<string>, (where) => where === "/bots/openbot", 60_000);
    await until("the card of starter jobs", () => hello.evaluate("!!document.querySelector('[data-testid=first-run][data-bubble=jobs]')") as Promise<boolean>, (shown) => shown, 30_000);
    await sleep(1500);
    await hello.evaluate("document.activeElement?.blur()");
    // The chat pane: the hello, what OpenBot sees, the card, and the message box ready underneath.
    const helloFull = path.join(out, "openbot-first-run-full-1440-dark.png");
    await hello.screenshot(helloFull);
    const helloPane = await rectOf(hello, "[data-testid=main-pane]");
    if (helloPane) crop(helloFull, path.join(out, "openbot-first-run-1440-dark.png"), helloPane);
    say(`first run: ${JSON.stringify(await hello.evaluate("[...document.querySelectorAll('[data-testid=first-run]')].map((el) => el.dataset.bubble)"))}`);

    // Connect apps as the sidebar's plug opens it: Recommended, then every app A–Z, with their own icons;
    // in both themes (the README picks one).
    const gridShot = async (shotPage: Page, theme: "dark" | "light") => {
      await shotPage.click("[data-testid=connect-apps]");
      await shotPage.waitFor("[data-testid=connect-apps-dialog] [data-testid=apps-recommended] [data-testid=app-card]", { timeout: 30_000 });
      // Every card on screen has its own icon, drawn (a missing one would be a gap in the shot).
      await until(
        "the grid's icons",
        () =>
          shotPage.evaluate(`(() => {
            const cards = [...document.querySelectorAll("[data-testid=connect-apps-dialog] [data-testid=app-card]")].filter((el) => el.getBoundingClientRect().top < innerHeight);
            const imgs = cards.map((el) => el.querySelector("[data-icon=own] img"));
            return cards.length >= 6 && imgs.every((img) => img && img.complete && img.naturalWidth > 0) ? cards.length : 0;
          })()`) as Promise<number>,
        (count) => count >= 6,
        60_000,
      ).catch((error) => say(`grid: ${String(error).slice(0, 200)}`));
      await sleep(1500);
      await shotPage.evaluate("document.activeElement?.blur()");
      const grid = path.join(out, `connect-apps-full-1440-${theme}.png`);
      await shotPage.screenshot(grid);
      const gridDialog = await rectOf(shotPage, "[data-testid=connect-apps-dialog]", 24);
      if (gridDialog) crop(grid, path.join(out, `connect-apps-1440-${theme}.png`), gridDialog);
    };
    await gridShot(hello, "dark");
    const helloLight = await newPage({ width: 1440, height: 900, dark: false });
    await helloLight.goto(`${firstWeb}/bots/openbot`);
    await helloLight.waitFor("[data-testid=connect-apps]", { timeout: 30_000 });
    await sleep(1500);
    await gridShot(helloLight, "light");
    await helloLight.close();
    await hello.close();
    first("stop");
    firstUp = false;
  }
  // The pictures the README and the guides show, recompressed losslessly into OUT/showcase (and into
  // docs/showcase with --write-docs). A missing one fails the run: nothing half-done lands.
  const showcase = path.join(out, "showcase");
  fs.mkdirSync(showcase, { recursive: true });
  const missing = SHOWCASE.filter((name) => !fs.existsSync(path.join(out, name)));
  if (missing.length > 0 && stacks.size === 3) throw new Error(`not taken: ${missing.join(", ")}`);
  for (const name of SHOWCASE.filter((name) => fs.existsSync(path.join(out, name)))) {
    execFileSync("convert", [path.join(out, name), "-strip", "-define", "png:compression-level=9", "-define", "png:compression-filter=5", "-define", "png:compression-strategy=1", path.join(showcase, name)]);
    const size = fs.statSync(path.join(showcase, name)).size;
    say(`${name}: ${Math.round(size / 1024)} kB${size > 400 * 1024 ? " (over 400 kB)" : ""}`);
    if (values["write-docs"]) fs.copyFileSync(path.join(showcase, name), path.join(repo, "docs/showcase", name));
  }
  say(`shots in ${out}${values["write-docs"] ? "; docs/showcase updated (read every picture before committing it)" : ""}`);
} finally {
  try {
    await chrome?.close();
  } catch {
    // already closed
  }
  if (devUp) {
    try {
      dev("stop");
    } catch {
      // already down
    }
  }
  if (prodUp) {
    try {
      prod("stop");
    } catch {
      // already down
    }
  }
  if (firstUp) {
    try {
      launcher({ ...baseEnv(), PATH: `${bin}:${systemPath}`, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: path.join(scratch, "first") }, "--dev", "stop");
    } catch {
      // already down
    }
  }
  await fakeApps?.close().catch(() => undefined);
  stub.close();
  pushService.close();
  if (!values.keep) {
    execFileSync("chmod", ["-R", "u+w", scratch]);
    removeState(scratch);
  }
}
