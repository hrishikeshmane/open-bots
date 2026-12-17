#!/usr/bin/env node
// A Claude Bot's sign-in refused mid-chat, end to end on the REAL Claude Code against a loopback
// stub model (fixtures/claude-stub-stack.ts: a network namespace of its own, signed in through the
// app's own Connect Claude with a made-up code, never a real account). The sign-in "ends" the way an
// account ends one: the login file stays, the API refuses its token (401 authentication_error).
//   reply    signed in, a message gets Claude Code's reply through the stub;
//   refused  the sign-in ends, the next message: the chat card "Sign in again" (Claude Code's own
//            words folded under Details), the sidebar row says so, Claude Code stops by itself;
//   way out  the card's Sign in leads to Settings › Models and usage; what that page offers is
//            written down (a way to sign in again there is unit follow-ups-8's to add; until it
//            lands this script reports it on a NOTE line, never as a pass);
//   again    signed in again (the launcher's own sign-in, which the app's Connect Claude calls):
//            nothing is sent by itself, the card's Try again sends the message once, on the new
//            sign-in, and the reply shows without a reload.
// Pictures at 1440 light and 390 dark in --shots.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/claude-refused-e2e.ts --t3-port 4895 --control-port 4896 --web-port 4897 [--claude <native Claude Code>] [--state <dir>] [--shots <dir>]
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
// @ts-ignore: plain JS helpers
import { REFUSED_TOKEN_BODY } from "./fixtures/claude-stub-model.mjs";
import { botRecord, connectFirstBot, enterStubStack, errorCards, removeRoot, serverToken, sleep, startStubStack, textIn, until, VIEWS, writeInChat } from "./fixtures/claude-stub-stack.ts";

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4895" },
    "control-port": { type: "string", default: "4896" },
    "web-port": { type: "string", default: "4897" },
    claude: { type: "string" },
    state: { type: "string" },
    shots: { type: "string", default: path.join(os.tmpdir(), "claude-refused-shots") },
  },
});
const { sealed, native } = enterStubStack(self, values.claude);
const say = (text: string) => process.stdout.write(`${text}\n`);
let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed += 1;
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 1200)}`}`);
};
const shots = path.resolve(values.shots!);
fs.mkdirSync(shots, { recursive: true });
const root = values.state === undefined ? fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "claude-refused-"))) : path.resolve(values.state!);
say(`Claude Code ${native.version}; namespace: loopback only, resolvers masked ${JSON.stringify(sealed.resolvers)}, covered ${JSON.stringify(sealed.covered)}`);

const QUESTION = "What is on my calendar today?";
const stack = await startStubStack({ repo, root, ports: { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! }, native: native.path });
try {
  const page = await stack.open(VIEWS.wide);
  for (const line of await connectFirstBot(stack, page)) say(`     ${line}`);
  const slug = (await page.evaluate("location.pathname.split('/')[2]")) as string;
  const bot = botRecord(stack, slug);
  const t3 = serverToken(stack);
  const chatNow = () => withT3Script(t3, (client) => client.threadChat(bot.homeThreadId)) as Promise<ThreadChatView>;

  // reply
  check("reply: a message sends", await writeInChat(page, "Hello"));
  check("reply: Claude Code answers through the stub, signed in as claude.ai (a Bearer token)", await until(async () => (await textIn(page, "[data-testid=chat-feed]")).includes("Hello from the stub model."), 120_000));
  const first = stack.stub.log.find((entry) => entry.main);
  check("reply: one model request, with the stand-in sign-in's token", first?.answer === 200 && typeof first.token === "string", first);

  // refused
  stack.stub.revoke();
  const asked = stack.stub.log.length;
  check("refused: the next message sends", await writeInChat(page, QUESTION));
  const ended = await until(async () => {
    const run = (await chatNow()).runs.at(-1);
    return run?.status === "failed";
  }, 180_000);
  await sleep(2000);
  const refusals = stack.stub.log.slice(asked).filter((entry) => entry.why === "revoked").length;
  check("refused: Claude Code was refused and ended the turn by itself", ended && refusals >= 1, { refusals, run: (await chatNow()).runs.at(-1)?.status });
  const cards = await errorCards(page);
  const card = cards.at(-1);
  say(`     card: ${card?.text}`);
  check("refused: the card says to sign in again, then try again", card?.action === "sign-in" && (card?.text.startsWith("Sign in again | Sign in to Claude again, then try again.") ?? false), card);
  check("refused: Sign in and Try again", (card?.buttons.some((button) => button.testid === "error-sign-in") ?? false) && (card?.buttons.some((button) => button.testid === "error-retry") ?? false), card?.buttons);
  await page.evaluate("[...document.querySelectorAll('[data-testid=error-card]')].at(-1).querySelector('[data-testid=error-details-toggle]').click(), 'noop'");
  await sleep(400);
  const details = await textIn(page, "[data-testid=error-details]");
  check("refused: Details holds Claude Code's own words for the refused token", details.includes(REFUSED_TOKEN_BODY.error.message) && details.startsWith("Failed to authenticate."), details);
  const side = (await textIn(page, "nav")).replace(/\n+/g, " | ");
  check("refused: the sidebar's row says to sign in again", side.includes("Sign in to Claude again, then try again."), side);
  await page.evaluate("[...document.querySelectorAll('[data-testid=error-card]')].at(-1).scrollIntoView({ block: 'center' }), 'noop'");
  await sleep(300);
  await page.screenshot(path.join(shots, "01-refused-1440-light.png"));
  const phone = await stack.open(VIEWS.phone);
  await phone.goto(`${stack.web}/bots/${slug}`);
  await phone.waitFor("[data-testid=error-card]", { timeout: 60_000 });
  await sleep(1200);
  await phone.evaluate("[...document.querySelectorAll('[data-testid=error-card]')].at(-1).scrollIntoView({ block: 'center' }), 'noop'");
  await sleep(300);
  await phone.screenshot(path.join(shots, "02-refused-390-dark.png"));
  const probe = (() => {
    try {
      return (JSON.parse(fs.readFileSync(path.join(stack.state, "t3home", "caches", "claude-bots.json"), "utf8")) as { auth?: { status?: string } }).auth?.status ?? null;
    } catch {
      return null;
    }
  })();
  say(`     the server's own sign-in probe now: ${probe}`);

  // way out
  const href = card?.buttons.find((button) => button.testid === "error-sign-in")?.href ?? null;
  check("way out: Sign in leads to Settings › Models and usage", href === "/settings#providers", href);
  await page.click("[data-testid=error-card]:last-of-type [data-testid=error-sign-in]").catch(() => page.evaluate("[...document.querySelectorAll('[data-testid=error-sign-in]')].at(-1).click(), 'noop'"));
  await sleep(2500);
  const settings = (await page.evaluate("(document.querySelector('[role=dialog]') ?? document.querySelector('main'))?.innerText ?? ''")) as string;
  const offers = (await page.evaluate("[...(document.querySelector('[role=dialog]') ?? document).querySelectorAll('button, a')].map((b) => b.innerText.trim()).filter((t) => /sign in|connect/i.test(t))")) as Array<string>;
  say(`     Settings › Models and usage reads: ${settings.replace(/\n+/g, " | ").replace(/\/\S+/g, "<path>").slice(0, 500)}`);
  if (offers.length === 0) say("NOTE way out: Settings › Models and usage offers nothing to sign in again with (it reads the server's probe, still signed in); unit follow-ups-8 adds it");
  else say(`     way out: Settings offers ${JSON.stringify(offers)}`);
  await page.screenshot(path.join(shots, "03-settings-1440-light.png"));

  // again
  const started = await stack.control.claudeSetup.signIn();
  await sleep(1500);
  const coded = await stack.control.claudeSetup.code(`qa-good-again-${Date.now()}`);
  const connected = await until(async () => {
    const setup = await stack.control.claudeSetup.get();
    return setup.ok && setup.value.signIn.phase === "connected";
  }, 30_000);
  check("again: signed in again (the launcher's own sign-in, a new made-up token)", started.ok && coded.ok && connected);
  const quiet = stack.stub.log.length;
  await sleep(30_000);
  check("again: nothing is sent by itself after signing in again", stack.stub.log.length === quiet, stack.stub.log.slice(quiet));
  await page.goto(`${stack.web}/bots/${slug}`);
  await page.waitFor("[data-testid=error-card] [data-testid=error-retry]:not([disabled])", { timeout: 60_000 });
  const tried = stack.stub.log.length;
  await page.evaluate("[...document.querySelectorAll('[data-testid=error-card]')].at(-1).querySelector('[data-testid=error-retry]').click(), 'noop'");
  const answered = await until(async () => (await chatNow()).runs.at(-1)?.status === "completed", 120_000);
  await sleep(2000);
  const retried = stack.stub.log.slice(tried).filter((entry) => entry.main);
  check("again: Try again sends the message once, on the new sign-in, and Claude Code answers", answered && retried.length === 1 && retried[0]!.answer === 200 && retried[0]!.token !== first?.token, retried);
  const feed = await textIn(page, "[data-testid=chat-feed]");
  check("again: the reply shows without a reload", feed.trimEnd().endsWith("Hello from the stub model."), feed.slice(-200));
  await page.screenshot(path.join(shots, "04-answered-1440-light.png"));
  check("nothing but the stub's two routes was asked for", stack.stub.unknown.length === 0, stack.stub.unknown);
  say(`     stub model requests: ${stack.stub.log.length} (POST /v1/messages and count_tokens only; the namespace has no other network)`);
} catch (error) {
  check("the run finished", false, String(error instanceof Error ? error.stack : error));
} finally {
  await stack.stop();
  if (values.state === undefined) removeRoot(root);
}
say(failed === 0 ? "PASS" : `FAIL (${failed})`);
process.exit(failed === 0 ? 0 : 1);
