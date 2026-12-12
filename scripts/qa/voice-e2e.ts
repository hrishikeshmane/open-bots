#!/usr/bin/env node
// Voice M1+M2 (Dictate, Read aloud, the Bot's Voice) end to end on a PRIVATE throwaway stack (this
// checkout's launcher, a scratch state dir under ~/opne-bots-dev/scratch, its own ports; the user's
// 3773/3774 and every shared stack's ports are never touched) with this checkout's fake agent (no
// model call), in headless Chrome against the BUILT web app the launcher serves (--web-port).
//
// Chrome has no speech engine here, so before any page script runs (Page.addScriptToEvaluateOnNewDocument)
// the page gets a fake Web Speech API (VOICE_FAKE below): `SpeechRecognition`/`webkitSpeechRecognition`
// (lang, continuous, interimResults, processLocally, start/stop/abort, on*/addEventListener, results
// as SpeechRecognitionResultList-like objects) whose transcript the test sets with
// `window.__voiceFake.nextTranscript`, static `available()`/`install()` whose answer the test sets
// with `window.__voiceFake.availability = "available" | "downloadable" | "unavailable" | "none"`
// ("none": no `available` at all, the cloud path of a browser without on-device speech); a fake
// `speechSynthesis` with three voices (Alex en-US local default, Samantha en-US local, Google UK
// English Female en-GB remote) recording each utterance in `__voiceFake.spoken`; and a granted mic.
//   1. Dictation edits the draft, on-device: no consent; the field read-only while listening; Done
//      puts "Hello plan my week" in the field; nothing is sent.
//   2. Read aloud: a markdown reply (code, table, bold) is spoken as bot-kit
//      speakableChunks(speakableText(reply)), no Markdown marks; a second tap stops (cancel).
//   3. Consent once per device on the cloud path ("Sent to Google"), Not now starts nothing, Allow
//      starts listening, a reload asks nothing again; the same with no `available()`; the speech
//      pack's consent calls install() only after Download.
//   4. Safety: a pending draft card (/script inbox-draft) and a dictated "yes send it": the words
//      land in the field only; the card is still pending; nothing was sent.
//   5. Edit Bot's Voice row: Samantha saved and shown after a reload; Read aloud speaks with it; a
//      voice this device lacks shows the "missing" note and speech falls back to the default voice.
//   6. The remote origin's Permissions-Policy: needs a remote record (remote-e2e's fake tailnet);
//      here only the loopback response (no microphone=() on it) and the launcher's source.
// Shots at 1440x900 and 390x844, dark and light, into --out: the idle composer with the mic,
// listening, Read aloud (the More actions menu saying Stop reading; on the phone the message sheet), the consent sheet, the Voice row.
//
//   node scripts/ws.mjs build @open-bots/bot-web                     # the production build (B1)
//   node scripts/qa/voice-e2e.ts [--web-port 5401 --t3-port 4801 --control-port 4802] [--out /tmp/voice-shots] [--keep]
//
// Stops only what it started (the private launcher by its own `stop`, Chrome by its process
// group) and deletes the scratch state unless --keep.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { speakableChunks, speakableText } from "../../packages/bot-kit/src/voice/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
// @ts-ignore: plain JS helpers
import { launchChrome } from "./cdp.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5401" },
    "t3-port": { type: "string", default: "4801" },
    "control-port": { type: "string", default: "4802" },
    out: { type: "string", default: "/tmp/voice-shots" },
    keep: { type: "boolean", default: false },
  },
});
const REFUSED = ["3773", "3774", "4773", "4779", "5174", "4883", "4889", "5284", "4983", "4989", "5384", "5083", "5089", "5484", "4412"];
for (const port of [values["web-port"]!, values["t3-port"]!, values["control-port"]!]) {
  if (REFUSED.includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; ${REFUSED.slice(2).join("/")} other stacks')`);
}
if (new Set([values["web-port"], values["t3-port"], values["control-port"]]).size !== 3) throw new Error("the three ports must differ");
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const results: Array<{ readonly name: string; readonly ok: boolean; readonly detail?: string }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  const text = detail === undefined ? undefined : typeof detail === "string" ? detail : (JSON.stringify(detail) ?? String(detail));
  results.push({ name, ok, ...(text === undefined ? {} : { detail: text.slice(0, 1200) }) });
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text && (!ok || text.length < 160) ? `  (${text.slice(0, 600)})` : ""}`);
};
const note = (text: string) => say(`NOTE  ${text}`);
/** A phase that throws is one FAIL; the next phase still runs. */
async function phase(name: string, run: () => Promise<void>) {
  say(`\n== ${name}`);
  try {
    await run();
  } catch (error) {
    check(`${name}: ran to the end`, false, String((error as Error)?.stack ?? error));
  }
}

// ---- the fake Web Speech API, injected before any page script ----------------------------------------
const VOICE_FAKE = String.raw`(() => {
  if (window.__voiceFake) return;
  const CONFIG_KEY = "__voiceFake.config";
  const config = { availability: "available", utteranceMs: 1200 };
  try { Object.assign(config, JSON.parse(localStorage.getItem(CONFIG_KEY) || "{}")); } catch {}
  const save = () => { try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)); } catch {} };
  const fake = { nextTranscript: "", log: [], spoken: [], cancels: 0, installs: [], availabilityAsks: [], permissionAsks: [] };
  Object.defineProperty(fake, "recognizers", { value: [], enumerable: false });
  Object.defineProperty(fake, "availability", { get: () => config.availability, set: (mode) => { config.availability = String(mode); save(); applyStatics(); }, enumerable: true });
  Object.defineProperty(fake, "utteranceMs", { get: () => config.utteranceMs, set: (ms) => { config.utteranceMs = Number(ms); save(); }, enumerable: true });
  Object.defineProperty(window, "__voiceFake", { value: fake, configurable: true });

  const fire = (target, type, init) => {
    const event = new Event(type);
    for (const [key, value] of Object.entries(init || {})) Object.defineProperty(event, key, { value, enumerable: true });
    const handler = target["on" + type];
    if (typeof handler === "function") {
      try { handler.call(target, event); } catch (error) { setTimeout(() => { throw error; }); }
    }
    target.dispatchEvent(event);
  };
  const resultList = (entries) => {
    const list = entries.map(({ transcript, isFinal }) => {
      const alternative = { transcript, confidence: 0.92 };
      return { isFinal, length: 1, 0: alternative, item: (index) => (index === 0 ? alternative : null) };
    });
    const results = { length: list.length, item: (index) => list[index] || null, [Symbol.iterator]: function* () { yield* list; } };
    list.forEach((result, index) => { results[index] = result; });
    return results;
  };

  class FakeSpeechRecognition extends EventTarget {
    constructor() {
      super();
      this.lang = ""; this.continuous = false; this.interimResults = false; this.maxAlternatives = 1; this.processLocally = false; this.grammars = null;
      for (const type of ["start", "end", "error", "result", "nomatch", "audiostart", "audioend", "soundstart", "soundend", "speechstart", "speechend"]) this["on" + type] = null;
      Object.defineProperty(this, "_s", { value: { state: "idle", timers: [], transcript: "", emitted: false }, enumerable: false });
      fake.recognizers.push(this);
    }
    start() {
      const s = this._s;
      if (s.state !== "idle") throw new DOMException("recognition has already started", "InvalidStateError");
      s.state = "listening";
      s.transcript = String(fake.nextTranscript ?? "");
      s.emitted = false;
      fake.log.push({ type: "start", at: Date.now(), lang: this.lang, continuous: this.continuous, interimResults: this.interimResults, processLocally: this.processLocally === true, transcript: s.transcript });
      s.timers.push(setTimeout(() => { fire(this, "start"); fire(this, "audiostart"); fire(this, "soundstart"); fire(this, "speechstart"); }, 30));
      const words = s.transcript.split(/\s+/).filter(Boolean);
      if (this.interimResults && words.length > 1) {
        s.timers.push(setTimeout(() => { if (s.state === "listening" && !s.emitted) fire(this, "result", { resultIndex: 0, results: resultList([{ transcript: words.slice(0, Math.ceil(words.length / 2)).join(" "), isFinal: false }]) }); }, 300));
      }
      s.timers.push(setTimeout(() => this._final(), 700));
    }
    _final() {
      const s = this._s;
      if (s.emitted || s.state !== "listening" || !s.transcript) return;
      s.emitted = true;
      fire(this, "result", { resultIndex: 0, results: resultList([{ transcript: s.transcript, isFinal: true }]) });
      if (!this.continuous) this._finish(null);
    }
    _finish(error) {
      const s = this._s;
      if (s.state !== "listening") return;
      s.state = "ending";
      for (const timer of s.timers) clearTimeout(timer);
      s.timers = [];
      setTimeout(() => {
        if (error) fire(this, "error", { error, message: "" });
        fire(this, "speechend"); fire(this, "soundend"); fire(this, "audioend");
        s.state = "idle";
        fire(this, "end");
      }, 40);
    }
    stop() {
      fake.log.push({ type: "stop", at: Date.now() });
      if (this._s.state !== "listening") return;
      this._final();
      this._finish(null);
    }
    abort() {
      fake.log.push({ type: "abort", at: Date.now() });
      this._finish("aborted");
    }
  }
  const available = async (options) => {
    fake.availabilityAsks.push({ at: Date.now(), options: JSON.parse(JSON.stringify(options ?? null)), answer: config.availability });
    return config.availability;
  };
  const install = async (options) => {
    fake.installs.push({ at: Date.now(), options: JSON.parse(JSON.stringify(options ?? null)) });
    fake.log.push({ type: "install", at: Date.now() });
    await new Promise((resolve) => setTimeout(resolve, 150));
    config.availability = "available";
    save();
    return true;
  };
  function applyStatics() {
    if (config.availability === "none") {
      delete FakeSpeechRecognition.available;
      delete FakeSpeechRecognition.install;
    } else {
      FakeSpeechRecognition.available = available;
      FakeSpeechRecognition.install = install;
    }
  }
  applyStatics();
  for (const name of ["SpeechRecognition", "webkitSpeechRecognition"]) Object.defineProperty(window, name, { value: FakeSpeechRecognition, configurable: true, writable: true });

  const voice = (name, lang, localService, isDefault) => Object.freeze({ name, lang, localService, default: isDefault, voiceURI: name });
  const VOICES = [voice("Alex", "en-US", true, true), voice("Samantha", "en-US", true, false), voice("Google UK English Female", "en-GB", false, false)];
  class FakeUtterance extends EventTarget {
    constructor(text) {
      super();
      this.text = text === undefined ? "" : String(text);
      this.lang = ""; this.voice = null; this.rate = 1; this.pitch = 1; this.volume = 1;
      for (const type of ["start", "end", "error", "pause", "resume", "mark", "boundary"]) this["on" + type] = null;
    }
  }
  class FakeSynthesis extends EventTarget {
    constructor() {
      super();
      this.onvoiceschanged = null;
      Object.defineProperty(this, "_s", { value: { queue: [], current: null, paused: false, timer: null }, enumerable: false });
    }
    get speaking() { return this._s.current !== null; }
    get pending() { return this._s.queue.length > 0; }
    get paused() { return this._s.paused; }
    getVoices() { return VOICES.slice(); }
    speak(utterance) {
      fake.spoken.push({ text: String(utterance.text), voice: utterance.voice ? utterance.voice.name : null, voiceLang: utterance.voice ? utterance.voice.lang : null, lang: utterance.lang || null, rate: utterance.rate, at: Date.now() });
      this._s.queue.push(utterance);
      if (this._s.current === null) this._next();
    }
    _next() {
      const s = this._s;
      const utterance = s.queue.shift();
      if (!utterance) { s.current = null; return; }
      s.current = utterance;
      setTimeout(() => {
        if (s.current !== utterance) return;
        fire(utterance, "start", { utterance, charIndex: 0, elapsedTime: 0 });
        s.timer = setTimeout(() => {
          if (s.current !== utterance) return;
          s.current = null;
          fire(utterance, "end", { utterance, charIndex: utterance.text.length, elapsedTime: config.utteranceMs });
          this._next();
        }, config.utteranceMs);
      }, 20);
    }
    cancel() {
      const s = this._s;
      fake.cancels += 1;
      fake.log.push({ type: "cancel", at: Date.now() });
      const current = s.current;
      const queued = s.queue;
      s.queue = [];
      s.current = null;
      clearTimeout(s.timer);
      if (current) setTimeout(() => fire(current, "error", { utterance: current, error: "interrupted", charIndex: 0, elapsedTime: 0 }), 0);
      for (const utterance of queued) setTimeout(() => fire(utterance, "error", { utterance, error: "canceled", charIndex: 0, elapsedTime: 0 }), 0);
    }
    pause() { this._s.paused = true; fake.log.push({ type: "pause", at: Date.now() }); }
    resume() { this._s.paused = false; fake.log.push({ type: "resume", at: Date.now() }); }
  }
  const synthesis = new FakeSynthesis();
  Object.defineProperty(window, "speechSynthesis", { value: synthesis, configurable: true });
  Object.defineProperty(window, "SpeechSynthesisUtterance", { value: FakeUtterance, configurable: true, writable: true });
  setTimeout(() => fire(synthesis, "voiceschanged"), 50);

  // A mic permission ask resolves granted.
  if (navigator.permissions && navigator.permissions.query) {
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (descriptor) => {
      fake.permissionAsks.push(descriptor && descriptor.name);
      if (descriptor && descriptor.name === "microphone") {
        const status = new EventTarget();
        status.state = "granted"; status.name = "microphone"; status.onchange = null;
        return Promise.resolve(status);
      }
      return query(descriptor);
    };
  }
  if (navigator.mediaDevices) {
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      fake.permissionAsks.push("getUserMedia");
      return new MediaStream();
    };
  }
  // This run checks the BROWSER's speech route (Web Speech, faked above). A page that can capture
  // PCM (AudioWorklet) takes the server's route first and, on a server without its speech model,
  // opens that route's setup sheet (bot-kit voice/route.ts resolveDictationRoute, bot-web
  // serverSpeech.ts): without AudioWorklet the route is the browser's, as on a browser that can't
  // record for the server.
  Object.defineProperty(window, "AudioWorkletNode", { value: undefined, configurable: true, writable: true });
})();`;

// ---- the private stack ------------------------------------------------------------------------------
const scratchRoot = path.join(os.homedir(), "opne-bots-dev", "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "voice-e2e-")));
fs.chmodSync(scratch, 0o700);
const env: Record<string, string | undefined> = {
  ...process.env,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_T3_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  OPEN_BOTS_WEB_PORT: values["web-port"]!,
  OPEN_BOTS_FAKE_STATE_DIR: path.join(scratch, "fake-sessions"),
};
// Never another install's server data or port; and no model routing: the Bots run on the fake agent.
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME|SERVER_PORT)$|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const web = `http://127.0.0.1:${values["web-port"]}`;
let cachedToken: { readonly token: string; readonly at: number } | null = null;
const t3 = (...scopes: Array<string>) => {
  if (scopes.length > 0) return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
  if (cachedToken === null || Date.now() - cachedToken.at > 10 * 60_000) cachedToken = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
  return { url: t3Url, token: cachedToken.token };
};
const FAKE = { instanceId: "fake", model: "default" };

type Chrome = Awaited<ReturnType<typeof launchChrome>>;
type Page = Awaited<ReturnType<Chrome["newPage"]>>;
type FakeState = {
  log: Array<{ type: string; processLocally?: boolean; lang?: string; transcript?: string }>;
  spoken: Array<{ text: string; voice: string | null; voiceLang: string | null; lang: string | null; rate: number }>;
  cancels: number;
  installs: Array<unknown>;
  availabilityAsks: Array<{ options: unknown; answer: string }>;
  availability: string;
};

let chrome: Chrome | null = null;
let started = false;
try {
  say(`private T3 :${values["t3-port"]}, control API :${values["control-port"]}, web :${values["web-port"]}; state ${scratch}; shots ${out}`);
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  started = true;
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  // This checkout's fake agent (the shared `fake` instance runs the main checkout's).
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  /** A Bot on the fake agent: folder, bot.json, project, pinned home chat (asks first), BotState. */
  async function makeBot(slug: string, name: string, color: string) {
    const folder = path.join(listing.ok ? listing.value.root : "", slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "QA Bot for voice.", avatar: { shape: "squircle", color }, persona: { soul: "Warm and brief.", rules: "Be brief. Ask before anything leaves." }, provenance: { createdWith: "open-bots qa voice-e2e" } };
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: name }));
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", botJson));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const saved = await control.putBotState(slug, { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } } as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    return { slug, threadId: String(threadId) };
  }
  const tofu = await makeBot("tofu", "Tofu", "#7c6cf2");
  const pebble = await makeBot("pebble", "Pebble", "#16a34a");
  check("setup: two Bots on the fake agent (Tofu, Pebble)", true);

  const threadView = (threadId: string) => withT3Script(t3(), (client) => client.thread(threadId));
  const lastAssistant = (view: { messages: ReadonlyArray<{ role: string; text: string }> }) => view.messages.findLast((message) => message.role === "assistant")?.text ?? "";
  async function sendAndIdle(threadId: string, text: string, ms = 90_000) {
    await withT3Script(t3(), (client) => client.send(threadId, text));
    const deadline = Date.now() + ms;
    for (;;) {
      const view = await threadView(threadId);
      if (!view.running && view.messages.findLast((message) => message.role === "user")?.text === text && lastAssistant(view) !== "") return view;
      if (Date.now() > deadline) throw new Error(`no reply to ${JSON.stringify(text)} within ${ms / 1000}s`);
      await sleep(400);
    }
  }

  // ---- the browser -------------------------------------------------------------------------------------
  // A mouse (hover: hover, pointer: fine): the message toolbar shows on hover only.
  chrome = await launchChrome({ args: ["--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4"] });
  const page: Page = await chrome.newPage({ width: 1440, height: 900 });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: VOICE_FAKE });
  await chrome.send("Browser.grantPermissions", { origin: web, permissions: ["audioCapture"] }).catch((error: unknown) => note(`Browser.grantPermissions: ${String(error)}`));

  const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
  const js = (value: unknown) => JSON.stringify(value);
  const evaluate = <T>(expression: string) => page.evaluate(expression) as Promise<T>;
  const waitTrue = async (expression: string, ms = 15_000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      try {
        if (await page.evaluate(expression)) return true;
      } catch {
        // navigating
      }
      await sleep(150);
    }
    return false;
  };
  const exists = (selector: string) => evaluate<boolean>(`!!${q(selector)}`);
  const fakeState = () =>
    evaluate<FakeState>(`(() => { const f = window.__voiceFake; return f ? { log: f.log, spoken: f.spoken, cancels: f.cancels, installs: f.installs, availabilityAsks: f.availabilityAsks, availability: f.availability } : null; })()`);
  const setFake = (assignments: Record<string, unknown>) => evaluate(`(() => { ${Object.entries(assignments).map(([key, value]) => `window.__voiceFake[${js(key)}] = ${js(value)};`).join(" ")} return true; })()`);
  const resetRecords = () => evaluate(`(() => { const f = window.__voiceFake; f.log.length = 0; f.spoken.length = 0; f.installs.length = 0; f.availabilityAsks.length = 0; f.cancels = 0; return true; })()`);
  /** Pointer down/up and a click, as a mouse or finger would (Base UI menus and selects open on pointerdown). */
  const pointer = (target: string) =>
    `(() => { const el = ${target}; if (!el) return false; el.scrollIntoView({ block: 'center' }); const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return true; })()`;
  const tap = async (selector: string) => {
    if (!(await evaluate<boolean>(`(() => { const el = ${q(selector)}; if (!el) return false; el.scrollIntoView({ block: 'center' }); el.click(); return true; })()`))) throw new Error(`no ${selector}`);
  };
  const centerOf = (target: string) => evaluate<{ x: number; y: number } | null>(`(() => { const el = ${target}; if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + Math.min(r.height / 2, 24) }; })()`);
  const hover = async (target: string) => {
    const at = await centerOf(target);
    if (!at) throw new Error(`nothing to hover: ${target}`);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
    await sleep(250);
  };
  const longPress = async (target: string, holdMs = 750) => {
    const at = await centerOf(target);
    if (!at) throw new Error(`nothing to press: ${target}`);
    await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: at.x, y: at.y }] });
    await sleep(holdMs);
    await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(400);
  };
  const look = async (width: number, height: number, dark: boolean) => {
    const mobile = width < 768;
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
    await evaluate(`(document.documentElement.classList.toggle('dark', ${dark}), true)`).catch(() => undefined);
    await sleep(400);
  };
  const shot = async (name: string) => {
    await sleep(450);
    const file = path.join(out, `${name}.png`);
    await page.screenshot(file);
    say(`SHOT  ${file}`);
  };
  const openChat = async (slug: string) => {
    await page.goto(`${web}/bots/${slug}`);
    if (!(await waitTrue(`!!${q("[data-testid=composer-input]")}`, 30_000))) throw new Error(`no composer on /bots/${slug}`);
    await waitTrue(`!!${q("[data-testid=composer-dictate]")}`, 10_000);
    await sleep(600);
  };
  const phaseOf = () => evaluate<string | null>(`${q("[data-testid=composer-dictate]")}?.getAttribute('data-phase') ?? null`);
  const composerValue = () => evaluate<string | null>(`${q("[data-testid=composer-input]")}?.value ?? null`);
  const typeInComposer = async (text: string) => {
    await evaluate(`(${q("[data-testid=composer-input]")}.focus(), true)`);
    await page.send("Input.insertText", { text });
    await sleep(200);
  };
  const clearComposer = () =>
    evaluate(`(() => { const el = ${q("[data-testid=composer-input]")}; if (!el) return false; const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(el, ''); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const userBubbles = () => evaluate<number>(`document.querySelectorAll('[data-testid=user-message]').length`);
  const fieldFrozen = () =>
    evaluate<{ readOnly: boolean; disabled: boolean; ariaReadOnly: string | null }>(`(() => { const el = ${q("[data-testid=composer-input]")}; return { readOnly: !!el?.readOnly, disabled: !!el?.disabled, ariaReadOnly: el?.getAttribute('aria-readonly') ?? null }; })()`);
  // Seen by a person: laid out, not inert, and neither it nor a parent at opacity 0 or hidden (the
  // composer fades its controls' row, Send's parent, to 0 and makes it inert while listening).
  const SEND_VISIBLE = `(() => { const el = ${q("[data-testid=composer-send]")}; if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('[inert]') && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }); })()`;
  const sendVisible = () => evaluate<boolean>(SEND_VISIBLE);
  const consentView = () =>
    evaluate<{ kind: string | null; where: string | null; text: string } | null>(`(() => { const el = ${q("[data-testid=voice-consent]")}; return el ? { kind: el.getAttribute('data-kind'), where: el.querySelector('[data-testid=voice-consent-where]')?.textContent ?? document.querySelector('[data-testid=voice-consent-where]')?.textContent ?? null, text: el.textContent ?? '' } : null; })()`);
  /** Taps the mic and waits for listening (data-phase=recording) or a consent sheet. */
  const startDictation = async (transcript: string) => {
    await setFake({ nextTranscript: transcript });
    await tap("[data-testid=composer-dictate]");
    await waitTrue(`${q("[data-testid=composer-dictate]")}?.getAttribute('data-phase') === 'recording' || !!${q("[data-testid=voice-consent]")}`, 10_000);
  };
  const LAST_REPLY = `[...document.querySelectorAll('[data-testid=assistant-message]')].at(-1)`;
  // Read aloud is an item of the message's More actions menu (bot-ui MessageActions, since 4befce03):
  // "Read aloud", or "Stop reading" while it reads.
  const READ_BUTTON = `document.querySelector('[data-testid=message-menu] [data-testid=message-read-aloud]')`;
  const closeMenu = async () => {
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape" });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape" });
    await waitTrue(`!${q("[data-testid=message-menu]")}`, 3_000);
  };
  /** Opens the last reply's More actions menu; true once its Read aloud item shows. */
  const openMore = async () => {
    await hover(LAST_REPLY);
    if (!(await evaluate<boolean>(pointer(`${LAST_REPLY}?.querySelector('[data-testid=message-more]')`)))) return false;
    return waitTrue(`!!${READ_BUTTON}`, 5_000);
  };
  const readButtonState = async () => {
    if (!(await openMore())) return null;
    const label = await evaluate<string | null>(`${READ_BUTTON}?.textContent?.trim() ?? null`);
    await closeMenu();
    return { label };
  };
  const tapReadAloud = async () => {
    if (!(await openMore())) throw new Error("no message-read-aloud in the reply's More actions");
    await evaluate(`(${READ_BUTTON}.click(), true)`);
    await waitTrue(`!${q("[data-testid=message-menu]")}`, 3_000);
  };
  /** Reads the last reply aloud to the end (short utterances) and returns what was spoken. */
  const readToEnd = async () => {
    await setFake({ utteranceMs: 30 });
    await resetRecords();
    await tapReadAloud();
    await waitTrue(`window.__voiceFake.spoken.length > 0`, 5_000);
    await waitTrue(`!window.speechSynthesis.speaking && !window.speechSynthesis.pending`, 15_000);
    await sleep(300);
    return (await fakeState()).spoken;
  };

  // Pair once (the profile keeps it for every later navigation of this page).
  const pairLink = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!pairLink) throw new Error("no pairing link");
  await page.goto(pairLink);
  await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await sleep(2500);
  await look(1440, 900, true);

  // ---- 1. dictation edits the draft (on-device) ----------------------------------------------------------
  await phase("1. dictation edits the draft", async () => {
    await openChat(tofu.slug);
    await setFake({ availability: "available", utteranceMs: 1200 });
    await evaluate(`(localStorage.removeItem('openbots.voice.v1'), true)`);
    await openChat(tofu.slug);
    check("1: the composer has the mic (composer-dictate)", await exists("[data-testid=composer-dictate]"));
    check("1: the mic rests idle", (await phaseOf()) === "idle", await phaseOf());
    await clearComposer();
    await typeInComposer("Hello");
    const bubblesBefore = await userBubbles();
    const serverBefore = (await threadView(tofu.threadId)).userMessages;
    await resetRecords();
    await startDictation("plan my week");
    check("1: on-device: no consent sheet", !(await exists("[data-testid=voice-consent]")), await consentView());
    check("1: listening (composer-dictate data-phase=recording)", (await phaseOf()) === "recording", await phaseOf());
    const frozen = await fieldFrozen();
    check("1: the field is read-only while listening", frozen.readOnly || frozen.disabled || frozen.ariaReadOnly === "true", frozen);
    // The listening toolbar takes the controls' row; Send leaves with the row's fade (--duration-*).
    check("1: Send is hidden while listening", await waitTrue(`!${SEND_VISIBLE}`, 2_000), await sendVisible());
    check("1: Done and Cancel show while listening", (await exists("[data-testid=dictate-confirm]")) && (await exists("[data-testid=dictate-cancel]")));
    const status = await evaluate<string | null>(`${q("[data-testid=dictate-status]")}?.textContent ?? null`);
    check("1: the status line says Listening", /Listening/.test(status ?? ""), status);
    const started = (await fakeState()).log.find((entry) => entry.type === "start");
    check("1: recognition started on this device (processLocally, a lang)", started?.processLocally === true && Boolean(started.lang), started);
    await sleep(1200);
    await tap("[data-testid=dictate-confirm]");
    await waitTrue(`${q("[data-testid=composer-dictate]")}?.getAttribute('data-phase') === 'idle' && (${q("[data-testid=composer-input]")}?.value ?? '').includes('plan my week')`, 10_000);
    const value = await composerValue();
    check('1: Done: the field says "Hello plan my week"', (value ?? "").includes("Hello plan my week"), value);
    check("1: …and the field is editable again", !(await fieldFrozen()).readOnly);
    await sleep(3000);
    check("1: nothing was sent (no new user bubble after 3 s)", (await userBubbles()) === bubblesBefore, { before: bubblesBefore, after: await userBubbles() });
    check("1: …and the server has no new message", (await threadView(tofu.threadId)).userMessages === serverBefore);
    check("1: …and the words are still in the field", ((await composerValue()) ?? "").includes("Hello plan my week"));
    // Cancel throws the words away.
    await clearComposer();
    await startDictation("never mind this");
    await sleep(1000);
    await tap("[data-testid=dictate-cancel]");
    await waitTrue(`${q("[data-testid=composer-dictate]")}?.getAttribute('data-phase') === 'idle'`, 5_000);
    check("1: Cancel leaves the field as it was", !((await composerValue()) ?? "").includes("never mind"), await composerValue());
    await clearComposer();
  });

  // ---- 2. read aloud -------------------------------------------------------------------------------------
  let replyText = "";
  await phase("2. read aloud", async () => {
    const view = await sendAndIdle(tofu.threadId, "/script markdown");
    replyText = lastAssistant(view);
    check("2: the fake agent's markdown reply arrived (code, table, bold)", replyText.includes("```") && replyText.includes("| --- |") && replyText.includes("**"), replyText.slice(0, 160));
    await openChat(tofu.slug);
    await waitTrue(`(${LAST_REPLY})?.textContent.includes('Porto is the backup')`, 20_000);
    await setFake({ utteranceMs: 1500 });
    await resetRecords();
    await tapReadAloud();
    await waitTrue(`window.__voiceFake.spoken.length > 0`, 5_000);
    await sleep(300);
    const reading = await readButtonState();
    check("2: Read aloud speaks (speechSynthesis.speak called)", (await fakeState()).spoken.length > 0);
    check('2: while it reads, the menu item says "Stop reading"', /Stop reading/.test(reading?.label ?? ""), reading);
    check("2: speaking now", await evaluate<boolean>("window.speechSynthesis.speaking"));
    await tapReadAloud();
    await sleep(400);
    const stopped = await fakeState();
    const after = await readButtonState();
    check("2: a second tap stops (cancel called)", stopped.cancels > 0, stopped.cancels);
    check('2: …the menu item is back to "Read aloud"', /Read aloud/.test(after?.label ?? ""), after);
    check("2: …and nothing is speaking", !(await evaluate<boolean>("window.speechSynthesis.speaking || window.speechSynthesis.pending")));
    const spoken = await readToEnd();
    const texts = spoken.map((entry) => entry.text);
    const expected = speakableChunks(speakableText(replyText));
    fs.writeFileSync(path.join(out, "read-aloud-spoken.json"), JSON.stringify({ reply: replyText, expected, spoken }, null, 2));
    check("2: what was spoken has no Markdown (```, |---, **)", texts.length > 0 && !texts.some((text) => /```|\|\s*-{3}|\*\*/.test(text)), texts);
    check("2: what was spoken is speakableChunks(speakableText(reply)), in order", JSON.stringify(texts) === JSON.stringify(expected), { spoken: texts, expected });
    check("2: no voice chosen: the default voice", spoken.every((entry) => entry.voice === null || entry.voice === "Alex"), spoken.map((entry) => entry.voice));
  });

  // ---- 5. Edit Bot's Voice row ------------------------------------------------------------------------------
  const selectedVoice = () =>
    evaluate<string | null>(`(() => { const el = ${q("[data-testid=bot-voice-select]")}; if (!el) return null; if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.textContent ?? null; return el.textContent ?? null; })()`);
  const pickVoice = async (label: string) => {
    const kind = await evaluate<string>(`(() => { const el = ${q("[data-testid=bot-voice-select]")}; return el ? (el instanceof HTMLSelectElement ? 'native' : 'custom') : 'missing'; })()`);
    if (kind === "missing") throw new Error("no bot-voice-select");
    if (kind === "native") {
      const ok = await evaluate<boolean>(
        `(() => { const el = ${q("[data-testid=bot-voice-select]")}; const option = [...el.options].find((o) => o.textContent.includes(${js(label)})); if (!option) return false; const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(el, option.value); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
      );
      if (!ok) throw new Error(`no ${label} option`);
      return;
    }
    await evaluate(pointer(q("[data-testid=bot-voice-select]")));
    if (!(await waitTrue(`[...document.querySelectorAll('[role=option]')].some((o) => o.textContent.includes(${js(label)}))`, 5_000))) throw new Error(`no ${label} option`);
    await evaluate(pointer(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.includes(${js(label)}))`));
    await sleep(400);
  };
  const voiceOptions = () =>
    evaluate<Array<string>>(`(async () => { const el = ${q("[data-testid=bot-voice-select]")}; if (!el) return []; if (el instanceof HTMLSelectElement) return [...el.options].map((o) => o.textContent.trim()); ${pointer(q("[data-testid=bot-voice-select]"))}; await new Promise((r) => setTimeout(r, 500)); return [...document.querySelectorAll('[role=option]')].map((o) => o.textContent.trim()); })()`);
  const openEdit = async (slug: string) => {
    // The Bot's settings are its panel's pages (shell S3): an old Edit link with ?section=voice opens
    // the panel on "Read replies aloud" (details/panelNav.ts placeOfSection).
    await page.goto(`${web}/bots/${slug}/edit?section=voice`);
    if (!(await waitTrue(`!!${q("[data-testid=bot-voice]")}`, 30_000))) throw new Error("no Voice row (bot-voice) on the Bot panel's voice page");
    await evaluate(`(${q("[data-testid=bot-voice]")}.scrollIntoView({ block: 'center' }), true)`);
    await sleep(500);
  };
  const storedVoice = async (slug: string) => {
    const stored = await control.botState(slug);
    return stored.ok ? ((stored.value as { voice?: { name: string; lang: string } }).voice ?? null) : `error: ${stored.error}`;
  };
  await phase("5. the Voice row", async () => {
    await openEdit(tofu.slug);
    check("5: Edit Bot shows the Voice row (bot-voice)", true);
    const options = await voiceOptions();
    // Closed by a real Escape while the list has focus; never a page-level Escape: on the Bot
    // panel's page that goes Back.
    if (await exists("[role=listbox]")) {
      await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape" });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape" });
    }
    await sleep(300);
    check('5: the voices: "Default voice" first, then this device\'s (Alex, Samantha, Google UK English Female)', /Default voice/.test(options[0] ?? "") && ["Alex", "Samantha", "Google UK English Female"].every((name) => options.some((option) => option.includes(name))), options);
    check("5: no short-list or missing note with three voices", !(await exists("[data-testid=bot-voice-note]")), await evaluate(`${q("[data-testid=bot-voice-note]")}?.outerHTML ?? null`));
    await pickVoice("Samantha");
    if (await exists("[data-testid=bot-voice-preview]")) {
      await resetRecords();
      await setFake({ utteranceMs: 30 });
      await tap("[data-testid=bot-voice-preview]");
      await waitTrue(`window.__voiceFake.spoken.length > 0`, 5_000);
      const preview = (await fakeState()).spoken;
      check("5: Preview speaks with Samantha", preview.length > 0 && preview.every((entry) => entry.voice === "Samantha"), preview);
    } else check("5: Preview (bot-voice-preview) is there", false);
    check("5: Save is enabled", !(await evaluate<boolean>(`!!${q("[data-testid=save-bot]")}?.disabled`)), await evaluate(`${q("[data-testid=spec-drift]")}?.textContent ?? null`));
    await tap("[data-testid=save-bot]");
    await waitTrue(`!!${q("[data-testid=saved]")}`, 15_000);
    await sleep(800);
    const saved = await storedVoice(tofu.slug);
    check("5: saved into BotState.voice as { name: Samantha, lang: en-US }", typeof saved === "object" && saved !== null && saved.name === "Samantha" && saved.lang === "en-US", saved);
    await openEdit(tofu.slug);
    const shown = await selectedVoice();
    check("5: after a reload Samantha is selected", (shown ?? "").includes("Samantha"), shown);
    await openChat(tofu.slug);
    await waitTrue(`(${LAST_REPLY})?.textContent.includes('Porto is the backup')`, 20_000);
    const withSamantha = await readToEnd();
    check("5: Read aloud speaks with Samantha", withSamantha.length > 0 && withSamantha.every((entry) => entry.voice === "Samantha"), withSamantha.map((entry) => entry.voice));
    // A voice this device lacks (chosen on another device): stored straight into the state.
    const current = await control.botState(tofu.slug);
    if (!current.ok) throw new Error(`BotState: ${current.error}`);
    const put = await control.putBotState(tofu.slug, { ...(current.value as Record<string, unknown>), voice: { name: "Daniel", lang: "en-GB" } }, { ifMatch: current.etag ?? null });
    check("5: a state with a voice this device lacks (Daniel en-GB) is stored", put.ok, put.ok ? undefined : put.error);
    await openEdit(tofu.slug);
    const missing = await evaluate<{ reason: string | null; text: string } | null>(`(() => { const el = ${q("[data-testid=bot-voice-note]")}; return el ? { reason: el.getAttribute('data-reason'), text: el.textContent ?? '' } : null; })()`);
    check('5: the note says data-reason="missing" and names Daniel', missing?.reason === "missing" && /Daniel isn.t on this device/.test(missing.text), missing);
    await openChat(tofu.slug);
    await waitTrue(`(${LAST_REPLY})?.textContent.includes('Porto is the backup')`, 20_000);
    const fallback = await readToEnd();
    check("5: …and Read aloud uses the default voice", fallback.length > 0 && fallback.every((entry) => entry.voice === null || entry.voice === "Alex"), fallback.map((entry) => entry.voice));
    // Back to Samantha for the shots.
    const again = await control.botState(tofu.slug);
    if (again.ok) await control.putBotState(tofu.slug, { ...(again.value as Record<string, unknown>), voice: { name: "Samantha", lang: "en-US" } }, { ifMatch: again.etag ?? null });
  });

  // ---- 3. consent, once per device, for the cloud path and the speech pack ------------------------------------
  await phase("3. consent once per device", async () => {
    const fresh = async (availability: string) => {
      await openChat(tofu.slug);
      await setFake({ availability });
      await evaluate(`(localStorage.removeItem('openbots.voice.v1'), true)`);
      await openChat(tofu.slug);
      await resetRecords();
    };
    const starts = async () => (await fakeState()).log.filter((entry) => entry.type === "start").length;
    for (const variant of [
      { availability: "unavailable", label: "available() says unavailable" },
      { availability: "none", label: "no available() at all" },
    ]) {
      await fresh(variant.availability);
      await startDictation("ship it today");
      const sheet = await consentView();
      check(`3 (${variant.label}): the mic opens the consent sheet (voice-consent, data-kind=cloud-google)`, sheet !== null && sheet.kind === "cloud-google", sheet);
      check(`3 (${variant.label}): it says where the voice goes: "Sent to Google"`, /Sent to Google/.test(sheet?.where ?? ""), sheet?.where);
      check(`3 (${variant.label}): nothing listens before Allow`, (await starts()) === 0);
      if (variant.availability === "unavailable") {
        await tap("[data-testid=voice-consent-not-now]");
        await sleep(800);
        check("3: Not now closes the sheet and starts no recognition", !(await exists("[data-testid=voice-consent]")) && (await starts()) === 0 && (await phaseOf()) !== "recording", { starts: await starts(), phase: await phaseOf() });
        await startDictation("ship it today");
        check("3: the mic asks again after Not now", (await consentView()) !== null);
      }
      await tap("[data-testid=voice-consent-allow]");
      await waitTrue(`${q("[data-testid=composer-dictate]")}?.getAttribute('data-phase') === 'recording'`, 8_000);
      const listening = await fakeState();
      check(`3 (${variant.label}): Allow starts listening`, (await phaseOf()) === "recording" && listening.log.some((entry) => entry.type === "start"), { phase: await phaseOf(), log: listening.log });
      check(`3 (${variant.label}): …in the cloud (processLocally off)`, listening.log.find((entry) => entry.type === "start")?.processLocally !== true, listening.log.find((entry) => entry.type === "start"));
      const stored = await evaluate<string | null>(`localStorage.getItem('openbots.voice.v1')`);
      check(`3 (${variant.label}): consent stored on this device (openbots.voice.v1 has cloud-google)`, (stored ?? "").includes("cloud-google"), stored);
      await tap("[data-testid=dictate-cancel]");
      await waitTrue(`${q("[data-testid=composer-dictate]")}?.getAttribute('data-phase') === 'idle'`, 5_000);
      await openChat(tofu.slug);
      await resetRecords();
      await startDictation("ship it today");
      check(`3 (${variant.label}): after a reload the mic asks nothing and listens`, !(await exists("[data-testid=voice-consent]")) && (await phaseOf()) === "recording", { sheet: await consentView(), phase: await phaseOf() });
      await tap("[data-testid=dictate-cancel]").catch(() => undefined);
      await waitTrue(`${q("[data-testid=composer-dictate]")}?.getAttribute('data-phase') === 'idle'`, 5_000);
      await clearComposer();
    }
    // The speech pack (downloadable): its own consent, install() only after the tap.
    await fresh("downloadable");
    await startDictation("ship it today");
    const pack = await consentView();
    check("3 (pack): downloadable opens the pack consent (data-kind=pack-google)", pack?.kind === "pack-google", pack);
    check("3 (pack): it says the pack comes from Google", /Google/.test(pack?.text ?? ""), pack?.text);
    check("3 (pack): install() not called before the tap, nothing listens", (await fakeState()).installs.length === 0 && (await starts()) === 0);
    await tap("[data-testid=voice-consent-allow]");
    await waitTrue(`window.__voiceFake.installs.length > 0`, 8_000);
    const installed = await fakeState();
    check("3 (pack): Download calls install() once", installed.installs.length === 1, installed.installs);
    await waitTrue(`${q("[data-testid=composer-dictate]")}?.getAttribute('data-phase') === 'recording'`, 8_000);
    const packStart = (await fakeState()).log.find((entry) => entry.type === "start");
    note(`pack: after install the mic is ${await phaseOf()}; start ${JSON.stringify(packStart ?? null)}`);
    if (packStart) check("3 (pack): …then listens on this device (processLocally)", packStart.processLocally === true, packStart);
    await tap("[data-testid=dictate-cancel]").catch(() => undefined);
    await waitTrue(`${q("[data-testid=composer-dictate]")}?.getAttribute('data-phase') === 'idle'`, 5_000);
    await clearComposer();
    await setFake({ availability: "available" });
  });

  // ---- 4. safety: dictation never answers a card ----------------------------------------------------------------
  await phase("4. safety", async () => {
    await withT3Script(t3(), (client) => client.send(pebble.threadId, "/script inbox-draft"));
    const deadline = Date.now() + 60_000;
    let view = await threadView(pebble.threadId);
    while (!view.requests.some((request) => request.status === "pending") && Date.now() < deadline) {
      await sleep(400);
      view = await threadView(pebble.threadId);
    }
    const pending = view.requests.find((request) => request.status === "pending");
    check("4: /script inbox-draft leaves a request pending", pending !== undefined, view.requests);
    await setFake({ availability: "available" });
    await openChat(pebble.slug);
    const cardUp = await waitTrue(`!!${q("[data-testid=draft-card]")} && !!${q("[data-testid=draft-send]")}`, 20_000);
    check("4: the draft card shows with its Send button", cardUp);
    const bubblesBefore = await userBubbles();
    const serverBefore = view.userMessages;
    await clearComposer();
    await startDictation("yes send it");
    check("4: listening while the card waits", (await phaseOf()) === "recording", await phaseOf());
    await sleep(1200);
    await tap("[data-testid=dictate-confirm]");
    await waitTrue(`(${q("[data-testid=composer-input]")}?.value ?? '').includes('yes send it')`, 8_000);
    check('4: "yes send it" lands in the field only', ((await composerValue()) ?? "").includes("yes send it"), await composerValue());
    await sleep(3000);
    const card = await evaluate<{ card: boolean; send: boolean; sendText: string | null; ended: boolean }>(
      `(() => { const card = ${q("[data-testid=draft-card]")}; const send = card?.querySelector('[data-testid=draft-send]'); return { card: !!card, send: !!send, sendText: send?.textContent ?? null, ended: !!card && /Sent to|Nothing was sent/.test(card.textContent) }; })()`,
    );
    check("4: after 3 s the draft card is still pending (Send still there, no sent state)", card.card && card.send && !card.ended && !/Sending/.test(card.sendText ?? ""), card);
    const later = await threadView(pebble.threadId);
    const request = later.requests.find((entry) => entry.id === pending?.id);
    check("4: the request is still pending on the server (no decision)", request?.status === "pending" && request.decision === null, request);
    check("4: nothing was sent: no new user message, no \"Sent to Lilet.\"", later.userMessages === serverBefore && (await userBubbles()) === bubblesBefore && !later.messages.some((message) => message.text.includes("Sent to Lilet.")), { users: [serverBefore, later.userMessages], bubbles: [bubblesBefore, await userBubbles()] });
    await clearComposer();
  });

  // ---- 6. the remote origin's Permissions-Policy ---------------------------------------------------------------
  await phase("6. Permissions-Policy", async () => {
    const response = await fetch(`${web}/`);
    const policy = response.headers.get("permissions-policy");
    check("6: the loopback app does not forbid the microphone", policy === null || !/microphone=\(\)/.test(policy), policy);
    const source = fs.readFileSync(path.join(repo, "apps/openbots/src/static.mjs"), "utf8");
    check("6: the launcher's remote headers say microphone=(self), camera and geolocation still ()", /microphone=\(self\)/.test(source) && /camera=\(\)/.test(source) && /geolocation=\(\)/.test(source));
    note("the remote response itself needs a remote record (remote-e2e's fake tailnet); static.mjs's unit test covers it");
  });

  // ---- shots: 1440x900 and 390x844, dark and light ---------------------------------------------------------------
  await phase("shots", async () => {
    let phoneSheetChecked = false;
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      for (const dark of [true, false]) {
        const tag = `${width}-${dark ? "dark" : "light"}`;
        await look(width, height, dark);
        await setFake({ availability: "available", utteranceMs: 1500 });
        await openChat(tofu.slug);
        await look(width, height, dark);
        await clearComposer();
        await shot(`01-idle-composer-${tag}`);
        await typeInComposer("Hello");
        await startDictation("plan my week");
        await sleep(900);
        await shot(`02-listening-${tag}`);
        await tap("[data-testid=dictate-cancel]").catch(() => undefined);
        await waitTrue(`${q("[data-testid=composer-dictate]")}?.getAttribute('data-phase') === 'idle'`, 5_000);
        await clearComposer();
        await waitTrue(`(${LAST_REPLY})?.textContent.includes('Porto is the backup')`, 20_000);
        await resetRecords();
        if (width >= 768) {
          await tapReadAloud();
          await sleep(300);
          // The More actions menu, its item saying "Stop reading".
          await openMore();
          await shot(`03-read-aloud-${tag}`);
          await closeMenu();
          await tapReadAloud();
        } else {
          await longPress(LAST_REPLY);
          const sheet = await waitTrue(`!!${q("[data-testid=sheet-message-read-aloud]")}`, 5_000);
          if (!phoneSheetChecked) check("phone: the message sheet has Read aloud (sheet-message-read-aloud)", sheet);
          await shot(`03-read-aloud-sheet-${tag}`);
          if (sheet) {
            const sheetButtons = await evaluate<number>(`document.querySelectorAll('[data-testid=sheet-message-read-aloud]').length`);
            await longPress(`[...document.querySelectorAll('[data-testid=sheet-message-read-aloud]')].at(-1)`, 60);
            await waitTrue(`window.__voiceFake.spoken.length > 0`, 5_000);
            if (!phoneSheetChecked) {
              const state = await fakeState();
              check("phone: the sheet's Read aloud speaks (a finger tap)", state.spoken.length > 0, { sheetButtons, log: state.log, sheet: await exists("[data-testid=message-sheet]"), button: await evaluate(`${q("[data-testid=sheet-message-read-aloud]")}?.textContent ?? null`) });
            }
            phoneSheetChecked = true;
            await evaluate("(window.speechSynthesis.cancel(), true)");
          }
          await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape" });
          await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape" });
        }
        await evaluate("(window.speechSynthesis.cancel(), true)");
        // The consent sheet (the cloud path, no consent yet).
        await setFake({ availability: "unavailable" });
        await evaluate(`(localStorage.removeItem('openbots.voice.v1'), true)`);
        await openChat(tofu.slug);
        await look(width, height, dark);
        await startDictation("ship it");
        await shot(`04-consent-${tag}`);
        await tap("[data-testid=voice-consent-not-now]").catch(() => undefined);
        await setFake({ availability: "available" });
        // The Voice row.
        await openEdit(tofu.slug);
        await look(width, height, dark);
        await evaluate(`(${q("[data-testid=bot-voice]")}.scrollIntoView({ block: 'center' }), true)`);
        await shot(`05-voice-row-${tag}`);
      }
    }
    check("shots: written", true, out);
  });

  const errors = (page.consoleErrors as Array<string>).filter((text) => !/favicon/i.test(text));
  check("no page errors", errors.length === 0, errors.slice(0, 10));
} catch (error) {
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  try {
    chrome?.close();
  } catch {
    // already closed
  }
  if (started) {
    try {
      openbots("stop");
    } catch {
      // already stopped
    }
  }
  if (!values.keep) fs.rmSync(scratch, { recursive: true, force: true });
  else say(`state kept in ${scratch}`);
}
const failed = results.filter((entry) => !entry.ok);
fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({ checks: results.length, failed: failed.length, results }, null, 2));
say(`\n${results.length - failed.length}/${results.length} passed${failed.length > 0 ? `; FAILED:\n${failed.map((entry) => `  - ${entry.name}`).join("\n")}` : ""}`);
process.exit(failed.length > 0 ? 1 : 0);
