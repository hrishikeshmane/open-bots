#!/usr/bin/env node
// A Claude Bot's sign-in refused mid-chat, end to end on the REAL Claude Code against a loopback
// stub model (fixtures/claude-stub-stack.ts: a network namespace of its own, signed in through the
// app's own Connect Claude with a made-up code, never a real account). The sign-in "ends" the way an
// account ends one: the login file stays, the API refuses its token (401 authentication_error).
//   reply    signed in, a message gets Claude Code's reply through the stub;
//   refused  the sign-in ends, the next message: the chat card "Sign in again" (Claude Code's own
//            words folded under Details), the sidebar row says so, Claude Code stops by itself;
//   said     the server's own probe still says signed in (the login file is there), but the
//            launcher remembers the refused turn: `openbots status` says the sign-in ended, the
//            setup row atop the sidebar leads to a screen that says Claude refused it;
//   way out  the card's Sign in leads to Settings › Models and usage; the Claude row says
//            "Sign-in refused" (not "Signed in") and opens with a quiet Sign in again, focused;
//   again    signed in again (the launcher's own sign-in, which the app's Connect Claude calls):
//            status and Settings say signed in again by themselves, nothing is sent by itself,
//            the card's Try again sends the message once, on the new sign-in, and the reply shows
//            without a reload.
// Pictures at 1440 light and 390 dark in --shots (the Claude row refused and signed in again too).
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/claude-refused-e2e.ts --t3-port 4895 --control-port 4896 --web-port 4897 [--claude <native Claude Code>] [--state <dir>] [--shots <dir>]
import "../lib/privateHome.mjs";

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
import { SIGN_IN_ENDED_BLOCKER } from "../../apps/openbots/src/statusBlockers.mjs";
import { SIGN_IN_REFUSED_SUMMARY } from "../../packages/bot-kit/src/readiness/index.ts";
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
  // What the server recorded for that turn, for a failure below to explain itself.
  const recorded = await chatNow();
  say(`     recorded: ${JSON.stringify(recorded.items.filter((item) => item.runId === recorded.runs.at(-1)?.id))}`);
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

  // said
  const statusNow = () => {
    try {
      return stack.openbots("status");
    } catch (error) {
      return String((error as { stdout?: string }).stdout ?? error);
    }
  };
  // The words before the command (a dev stack names its command `npm run openbots --`).
  const ENDED = SIGN_IN_ENDED_BLOCKER.split(":")[0]!;
  const refusedStatus = await until(() => statusNow().includes(ENDED), 60_000);
  const statusText = statusNow();
  check("said: openbots status says the sign-in ended, while the server's own probe says signed in", refusedStatus && probe === "authenticated", statusText.split("\n").filter((line) => /sign-in|signed/i.test(line)));
  const setupRow = await until(async () => /Finish setting up/.test(await textIn(page, "[data-testid=roster-readiness]")), 60_000);
  check("said: the setup row atop the sidebar says there is something to finish", setupRow, await textIn(page, "[data-testid=roster-readiness]"));
  await page.evaluate("document.querySelector('[data-testid=roster-readiness]').click(), 'noop'");
  const fixShown = await until(async () => (await textIn(page, "[data-testid=setup-fix]")).includes(SIGN_IN_REFUSED_SUMMARY), 30_000);
  const fix = (await page.evaluate("(() => { const fix = document.querySelector('[data-testid=setup-fix]'); return fix ? { check: fix.getAttribute('data-check'), text: fix.innerText.replace(/\\n+/g, ' | '), href: fix.querySelector('[data-testid=readiness-sign-in-again]')?.getAttribute('href') ?? null } : null; })()")) as { check: string; text: string; href: string | null } | null;
  check("said: it leads to a screen that says Claude refused the sign-in, with Sign in again to the Claude row", fixShown && fix?.check === "bots-login" && fix.href === "/settings?row=claude#usage", fix);
  await page.screenshot(path.join(shots, "03a-setup-refused-1440-light.png"));
  await page.goto(`${stack.web}/bots/${slug}`);
  await page.waitFor("[data-testid=error-card] [data-testid=error-sign-in]", { timeout: 60_000 });

  // way out
  const href = card?.buttons.find((button) => button.testid === "error-sign-in")?.href ?? null;
  check("way out: Sign in leads to Settings › Models and usage, the Claude row", href === "/settings?row=claude#usage", href);
  await page.click("[data-testid=error-card]:last-of-type [data-testid=error-sign-in]").catch(() => page.evaluate("[...document.querySelectorAll('[data-testid=error-sign-in]')].at(-1).click(), 'noop'"));
  await sleep(2500);
  const settings = (await page.evaluate("(document.querySelector('[role=dialog]') ?? document.querySelector('main'))?.innerText ?? ''")) as string;
  const offers = (await page.evaluate("[...(document.querySelector('[role=dialog]') ?? document).querySelectorAll('button, a')].map((b) => b.innerText.trim()).filter((t) => /sign in|connect/i.test(t))")) as Array<string>;
  say(`     Settings › Models and usage reads: ${settings.replace(/\n+/g, " | ").replace(/\/\S+/g, "<path>").slice(0, 500)}`);
  const again = (await page.evaluate("document.activeElement?.getAttribute('data-testid') ?? null")) as string | null;
  check("way out: the Claude row offers Sign in again, focused", offers.includes("Sign in again") && again === "provider-claude-sign-in-again", { offers, focused: again });
  const claudeRow = () => textIn(page, "[data-testid=provider-claude]");
  const rowRefused = await claudeRow();
  check("way out: the Claude row says the sign-in was refused, not signed in", rowRefused.includes("Sign-in refused") && rowRefused.includes(SIGN_IN_REFUSED_SUMMARY) && !rowRefused.includes("Signed in · Claude.ai"), rowRefused.replace(/\n+/g, " | "));
  await page.screenshot(path.join(shots, "03-settings-1440-light.png"));
  await phone.goto(`${stack.web}/settings?row=claude#usage`);
  await phone.waitFor("[data-testid=provider-claude]", { timeout: 60_000 });
  await until(async () => (await textIn(phone, "[data-testid=provider-claude]")).includes("Sign-in refused"), 30_000);
  await phone.evaluate("document.querySelector('[data-testid=provider-claude]').scrollIntoView({ block: 'start' }), 'noop'");
  await sleep(300);
  await phone.screenshot(path.join(shots, "03b-settings-refused-390-dark.png"));

  // again
  const started = await stack.control.claudeSetup.signIn();
  await sleep(1500);
  const coded = await stack.control.claudeSetup.code(`qa-good-again-${Date.now()}`);
  const connected = await until(async () => {
    const setup = await stack.control.claudeSetup.get();
    return setup.ok && setup.value.signIn.phase === "connected";
  }, 30_000);
  check("again: signed in again (the launcher's own sign-in, a new made-up token)", started.ok && coded.ok && connected);
  const clearedStatus = await until(() => !statusNow().includes(ENDED), 30_000);
  check("again: openbots status no longer says the sign-in ended (the refusal was before this sign-in)", clearedStatus, statusNow().split("\n").filter((line) => /sign-in|signed/i.test(line)));
  const rowAgain = await until(async () => (await claudeRow()).includes("Signed in · Claude.ai"), 45_000);
  check("again: the Claude row says signed in again, by itself", rowAgain && !(await claudeRow()).includes("Sign-in refused"), (await claudeRow()).replace(/\n+/g, " | "));
  await page.screenshot(path.join(shots, "03c-settings-again-1440-light.png"));
  await phone.goto(`${stack.web}/settings?row=claude#usage`);
  await phone.waitFor("[data-testid=provider-claude]", { timeout: 60_000 });
  await until(async () => (await textIn(phone, "[data-testid=provider-claude]")).includes("Signed in · Claude.ai"), 30_000);
  await phone.evaluate("document.querySelector('[data-testid=provider-claude]').scrollIntoView({ block: 'start' }), 'noop'");
  await sleep(300);
  await phone.screenshot(path.join(shots, "03d-settings-again-390-dark.png"));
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
  check("again: after the reply, status still says nothing of a refused sign-in", !statusNow().includes(ENDED));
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
