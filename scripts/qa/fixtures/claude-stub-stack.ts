// A private dev stack whose Claude Bots run the REAL Claude Code against a loopback stub model, for
// browser scripts that walk what a Claude turn does (signed out, refused, locked down, a routine):
// this checkout's launcher with `--with-claude`, a scratch state and HOME, its own ports, the built
// web app, headless Chrome. Everything runs inside offline-namespace.mjs's namespace (the caller
// enters it first): only loopback, the real home's agent files covered. Claude Code is
// claude-stub-cli.mjs's `claude` (Claude Code itself; the stand-in signs in through the app's own
// Connect Claude with a made-up code); the model is claude-stub-model.mjs, told per turn what to do.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { makeControlClient } from "../../../packages/bot-kit/src/control/index.ts";
import { cacheDir } from "../../../apps/openbots/src/compatFetch.mjs";
import { resolveLayout } from "../../../apps/openbots/src/paths.mjs";
// @ts-ignore: plain JS helpers
import { seedSandboxTools } from "../../lib/privateStack.mjs";
// @ts-ignore: plain JS helpers
import { findNativeClaude } from "../../lib/nativeClaude.mjs";
import { launchChrome } from "../cdp.mjs";
// @ts-ignore: plain JS helpers
import { writeStubClaude } from "./claude-stub-cli.mjs";
// @ts-ignore: plain JS helpers
import { startClaudeStubModel } from "./claude-stub-model.mjs";
// @ts-ignore: plain JS helpers
import { enterOfflineNamespace, sealOfflineNamespace } from "./offline-namespace.mjs";
import { removeState } from "../removeState.mjs";

export type Page = Awaited<ReturnType<Awaited<ReturnType<typeof launchChrome>>["newPage"]>>;
export type View = { readonly name: string; readonly width: number; readonly height: number; readonly dark: boolean };
export const VIEWS: Readonly<Record<"wide" | "phone", View>> = { wide: { name: "1440-light", width: 1440, height: 900, dark: false }, phone: { name: "390-dark", width: 390, height: 844, dark: true } };
const OWNERS_PORTS = ["3773", "3774", "4773", "4779", "5174"];

/**
 * Outside the namespace: what the stack needs from the real layout (the download cache, compat glibc
 * and patchelf, the native Claude Code) is resolved, and the script runs again inside it; this call
 * then never returns. A host that can't (no namespace, no Claude Code) gets one SKIP line, exit 2.
 * Inside: returns the namespace's header and the native Claude Code.
 */
export function enterStubStack(script: string, claudeFlag: string | undefined): { readonly sealed: { resolvers: Array<string>; covered: Array<string> }; readonly native: { path: string; version: string } } {
  if (process.env.OPEN_BOTS_QA_OFFLINE_INSIDE !== "1") {
    const native = findNativeClaude(claudeFlag) as { path?: string; version?: string; error?: string };
    if (!native.path) {
      process.stdout.write(`SKIP no Claude Code to run (${native.error}): pass --claude <a native Claude Code binary>\n`);
      process.exit(2);
    }
    const entered = enterOfflineNamespace(script, { env: { OPEN_BOTS_QA_NATIVE_CLAUDE: native.path, ...serverEnvironment() } }) as { skip: string } | null;
    process.stdout.write(`SKIP ${entered?.skip ?? "the namespace did not start"}\n`);
    process.exit(2);
  }
  const sealed = sealOfflineNamespace() as { resolvers: Array<string>; covered: Array<string> };
  const nativePath = process.env.OPEN_BOTS_QA_NATIVE_CLAUDE!;
  const version = execFileSync(nativePath, ["--version"], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: "/nonexistent" } }).trim();
  return { sealed, native: { path: nativePath, version } };
}

/** What the server needs from outside the namespace, where nothing can be fetched: the cache, and on an old host its glibc and patchelf. */
export function serverEnvironment(): Record<string, string> {
  const real = resolveLayout({ dev: true }) as { compatDir: string; toolsDir: string };
  const glibc = path.join(real.compatDir, "glibc-bookworm-x64");
  const patchelfDir = fs.existsSync(real.toolsDir) ? fs.readdirSync(real.toolsDir).find((name) => name.startsWith("patchelf-")) : undefined;
  const patchelf = patchelfDir === undefined ? null : path.join(real.toolsDir, patchelfDir, "bin", "patchelf");
  return {
    OPEN_BOTS_CACHE_DIR: cacheDir(),
    ...(fs.existsSync(path.join(glibc, "ld-linux-x86-64.so.2")) ? { OPEN_BOTS_GLIBC_DIR: glibc } : {}),
    ...(patchelf !== null && fs.existsSync(patchelf) ? { OPEN_BOTS_PATCHELF: patchelf } : {}),
  };
}

export type StubStack = Awaited<ReturnType<typeof startStubStack>>;

/**
 * Starts the stack under `root`: the launcher's state in `<root>/s` (wiped of a previous run's app
 * state), the scratch HOME in `<root>/h` (a sibling: the launcher refuses a state folder that holds
 * a server's home). `{ stub, openbots(...args), control, open(view), claudeStore, state, home, stop() }`.
 */
export async function startStubStack({ repo, root, ports, native }: { repo: string; root: string; ports: { t3: string; control: string; web: string }; native: string }) {
  const state = path.join(root, "s");
  const home = path.join(root, "h");
  for (const port of Object.values(ports)) if (OWNERS_PORTS.includes(port)) throw new Error(`port ${port} is not this run's`);
  if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
  fs.mkdirSync(state, { recursive: true, mode: 0o700 });
  for (const dir of ["cli", "claude-bots", "t3home", "control", "bots-state", "projects", "home", "connectors", "codex-bots", "claude-bin", "logs", "run"]) fs.rmSync(path.join(state, dir), { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  seedSandboxTools(state);
  const stub = await startClaudeStubModel({ logFile: path.join(state, "stub-model.jsonl") });
  fs.rmSync(path.join(state, "stub-model.jsonl"), { force: true });
  const claudeBin = path.join(state, "claude-bin");
  writeStubClaude({ dir: claudeBin, native, stubUrl: stub.url });
  const env: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(process.env)) if (!/^(CLAUDE|ANTHROPIC|AWS|OPEN_BOTS)_/.test(name)) env[name] = value;
  Object.assign(env, {
    HOME: home,
    PATH: [claudeBin, path.dirname(process.execPath), "/usr/bin", "/bin"].join(path.delimiter),
    OPEN_BOTS_DEV: "1",
    OPEN_BOTS_DEV_DIR: state,
    OPEN_BOTS_SERVER_PORT: ports.t3,
    OPEN_BOTS_CONTROL_PORT: ports.control,
    OPEN_BOTS_WEB_PORT: ports.web,
    OPEN_BOTS_CACHE_DIR: process.env.OPEN_BOTS_CACHE_DIR,
    OPEN_BOTS_GLIBC_DIR: process.env.OPEN_BOTS_GLIBC_DIR,
    OPEN_BOTS_PATCHELF: process.env.OPEN_BOTS_PATCHELF,
    OPEN_BOTS_CLAUDE_SETTINGS: path.join(home, "no-claude-settings.json"),
    OPEN_BOTS_QA_USERNS: "1",
  });
  const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web, "--with-claude");
  const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
  const chrome = await launchChrome({ args: ["--no-sandbox"] });
  const web = `http://127.0.0.1:${ports.web}`;
  /** A page of `view`, paired (`/pair?…` from `openbots pair`) and at the app shell. */
  const open = async (view: View): Promise<Page> => {
    const page = await chrome.newPage({ width: view.width, height: view.height, dark: view.dark });
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
    if (!link) throw new Error("no pairing link");
    await page.goto(link);
    await page.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
    if (view.dark) await page.evaluate("document.documentElement.classList.add('dark'), 'noop'");
    return page;
  };
  const claudeStore = path.join(state, "claude-bots", ".credentials.json");
  return {
    stub,
    openbots,
    control,
    open,
    web,
    t3Url: `http://127.0.0.1:${ports.t3}`,
    state,
    home,
    claudeStore,
    chrome,
    /** `openbots restart` as this stack was started (claude-bots on: a dev launcher keeps it off otherwise). */
    restart: () => openbots("restart", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web, "--with-claude"),
    stop: async () => {
      await Promise.resolve(chrome.close()).catch(() => undefined);
      try {
        openbots("stop");
      } catch {
        // not running
      }
      await stub.close();
    },
  };
}

/** A page-side condition for `waitFor`. */
export const when = (expression: string) => new Function(`return (${expression});`) as () => boolean;
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** `[data-testid=connect-claude]`'s step, or the setup screen's, or the path. */
export const stepOf = (page: Page) => page.evaluate("document.querySelector('[data-testid=connect-claude]')?.getAttribute('data-step') ?? document.querySelector('[data-testid=setup-wizard]')?.getAttribute('data-step') ?? location.pathname") as Promise<string>;

/**
 * Connect Claude on `page` from wherever its card is (the setup screen, or Settings), the way a
 * person does: Connect, then the code the sign-in page would show (a made-up `qa-good-` code the
 * stand-in takes). Resolves to the step it ended on ("connected", a Bot's path, or what it stopped at).
 */
export async function signInThroughApp(page: Page, { code = `qa-good-${Date.now()}` } = {}): Promise<string> {
  for (const testid of ["connect-claude-start", "connect-claude-retry"]) {
    const has = (await page.evaluate(`!!document.querySelector('[data-testid=${testid}]:not([disabled])')`)) as boolean;
    if (has) {
      await page.click(`[data-testid=${testid}]`);
      break;
    }
  }
  await page.waitFor("[data-testid=connect-claude-code]", { timeout: 60_000 });
  await page.evaluate(`(() => { const input = document.querySelector('[data-testid=connect-claude-code]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, ${JSON.stringify(code)}); input.dispatchEvent(new Event('input', { bubbles: true })); return 'ok'; })()`);
  await page.waitFor("[data-testid=connect-claude-code-send]:not([disabled])", { timeout: 10_000 });
  await page.click("[data-testid=connect-claude-code-send]");
  for (const at = Date.now(); Date.now() - at < 90_000; ) {
    const step = await stepOf(page);
    if (step === "connected" || step === "fix" || step.startsWith("/bots/")) return step;
    await sleep(300);
  }
  return await stepOf(page);
}

/** The text a person reads in `selector` (innerText), or "". */
export const textIn = (page: Page, selector: string) => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`) as Promise<string>;

/**
 * Types `text` into the chat's composer as a person does (once it takes the caret) and presses Send
 * once it is enabled. Resolves to whether Send was pressed.
 */
export async function writeInChat(page: Page, text: string): Promise<boolean> {
  for (const asked = Date.now(); Date.now() - asked < 30_000; await sleep(100)) {
    const state = (await page.evaluate(`(() => { const input = document.querySelector('[data-testid=composer-input]'); if (!input) return 'missing'; if (input.disabled) return 'disabled'; input.focus(); return document.activeElement === input ? 'focused' : 'unfocused'; })()`)) as string;
    if (state === "focused") break;
  }
  await page.send("Input.insertText", { text });
  for (const asked = Date.now(); Date.now() - asked < 10_000; await sleep(100)) {
    const ready = (await page.evaluate("(() => { const button = document.querySelector('[data-testid=composer-send]'); return !!button && !button.disabled; })()")) as boolean;
    if (ready) break;
  }
  return (await page.evaluate("(() => { const button = document.querySelector('[data-testid=composer-send]'); if (!button || button.disabled) return false; button.click(); return true; })()")) as boolean;
}

/**
 * A new install's first steps on `page`: /welcome, Connect Claude (signInThroughApp), "Start with
 * OpenBot", until its chat takes typing. Resolves to the steps it went through (for the log).
 */
export async function connectFirstBot(stack: StubStack, page: Page): Promise<ReadonlyArray<string>> {
  const seen: Array<string> = [];
  await page.goto(`${stack.web}/welcome`);
  await page.waitFor(when("!!document.querySelector('[data-testid=connect-claude-start]')"), { timeout: 120_000 });
  seen.push(`welcome: ${(await textIn(page, "[data-testid=setup-wizard]")).replace(/\n+/g, " | ")}`);
  seen.push(`signed in: ${await signInThroughApp(page)}`);
  await page.waitFor(when("!!document.querySelector('[data-testid=first-bot-start]') || location.pathname.startsWith('/bots/')"), { timeout: 60_000 });
  if ((await page.evaluate("!!document.querySelector('[data-testid=first-bot-start]')")) === true) {
    await page.waitFor("[data-testid=first-bot-start]:not([disabled])", { timeout: 30_000 });
    await page.click("[data-testid=first-bot-start]");
  }
  await page.waitFor(when("location.pathname.startsWith('/bots/') && !!document.querySelector('[data-testid=composer-input]')"), { timeout: 90_000 });
  seen.push(`chat: ${await page.evaluate("location.pathname")}`);
  return seen;
}

/** The first Bot's record (`<state>/bots-state/<slug>/state.json`): its project, home chat and model. */
export function botRecord(stack: StubStack, slug: string): { projectId: string; homeThreadId: string; providerInstanceId: string; model: string } {
  return JSON.parse(fs.readFileSync(path.join(stack.state, "bots-state", slug, "state.json"), "utf8"));
}

/** A server token for scripts (`openbots token`), with the scopes a routine or a chat read needs. */
export function serverToken(stack: StubStack): { url: string; token: string } {
  const token = (JSON.parse(stack.openbots("token", "--json", "--scope", "orchestration:operate", "--scope", "orchestration:read")) as { token: string }).token;
  return { url: stack.t3Url, token };
}

/** Waits for `test` (polled every 500 ms) up to `ms`; resolves to whether it held. */
export async function until(test: () => Promise<boolean> | boolean, ms: number): Promise<boolean> {
  for (const at = Date.now(); Date.now() - at < ms; await sleep(500)) if (await test()) return true;
  return await test();
}

/** The cards in the chat, as a person reads them: `{ text, action, buttons }` each. */
export const errorCards = (page: Page) =>
  page.evaluate(`[...document.querySelectorAll('[data-testid=error-card]')].map((card) => ({ text: card.innerText.replace(/\\n+/g, ' | '), action: card.getAttribute('data-action'), buttons: [...card.querySelectorAll('button, a')].map((b) => ({ text: b.innerText.trim(), testid: b.getAttribute('data-testid'), href: b.getAttribute('href') })) }))`) as Promise<Array<{ text: string; action: string | null; buttons: Array<{ text: string; testid: string | null; href: string | null }> }>>;

/** Removes a scratch root the run made (removeState: read-only parts made writable, what is left said by name). */
export function removeRoot(root: string): void {
  removeState(root);
}
