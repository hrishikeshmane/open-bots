// Saved approval rules: the answerer (docs/hld/saved-rules.md §4 option C, Fable round 1). It runs
// in the launcher and watches T3's shell over the launcher's own session (limits/t3.mjs,
// `orchestration:read` + `orchestration:operate`: sr-scope). For a new pending card in a Claude
// Bot's thread it reads the card, and when a rule of that Bot matches it exactly (ruleMatch.mjs)
// it answers Allow once (`accept`). Never "Allow this session", never anything else: no Claude
// mode, rule or directory changes, so every later card is checked again.
//
// It answers nothing for a Bot whose store is broken or whose audit is altered (rules.mjs
// `usableRules`; `status().problems` names why), a card someone holds in the claim registry
// (ruleClaims.mjs: the user has it on screen, or a tab's edit grant answers it), a card of another
// provider session, instance or Bot folder, or a suspended rule. It answers `edit`, `command`,
// `web-host` and `destination` rules (build order, Fable §d steps 2-4); Codex Bots have none. A
// destination rule answers at most RULE_DAILY_CAP sends a day, a web-host rule at most
// RULE_DAILY_CAP fetches a day in routine runs, and each use of either in a routine's run is
// pushed (ruleEvents.mjs → the notifier; Fable round 1 change 8, step 4 review): what the body or
// the URL carries is unmatched, so how often and whether you see it are the levers left.
//
// `browser-site` rules (the computer's "Allow for this site") are made here from a computer confirm
// card (`mcp__computer__preview_confirm`) but never answered by it: the browser host consults them
// itself (supervisor.mjs `siteAllowed`), so `consider` leaves every such card to the owner.
//
// And cards nobody can answer where they were asked (awayDecline.mjs): a routine's or a channel
// chat's card, after its wait, is declined (never anything else) and its run told once to carry on.
//
// One question card too: T3's own "Compact it before continuing?" (Claude's resume question, the
// adapter's resumeCompaction.ts), asked when an idle chat of 100k+ tokens resumes. On a routine's
// run nobody is there to tap it and the run would wait for good, so it is answered Keep everything
// (no summary turn, nothing written or spent). On the owner's own turn the card is theirs.
import * as path from "node:path";

import { importKit } from "../kit.mjs";
import { canonicalPath } from "../paths.mjs";
import { loadScriptClient } from "../limits/kit.mjs";
import * as Bots from "./bots.mjs";
import * as fs from "node:fs";

import { connectorSandboxPolicy, SETTINGS_FILE } from "./botsSettingsState.mjs";
import { shellStartupEnv } from "./botsRules.mjs";
import { findClaudeToolUse, rawInputProblem } from "./claudeToolUse.mjs";
import { getAllowlist, getManifest } from "./connectors.mjs";
import { RULE_DAILY_CAP, loadDestinationKit, matchDestination, qualifyDestination } from "./ruleDestination.mjs";
import { emitRuleEvent } from "./ruleEvents.mjs";
import { registrableDomain } from "../computer/psl.mjs";
import { linkedPlace } from "./editGrant.mjs";
import { commandReady, EDIT_TOOLS, matchCommand, matchEdit, matchWebHost, qualifyEdit, qualifyWebHost } from "./ruleMatch.mjs";
import { addRule, browserSiteProblem, recordRuleUse, usableRules } from "./rules.mjs";
import { botLevel, loadPermissionsKit, recordLevelUse } from "./permissions.mjs";
import { cardAction, editAction, fakeCard } from "./rulesLevel.mjs";
import { awayEntries, createAwayDecliner } from "./awayDecline.mjs";
import { createCodexTurnWatch } from "./codexTurnFailures.mjs";
import { createStartLoopWatch } from "./startLoops.mjs";
import { createSignInRefusalWatch } from "./signInRefusal.mjs";
import { createFolderTurns } from "./folderTurns.mjs";
import { createHandAllows } from "./handAllows.mjs";
import { createSessionAllows } from "./sessionAllows.mjs";
import { markChanged } from "./changed.mjs";
import { ledgerAttribution } from "./handoffs.mjs";
import { seatOf, underRoomsRoot } from "./roomSeats.mjs";
import { botsPath, sandboxToolsBin } from "./sandbox.mjs";
import { isUnauthorized, watchFailureMatters } from "../serverGuard.mjs";

/** The only provider instance whose cards a rule answers in this step. */
export const RULES_INSTANCE_ID = "claude-bots";
/** QA only: a dev launcher's fake agent, whose cards a permission level (never a rule) answers by their words. */
export const FAKE_LEVEL_INSTANCES = Object.freeze(["fake"]);

/** The computer's confirm tool as Claude names it (bot-kit chat/computer.ts COMPUTER_CONFIRM_TOOL, Claude's spelling). */
export const COMPUTER_CONFIRM = "mcp__computer__preview_confirm";
/** A linked tool item that is the computer's confirm: its full name, or its bare name from the `computer` server (bot-kit isComputerConfirm). */
const isComputerConfirmTool = (tool) =>
  tool?.kind === "tool" && typeof tool.toolName === "string" && (tool.toolName === COMPUTER_CONFIRM || (tool.toolSource?.key === "mcp:computer" && /(?:^|[_.])preview_confirm$/.test(tool.toolName)));
/** What the card says when a confirm is a send or a click: it never becomes a rule. */
/**
 * What a push or a channel notification says a rule did: a fixed phrase per card kind (compose.ts's
 * contract: never a command, recipient, host or file name). The card's own `summary` stays on this
 * computer (the rules audit, the app).
 */
export const RULE_PUSH_PHRASE = Object.freeze({ destination: "Sent a message", "web-host": "Fetched a web page", command: "Ran a command", edit: "Edited a file", "browser-site": "Opened a site" });

export const BROWSER_SEND_NOTE = "Only opening a site can be allowed for good; sending data asks each time.";

let policy = null;
const loadPolicy = () => (policy ??= importKit("t3-adapter/policy"));

/**
 * A card T3 closed with nobody's yes or no (a Stop, a server restart, its session's end), as the
 * chat still shows it: the approval rebuilt from T3's request and its turn item, or null. Null for
 * a card someone answered (the user's Allow or Deny, a rule's Allow), one still open, or one whose
 * item is not in the chat's window. A Stop's own `cancel` allowed and denied nothing, so it counts
 * as nobody's answer (T3 drops these from `pending`, so "Allow next time" looks for them here).
 */
export function closedApproval(chat, requestId) {
  const request = (chat.requests ?? []).find((candidate) => candidate.id === requestId) ?? null;
  if (request === null) return null;
  const decision = request.decision ?? null;
  if (decision !== null && decision !== "cancel") return null;
  if (request.status === "pending" && request.leftOpen !== true) return null;
  const item = (chat.items ?? []).find((candidate) => candidate.kind === "approval" && candidate.requestId === requestId) ?? null;
  if (item === null || typeof item.requestKind !== "string") return null;
  return {
    requestId,
    requestKind: item.requestKind,
    createdAt: item.startedAt ?? item.updatedAt ?? null,
    prompt: item.prompt ?? null,
    appName: item.appName ?? null,
    options: item.options ?? null,
    // The provider's id for the call, as a live card has it (T3's request ref), else its item's.
    nativeId: request.nativeId ?? item.nativeId ?? null,
    providerTurnId: item.providerTurnId ?? null,
    runId: item.runId ?? null,
    live: false,
    providerSessionId: null,
  };
}

/**
 * The card `requestId` in `chat`, as a rule would see it: `{ ok: true, approval, kind, … }` or
 * `{ ok: false, reason }`. A live card of a Claude Bot, asked by the thread's current provider
 * session, linked by its native id: a file change naming one file (`edit`, `file`), a Bash command
 * (`command`, `command`), a WebFetch (`web-host`) or a connector call (`destination`, `toolName`);
 * the last two take their input from Claude's own record (withRawInput). `routineId`: the routine
 * whose run asked (bot-kit `routineOfRun`, when given), else null. `closed`: a card that can't be
 * answered any more ("Allow next time" saves its rule, nothing is answered): still listed with its
 * session ended, or closed by T3 with nobody's answer (`closedApproval`: a Stop, a restart). Its
 * run must be in the thread and have run on claude-bots (T3 keeps the instance per run).
 */
export function ruleCard(chat, requestId, { linkApprovalTool, linkIsConnector = () => false, routineOfRun = null, closed = false, instances = [RULES_INSTANCE_ID] }) {
  const no = (reason) => ({ ok: false, reason });
  if (chat === null || typeof chat !== "object") return no("the chat isn't loaded");
  if (!instances.includes(chat.model?.instanceId)) return no("not a Claude Bot's chat");
  const listed = (chat.pending?.approvals ?? []).find((candidate) => candidate.requestId === requestId) ?? null;
  const approval = listed ?? (closed ? closedApproval(chat, requestId) : null);
  if (approval === null) return no("the card is not open");
  if (closed) {
    if (approval.live) return no("the card can still be answered");
    const run = (chat.runs ?? []).find((candidate) => candidate.id === approval.runId);
    if (run === undefined) return no("its turn is not in this chat");
    if (!instances.includes(run.instanceId)) return no("another provider asked");
  } else {
    if (!approval.live || !approval.providerSessionId) return no("the card has no live session");
    if (chat.providerSession?.id !== approval.providerSessionId) return no("another session asked");
  }
  if (approval.requestKind !== "file-change" && approval.requestKind !== "command") return no("only file edits and commands have rules yet");
  const approvalItem = (chat.items ?? []).find((item) => item.kind === "approval" && item.requestId === requestId) ?? null;
  const link = linkApprovalTool(approval, chat.items ?? [], approvalItem);
  const routineId = routineOfRun === null || !Array.isArray(chat.runs) ? null : routineOfRun(chat, approval.runId ?? approvalItem?.runId ?? null);
  // WebFetch: T3 asks with kind `command` and links a web_search item; its URL is taken from Claude's own record (withRawInput).
  // (The policy linker knows only tool, command and file-change items: a web_search item is found by its native id here.)
  const webItem = approval.requestKind === "command" && typeof approval.nativeId === "string" ? ((chat.items ?? []).findLast((item) => item.kind === "web_search" && item.nativeId === approval.nativeId) ?? null) : null;
  if (webItem !== null) return { ok: true, approval, kind: "web-host", toolUseId: approval.nativeId, routineId };
  // The computer's confirm (an MCP tool of the Bot's `computer` server): its token and summary are taken from Claude's own record.
  if (link !== null && link.how === "native" && isComputerConfirmTool(link.tool)) return { ok: true, approval, kind: "browser-site", toolUseId: approval.nativeId ?? link.tool.nativeId ?? null, routineId };
  // A connector call (an MCP tool of the Bot's `connectors` server): its input is taken from Claude's own record too.
  if (link !== null && link.how === "native" && link.tool.kind === "tool" && linkIsConnector(link)) {
    if (typeof link.tool.toolName !== "string" || link.tool.toolName === "") return no("it names no tool");
    return { ok: true, approval, kind: "destination", toolName: link.tool.toolName, toolSourceKey: link.tool.toolSource?.key ?? null, toolUseId: approval.nativeId ?? link.tool.nativeId ?? null, routineId };
  }
  if (approval.requestKind === "command") {
    // T3's command item carries the Bash tool's `command` field as it is (commandInputFromClaudeTool).
    if (link === null || link.how !== "native" || link.tool.kind !== "command") return no("not linked to its command");
    if (typeof link.tool.command !== "string" || link.tool.command === "") return no("it names no command");
    return { ok: true, approval, kind: "command", command: link.tool.command, toolUseId: approval.nativeId ?? link.tool.nativeId ?? null };
  }
  if (link === null || link.how !== "native" || link.tool.kind !== "file_change") return no("not linked to its file change");
  const files = (link.tool.paths ?? []).filter((file) => typeof file === "string" && file !== "");
  if (files.length !== 1) return no(files.length === 0 ? "it names no file" : "it names more than one file");
  return { ok: true, approval, kind: "edit", file: files[0], itemId: link.tool.id ?? null, toolUseId: approval.nativeId ?? link.tool.nativeId ?? null };
}

/**
 * QA only (a dev launcher with OPEN_BOTS_DEV_FAKE_RULE_OFFERS=1, dock-e2e): the fake agent's cards
 * are read for the "Always allow" OFFER too, so a browser check sees a real offer's label. Never
 * for a rule: the create path reads claude-bots cards only (and checks Claude's own record of the
 * call, which the fake has none of). Empty in prod.
 */
export function devRuleOfferInstances({ dev, env = process.env } = {}) {
  return dev === true && env.OPEN_BOTS_DEV_FAKE_RULE_OFFERS === "1" ? ["fake"] : [];
}

/**
 * What a rule of this Bot is matched against now: its folder, every Bot folder, and for commands
 * the host's posture, read at answer time (Fable round 1 changes 2-4): the sandbox required and
 * available with no escape (connectorSandboxPolicy, as for acting connector grants), every command
 * starting in the Bot folder and the shell startup files pinned (both in the bots settings' env, as
 * the last ensure wrote them), the session's PATH as the launcher gives the instance, and every
 * Bot-writable folder a program must not resolve into.
 */
export function ruleContext(paths, bot, { env = process.env } = {}) {
  let settings = null;
  try {
    settings = JSON.parse(fs.readFileSync(path.join(paths.claudeBotsDir, SETTINGS_FILE), "utf8"));
  } catch {
    settings = null;
  }
  const settingsEnv = settings !== null && typeof settings.env === "object" && settings.env !== null ? settings.env : {};
  return {
    folder: bot.folder,
    botFolders: bot.botFolders,
    sandboxed: connectorSandboxPolicy(paths, { env }).sandboxed === true,
    cwdPinned: settingsEnv.CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR === "1",
    shellPinned: Object.entries(shellStartupEnv(paths)).every(([name, value]) => settingsEnv[name] === value),
    pathValue: botsPath({ env, toolsBin: sandboxToolsBin(paths) }).value,
    writable: [...bot.botFolders, paths.botTmpDir, Bots.projectsTempDir(paths)].filter((dir) => typeof dir === "string"),
  };
}

/**
 * How long a card's raw call is looked for in Claude's transcript before the card is left to the
 * user (step 3 review). Measured offline (verify:bots-offline (sr-edit), (sr-cmd)): Claude's record
 * reaches its transcript 65-85 ms after it asks, so a card the launcher sees at once is looked for
 * again a few times, 1.5 s in all; a card T3 delivers later finds it at the first look.
 */
export const RAW_CALL_WAITS_MS = Object.freeze([0, 50, 100, 200, 400, 750]);

/**
 * Why the card's raw call (Claude's own record of it, by its tool_use id) does not stand for
 * exactly what the rule allows, or null: claudeToolUse.mjs. Fails closed: no record, no answer.
 */
export async function rawCallProblem(paths, card, folders, options = {}) {
  if (card.kind === "web-host" || card.kind === "destination" || card.kind === "browser-site") return null; // its input IS the raw record (withRawInput)
  const raw = await rawCall(paths, card, folders, options);
  return rawInputProblem(card.kind, raw, { command: card.command ?? null, cardFile: card.file ?? null, editTools: EDIT_TOOLS });
}

/** Claude's record of the card's call, looked for a few times (RAW_CALL_WAITS_MS). */
export async function rawCall(paths, card, folders, { waits = RAW_CALL_WAITS_MS, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  let raw = { found: false, reason: "not looked up" };
  for (const waitMs of waits) {
    if (waitMs > 0) await sleep(waitMs);
    raw = findClaudeToolUse(paths.claudeBotsDir, { folders, toolUseId: card.toolUseId });
    if (raw.found) break;
  }
  return raw;
}

/**
 * A web-host or destination card with the call's input from Claude's own record (T3 keeps no
 * input for a WebFetch, and a preview or a copy for a connector call): the card with `input`, or
 * `{ ok: false, reason }` (no record, or another tool than the card's). A web card's result says
 * which tool Claude recorded (`tool`: WebFetch or WebSearch), found or not: T3 shows both alike.
 */
export async function withRawInput(paths, card, folders, options = {}) {
  if (!card.ok || (card.kind !== "web-host" && card.kind !== "destination" && card.kind !== "browser-site")) return card;
  const raw = await rawCall(paths, card, folders, options);
  if (!raw.found) return { ok: false, reason: raw.reason };
  if (card.kind === "browser-site") {
    if (raw.name !== COMPUTER_CONFIRM) return { ok: false, reason: `the call is ${raw.name}, not ${COMPUTER_CONFIRM}` };
    return { ...card, input: raw.input };
  }
  if (card.kind === "web-host") {
    if (raw.name !== "WebFetch") return { ok: false, reason: `the call is ${raw.name}, not WebFetch`, tool: typeof raw.name === "string" ? raw.name : null };
    return { ...card, input: raw.input, tool: "WebFetch" };
  }
  // T3 may name a connector tool bare (`slack_chat_post_message`, its source `mcp:connectors`);
  // Claude's record names it in full (`mcp__connectors__slack_chat_post_message`): the same tool of
  // the connectors server, or nothing. The rule is matched against Claude's own name.
  const { connectorToolOf, parseToolName } = await loadPolicy();
  const recorded = parseToolName(raw.name);
  const same = recorded?.server === "connectors" && connectorToolOf(raw.name)?.name === connectorToolOf(card.toolName, card.toolSourceKey ?? null)?.name;
  if (!same) return { ok: false, reason: `the call is ${raw.name}, not ${card.toolName}` };
  return { ...card, toolName: raw.name, input: raw.input };
}

/**
 * What a destination rule of this Bot is matched against now (ruleDestination.mjs): bot-kit's
 * helpers, the Bot's rules manifest and grant, the account its app sends as (Executor's catalog,
 * `executorCatalog()`; none known: only channels and repositories can qualify), where it sent
 * before (BotState `knownDestinations`) and the install's salt. Read at answer time.
 */
export async function destinationContext(paths, botId, toolName, { executorCatalog = async () => null } = {}) {
  const k = await loadDestinationKit();
  const manifest = getManifest(paths.connectorsDir, botId);
  const catalog = k.connectorCatalogFromManifest(manifest);
  const allowlist = getAllowlist(paths.connectorsDir, botId);
  const tool = k.connectorTool(toolName, null, catalog);
  let apps = null;
  try {
    apps = (await executorCatalog())?.apps ?? null;
  } catch {
    apps = null;
  }
  const { account, accounts } = tool === null ? { account: null, accounts: 0 } : k.grantAccount(allowlist, apps, tool.app.slug);
  let knownIds = null;
  try {
    knownIds = Bots.storedBotState(paths, botId)?.knownDestinations ?? null;
  } catch {
    knownIds = null;
  }
  return { kit: k, catalog, allowlist, account, accounts, knownIds, salt: Bots.destinationSalt(paths) };
}

/** The feed's line for a card a level answered: what it did, in the card's own terms. */
export function levelSummary(card, action, ctx) {
  if (!card.ok) return action === "search" ? "Searched the web" : null;
  switch (card.kind) {
    case "edit":
      return `Edit ${path.relative(canonicalPath(ctx.folder), card.file) || card.file}`;
    case "command":
      return `Run ${card.command.length > 200 ? `${card.command.slice(0, 200)}…` : card.command}`;
    case "web-host":
      return typeof card.input?.url === "string" ? `Fetch ${card.input.url.slice(0, 200)}` : "Fetched a web page";
    case "destination":
      return `Use ${card.toolName}`;
    default:
      return null;
  }
}

/** The edit tool input a file-change card stands for (T3 does not say which tool; any edit tool is the same rule). */
const editInput = (file) => ["Write", { file_path: file }];

/**
 * The first active rule that answers the card: `{ rule }` or `{ reason }`. Pure but for the file
 * checks (ruleMatch.mjs lstat's the target now).
 */
export function decideRule(rules, card, ctx) {
  if (!card.ok) return { reason: card.reason };
  // The browser host consults browser-site rules itself (siteAllowed): its confirm card is the owner's.
  if (card.kind === "browser-site") return { reason: "the browser consults its site rules itself" };
  let last = { command: "no rule for this command", "web-host": "no rule for this host", destination: "no rule for this destination" }[card.kind] ?? "no rule for this file";
  for (const rule of rules) {
    if (rule.kind !== card.kind || rule.suspended !== undefined) continue;
    const match =
      card.kind === "command"
        ? matchCommand(rule, "Bash", { command: card.command }, ctx)
        : card.kind === "web-host"
          ? matchWebHost(rule, "WebFetch", card.input)
          : card.kind === "destination"
            ? ctx.destination
              ? matchDestination(ctx.destination.kit, rule, card.toolName, card.input, ctx.destination)
              : { ok: false, reason: "no destination context" }
            : matchEdit(rule, ...editInput(card.file), ctx);
    if (match.ok) return { rule };
    last = match.reason;
  }
  return { reason: last };
}

/** Whether the card may become a rule now: `{ ok: true, kind, match, exact, summary }` (`exact`: the bytes it matches, shown verbatim) or `{ ok: false, reason }`. */
export function qualifyCard(card, ctx) {
  if (!card.ok) return card;
  if (card.kind === "browser-site") return qualifyBrowserSite(card, ctx);
  if (card.kind === "destination") {
    if (!ctx.destination) return { ok: false, reason: "no destination context" };
    const dest = qualifyDestination(ctx.destination.kit, card.toolName, card.input, ctx.destination);
    if (!dest.ok) return dest;
    return { ok: true, kind: "destination", match: { app: dest.app, tool: dest.tool, destinationId: dest.destinationId }, exact: dest.exact, summary: dest.summary };
  }
  if (card.kind === "web-host") {
    const web = qualifyWebHost("WebFetch", card.input);
    if (!web.ok) return web;
    const exact = web.port === 443 || web.port === 80 ? web.host : `${web.host}:${web.port}`;
    return { ok: true, kind: "web-host", match: { host: web.host, port: web.port }, exact, summary: `Fetch from ${exact}` };
  }
  if (card.kind === "command") {
    const ready = commandReady("Bash", { command: card.command }, ctx);
    if (!ready.ok) return ready;
    return { ok: true, kind: "command", match: { command: ready.command, folder: canonicalPath(ctx.folder) }, exact: ready.command, summary: `Run ${ready.command}` };
  }
  const qualified = qualifyEdit(...editInput(card.file), ctx);
  if (!qualified.ok) return qualified;
  return { ok: true, kind: "edit", match: { path: qualified.path }, exact: qualified.path, summary: `Edit ${path.relative(canonicalPath(ctx.folder), qualified.path)}` };
}

/**
 * Whether a computer confirm card may become a browser-site rule: `{ ok: true, kind, match: { site
 * }, exact: site, summary }` or `{ ok: false, reason, standing? }`. `ctx.browserStep`: what the host
 * says the card's token stands for (`tokenInfo(botId, token)`, read without spending it): only an
 * open (`navigate`) whose summary is the card's, byte for byte, to a registrable domain qualifies.
 * Sends and clicks never do (`standing`: the card says so).
 */
export function qualifyBrowserSite(card, ctx) {
  const no = (reason, standing = false) => ({ ok: false, reason, ...(standing ? { standing: true } : {}) });
  const input = card.input;
  if (input === null || typeof input !== "object" || typeof input.token !== "string" || typeof input.summary !== "string") return no("the call names no token and summary");
  const info = ctx?.browserStep ?? null;
  if (info === null || typeof info !== "object") return no("the browser no longer has this step waiting (it ran, or waited too long)");
  if (info.kind !== "navigate") return no(BROWSER_SEND_NOTE, true);
  if (typeof info.summary !== "string" || info.summary !== input.summary) return no("the card's summary is not the browser's");
  const site = typeof info.site === "string" ? info.site : "";
  const problem = browserSiteProblem(site);
  if (problem !== null) return no(`this site can't have a rule (${problem})`, true);
  if (registrableDomain(site) !== site) return no("not a whole site (a registrable domain)");
  return { ok: true, kind: "browser-site", match: { site }, exact: site, summary: `Use ${site} in the browser` };
}

/** The card helpers from the adapter's policy and bot-kit (loaded once). */
async function cardHelpers() {
  const [{ linkApprovalTool, linkIsConnector }, { routineOfRun }] = await Promise.all([loadPolicy(), loadDestinationKit()]);
  return { linkApprovalTool, linkIsConnector, routineOfRun };
}

/**
 * The match context for a card: ruleContext, plus the destination context for a connector card,
 * or what the browser host says a computer confirm's token stands for (`browserStep`).
 */
async function cardContext(paths, bot, card, { env, executorCatalog, computerTokenInfo }) {
  const ctx = ruleContext(paths, bot, { env });
  if (card.ok && card.kind === "browser-site") {
    let browserStep = null;
    try {
      const token = card.input?.token;
      browserStep = typeof token === "string" ? ((await computerTokenInfo(bot.botId, token)) ?? null) : null;
    } catch {
      browserStep = null;
    }
    return { ...ctx, browserStep };
  }
  if (!card.ok || card.kind !== "destination") return ctx;
  return { ...ctx, destination: await destinationContext(paths, bot.botId, card.toolName, { executorCatalog }) };
}

/**
 * The answerer. `session`: the launcher's cached T3 session (`token()`, `invalidate()`);
 * `claims`: the shared registry. `watch` (tests): replaces the adapter's `watchShell`.
 * `executorCatalog()`: Executor's catalog (executor.mjs, cached there), for the account a
 * destination rule's app sends as. `computerTokenInfo(botId, token)`: the browser host's
 * `tokenInfo` (what a computer confirm's token stands for, `{ site, kind, method, url, summary }` or
 * null; never spends it), for "Allow for this site".
 */
export function createRulesAnswerer({ paths, t3Url, session, claims, log = () => {}, watch = null, env = process.env, executorCatalog = async () => null, computerTokenInfo = async () => null, attribution = ledgerAttribution(paths), away: awayOptions = {}, codexTurns: codexTurnOptions = {}, signInRefusals: refusalOptions = {}, sessionAllows: sessionAllowOptions = {}, only = null }) {
  let stopping = false;
  let controller = null;
  let lookups = null;
  /** Whether the shell's first snapshot has come since the stream opened: until then the chats are unknown, not absent. */
  let shellReady = false;
  const projects = new Map();
  const threads = new Map();
  /** Per Bot id: why its rules answer nothing right now (fail closed). */
  const problems = new Map();
  const seen = new Set();
  let answered = 0;
  let answeredQuestions = 0;
  let answeredByLevel = 0;

  /** The Bot a thread belongs to: `{ botId, folder, identity }` or null. */
  const botOf = (thread) => {
    const project = projects.get(thread.projectId);
    if (project === undefined) return null;
    const root = canonicalPath(project.workspaceRoot);
    const folders = Bots.botFolderPaths(paths).map(canonicalPath);
    if (!folders.includes(root)) return null;
    const botId = path.basename(root);
    let identity = null;
    try {
      identity = Bots.botIdentity(paths, botId);
    } catch {
      identity = null;
    }
    return { botId, folder: root, botFolders: folders, identity };
  };

  // An edit answered by itself and a command never go on in one Bot folder at once (folderTurns.mjs).
  const folderTurns = createFolderTurns({
    threadsIn: (folder) => {
      if (lookups === null || !shellReady) return null;
      const here = new Set([...projects.values()].filter((project) => canonicalPath(project.workspaceRoot) === folder).map((project) => project.id));
      return [...threads.values()].filter((thread) => here.has(thread.projectId));
    },
    readChat: async (threadId) => {
      if (lookups === null) throw new Error("not connected");
      return lookups.threadChat(threadId);
    },
    // Not connected: it fails, and is asked again.
    readItem: async (threadId, itemId) => lookups.turnItem(threadId, itemId),
    stopped: () => stopping,
  });

  /**
   * Answers `card` when its turn in the folder comes: at once for a call that touches no file here.
   * `still()`: what was allowed is still true then (a link may have moved while it waited).
   */
  async function inTurn(threadId, requestId, bot, card, still, answer) {
    const turn = { folder: bot.folder, threadId, requestId, nativeId: card.approval?.nativeId ?? null, itemId: card.itemId ?? null };
    if (card.kind === "edit") {
      const done = await folderTurns.edit(turn, async () => still() && answer());
      if (!done) log(`rules: ${bot.botId}: ${requestId} left to the user (a command still runs in its folder, or its file moved)`);
      return;
    }
    if (card.kind === "command") await folderTurns.command(turn, async () => still() && answer());
    else await answer();
  }

  /** Whether a folder is a Bot's or a group chat's, or anywhere inside one. */
  const ofABot = (folder) => {
    const real = canonicalPath(folder);
    return underRoomsRoot(paths, folder) || Bots.botFolderPaths(paths).map(canonicalPath).some((root) => real === root || real.startsWith(`${root}${path.sep}`));
  };

  /** A chat of the Bot, a group chat's included, as handAllows.mjs reads and answers it. */
  function handChat(botId, threadId) {
    if (lookups === null || !shellReady || stopping) return { state: "unavailable" };
    const open = lookups;
    const thread = threads.get(threadId);
    const project = thread === undefined ? undefined : projects.get(thread.projectId);
    if (project === undefined) return { state: "gone", reason: "not a chat of this Bot" };
    const seat = seatOf(paths, project.workspaceRoot);
    const bot = seat === null ? botOf(thread) : { botId: seat.bot, folder: canonicalPath(project.workspaceRoot), botFolders: [] };
    // A chat in a folder of no Bot's at all: no command of a Bot runs there, and there is no turn to wait for.
    if (bot === null && !ofABot(project.workspaceRoot)) return { state: "direct" };
    if (bot === null || bot.botId !== botId) return { state: "gone", reason: "not a chat of this Bot" };
    return {
      folder: bot.folder,
      botFolders: bot.botFolders,
      root: project.workspaceRoot,
      seat: seat !== null,
      chat: () => open.threadChat(threadId),
      card: async (chat, requestId) => {
        const approval = (chat?.pending?.approvals ?? []).find((candidate) => candidate.requestId === requestId);
        if (approval === undefined) return { ok: false, reason: "the card is not open" };
        if (chat.model?.instanceId !== RULES_INSTANCE_ID || approval.requestKind !== "file-change") return { ok: false, direct: true };
        const card = ruleCard(chat, requestId, await cardHelpers());
        // One that names no file, or several, gets no rule, but the person may allow it all the same.
        return card.ok || /session/.test(card.reason) ? card : { ok: true, approval };
      },
      attended: (chat, runId) => attribution(chat, runId, threadId, readChat).then((run) => run.attended === true, () => false),
      respond: (requestId) => open.respond(threadId, requestId, "accept"),
    };
  }
  const handAllows = createHandAllows({ turns: folderTurns, claims, find: handChat, changed: (botId) => markChanged(["v1", "bots", botId, "edit-grant"]), log });

  // Cards nobody can answer where they were asked: declined after their wait (awayDecline.mjs). Not a room seat's.
  const away = createAwayDecliner({
    paths,
    claims,
    attribution,
    log,
    env,
    lookups: () => lookups,
    botOf: (threadId) => {
      const thread = threads.get(threadId);
      const project = thread === undefined ? undefined : projects.get(thread.projectId);
      if (project === undefined || underRoomsRoot(paths, project.workspaceRoot)) return null;
      return botOf(thread);
    },
    ...awayOptions,
  });
  // Codex Bot runs Codex ended in a way T3 can't read (codexTurnFailures.mjs): stopped as failed. Same shell, same session.
  const codexTurns = createCodexTurnWatch({ paths, lookups: () => lookups, log, ...codexTurnOptions });
  // A chat the server starts again and again though its agent can't start (startLoops.mjs). Same shell, same session.
  const startLoops = createStartLoopWatch({ lookups: () => lookups, log });
  // A claude-bots turn Claude Code ended authentication_failed (signInRefusal.mjs): remembered, for status, Settings and readiness. Same shell.
  const refusals = createSignInRefusalWatch({ paths, log, ...refusalOptions });

  // A session a page from before an update told "Allow this session": ended once its chat is quiet (sessionAllows.mjs). Same shell, same session.
  const sessionAllows = createSessionAllows({ lookups: () => lookups, log, ...sessionAllowOptions });

  async function consider(threadId, requestId) {
    const key = `${threadId} ${requestId}`;
    if (seen.has(key) || lookups === null) return;
    seen.add(key);
    if (seen.size > 5000) seen.clear();
    const thread = threads.get(threadId);
    if (thread === undefined) return;
    // A room seat's card (rooms phase 1 R6): every seat run is handoff-class, so no saved rule ever answers it.
    const seatProject = projects.get(thread.projectId);
    if (seatProject !== undefined && underRoomsRoot(paths, seatProject.workspaceRoot)) {
      log(`rules: ${requestId} is in a room; left to the user`);
      return;
    }
    const bot = botOf(thread);
    if (bot === null || bot.identity === null) return;
    if (only !== null && !only.has(bot.botId)) return;
    if (await handAllows.consider(bot.botId, threadId, requestId)) return;
    const usable = usableRules(paths, bot.botId, { identity: bot.identity });
    if (!usable.ok) {
      if (problems.get(bot.botId) !== usable.reason) log(`rules: ${bot.botId}: ${usable.reason}; answering nothing for it`);
      problems.set(bot.botId, usable.reason);
      return;
    }
    problems.delete(bot.botId);
    // A card OpenBots already declined while you were away is decided: nothing answers it again
    // (a launcher restart can see it pending once more before T3 drops it).
    if (awayEntries(paths, bot.botId, { threadId }).some((entry) => entry.event === "away-declined" && entry.requestId === requestId)) return;
    const ruleKinds = new Set(usable.rules.filter((rule) => rule.suspended === undefined).map((rule) => rule.kind));
    // The Bot's permission level answers what its table runs (permissions.mjs); "ask" answers nothing.
    let level = "ask";
    try {
      level = await botLevel(paths, bot.botId);
    } catch (error) {
      log(`rules: ${bot.botId}: couldn't read its permission level (${error?.message ?? error}); it asks`);
    }
    if (ruleKinds.size === 0 && level === "ask") return;
    const helpers = await cardHelpers();
    // The shell can say a card is pending before the thread's projection holds it or its linked
    // file change: read it again a few times before giving up (then the card is the user's).
    let card = { ok: false, reason: "not read" };
    let chat = null;
    for (const waitMs of [0, 250, 750, 2000]) {
      if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
      if (stopping || lookups === null) return;
      chat = await lookups.threadChat(threadId);
      card = ruleCard(chat, requestId, helpers);
      if (card.ok || !/not open|not linked|no live session|names no file/.test(card.reason)) break;
    }
    // QA: a dev launcher's fake agent card goes the level's way only (never a saved rule's).
    if (!card.ok && paths.dev === true && FAKE_LEVEL_INSTANCES.includes(chat?.model?.instanceId)) {
      if (level !== "ask") await considerFakeLevel(chat, threadId, requestId, bot, level, helpers);
      return;
    }
    if (!card.ok) return;
    // A computer confirm is always the owner's: the browser host applied its site rules before it asked.
    if (card.kind === "browser-site") return;
    const ruleMayAnswer = ruleKinds.has(card.kind);
    if (!ruleMayAnswer && level === "ask") return;
    if (!(await attendedRun(chat, card.approval?.runId ?? null, threadId, bot, requestId))) return;
    const folders = [bot.folder, projects.get(thread.projectId)?.workspaceRoot].filter(Boolean);
    const read = await withRawInput(paths, card, folders);
    const ctx = await cardContext(paths, bot, read, { env, executorCatalog, computerTokenInfo });
    if (ruleMayAnswer && read.ok) {
      const decision = decideRule(usable.rules, read, ctx);
      if (decision.rule !== undefined) return answerByRule(threadId, requestId, bot, read, ctx, decision.rule, folders);
    }
    if (level === "ask") return;
    const permissions = await loadPermissionsKit();
    const action = cardAction(read, ctx, { permissions, destination: read.ok && read.kind === "destination" ? (ctx.destination ?? null) : null });
    if (action === null || permissions.permissionVerdict(level, action) !== "run") return;
    // T3 keeps a trimmed copy of the call: what the level read must be Claude's own record of it.
    if (read.ok) {
      const rawProblem = await rawCallProblem(paths, read, folders);
      if (rawProblem !== null) {
        log(`rules: ${bot.botId}: ${requestId} left to the user (${rawProblem})`);
        return;
      }
    }
    const still = () => permissions.permissionVerdict(level, cardAction(read, ctx, { permissions, destination: ctx.destination ?? null }) ?? "other") === "run";
    await inTurn(threadId, requestId, bot, read, still, () => answerByLevel(threadId, requestId, bot, level, action, levelSummary(read, action, ctx)));
  }

  /**
   * Whether the card's run is the owner's or a routine's: a handoff run (or one nobody can
   * attribute: a broken ledger, a server-made message the ledger doesn't name) gets no saved rule
   * and no level answer (docs/hld/handoffs-rooms.md §2.8, Fable r1 change 6).
   */
  /** Another chat of the session (a helper's parent: ledgerAttribution), or null while not connected. */
  const readChat = async (threadId) => (lookups === null ? null : lookups.threadChat(threadId));

  async function attendedRun(chat, runId, threadId, bot, requestId) {
    let attended = false;
    try {
      attended = (await attribution(chat, runId, threadId, readChat)).attended === true;
    } catch (error) {
      log(`rules: ${bot.botId}: couldn't attribute the run of ${requestId} (${error?.message ?? error}); left to the user`);
      return false;
    }
    if (!attended) log(`rules: ${bot.botId}: ${requestId} is in a handoff run (or one OpenBots can't attribute); left to the user`);
    return attended;
  }

  async function answerByRule(threadId, requestId, bot, card, ctx, rule, folders) {
    // T3 keeps a trimmed copy of the call: the rule must match Claude's own record of it, byte for byte.
    const rawProblem = await rawCallProblem(paths, card, folders);
    if (rawProblem !== null) {
      log(`rules: ${bot.botId}: ${requestId} left to the user (${rawProblem})`);
      return;
    }
    await inTurn(threadId, requestId, bot, card, () => decideRule([rule], card, ctx).rule !== undefined, () => sendByRule(threadId, requestId, bot, card, ctx, rule));
  }

  async function sendByRule(threadId, requestId, bot, card, ctx, rule) {
    // Stopped (or the session closed) while it looked: nothing is answered on a stale session.
    if (stopping || lookups === null) return false;
    if (!claims.claim(threadId, requestId, "rule")) return false;
    let sent = false;
    try {
      const summary = qualifyCard(card, ctx).summary ?? null;
      const unattended = card.routineId !== null && card.routineId !== undefined;
      // Recorded first: an answer is never unaudited (an audit that cannot be written answers nothing).
      // A rule past its daily cap is refused here, in the same step: the card asks. Destination
      // rules count every send; web-host rules count (and are capped) only in routine runs.
      const cap = card.kind === "destination" ? { dailyCap: RULE_DAILY_CAP } : card.kind === "web-host" && unattended ? { dailyCap: RULE_DAILY_CAP, capUnattendedOnly: true } : {};
      recordRuleUse(paths, bot.botId, { identity: bot.identity, ruleId: rule.id, threadId, requestId, summary, unattended, ...cap });
      await lookups.respond(threadId, requestId, "accept");
      answered += 1;
      sent = true;
      // A send or a fetch in a routine's run: pushed, every one (the notifier; nothing is sent while push is off).
      if ((card.kind === "destination" || card.kind === "web-host") && unattended) {
        emitRuleEvent({ type: "rule-sent", botId: bot.botId, ruleId: rule.id, threadId, requestId, at: new Date().toISOString(), detail: RULE_PUSH_PHRASE[card.kind] ?? null }, log);
      }
    } catch (error) {
      log(`rules: could not answer ${requestId} in ${threadId}: ${error?.message ?? error}`);
    } finally {
      claims.release(threadId, requestId, "rule");
    }
    return sent;
  }

  /** Allow once because the Bot's level runs this action: recorded first (the feed's "Allowed" line), never twice. */
  async function answerByLevel(threadId, requestId, bot, level, action, summary) {
    if (stopping || lookups === null) return false;
    if (!claims.claim(threadId, requestId, "rule")) return false;
    let sent = false;
    try {
      recordLevelUse(paths, { botId: bot.botId, level, action, threadId, requestId, summary });
      await lookups.respond(threadId, requestId, "accept");
      answeredByLevel += 1;
      sent = true;
      log(`rules: ${bot.botId}: ${requestId} allowed by its level (${level}: ${action})`);
    } catch (error) {
      log(`rules: could not answer ${requestId} in ${threadId}: ${error?.message ?? error}`);
    } finally {
      claims.release(threadId, requestId, "rule");
    }
    return sent;
  }

  /** QA only: a dev launcher's fake agent card, read by its words (bot-kit `fakeAction`). */
  async function considerFakeLevel(chat, threadId, requestId, bot, level, helpers) {
    const fake = fakeCard(chat, requestId);
    if (!fake.ok) return;
    const permissions = await loadPermissionsKit();
    // A file change names its file: read like a Claude Bot's edit; anything else by its words.
    const edit = ruleCard(chat, requestId, { ...helpers, instances: FAKE_LEVEL_INSTANCES });
    const action = edit.ok && edit.kind === "edit" ? editAction(edit.file, ruleContext(paths, bot, { env })) : permissions.fakeAction(fake.text);
    log(`rules: ${bot.botId}: fake card ${requestId} reads as ${action} (${JSON.stringify(fake.text.slice(0, 120))})`);
    if (permissions.permissionVerdict(level, action) !== "run") return;
    if (!(await attendedRun(chat, fake.approval.runId ?? null, threadId, bot, requestId))) return;
    await answerByLevel(threadId, requestId, bot, level, action, fake.text.slice(0, 200));
  }

  /** T3's resume question on a routine's run: Keep everything (above). Anything else is left alone. */
  async function considerQuestion(threadId, requestId) {
    const key = `question ${threadId} ${requestId}`;
    if (seen.has(key) || lookups === null) return;
    seen.add(key);
    const thread = threads.get(threadId);
    if (thread === undefined || botOf(thread) === null) return;
    const { keepEverythingAnswers } = await loadScriptClient();
    let chat = null;
    let question = null;
    // The shell can name a request before the thread's projection holds it.
    for (const waitMs of [0, 250, 750, 2000]) {
      if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
      if (stopping || lookups === null) return;
      chat = await lookups.threadChat(threadId);
      question = (chat.pending?.questions ?? []).find((candidate) => candidate.requestId === requestId) ?? null;
      if (question !== null) break;
    }
    if (question === null || chat === null) return;
    const answers = keepEverythingAnswers(question.questions);
    if (answers === null) return;
    const run = question.runId === null ? null : (chat.runs ?? []).find((candidate) => candidate.id === question.runId);
    if (typeof run?.scheduledTaskId !== "string" || run.scheduledTaskId === "") return;
    if (stopping || lookups === null || !claims.claim(threadId, requestId, "rule")) return;
    try {
      await lookups.answer(threadId, requestId, answers);
      answeredQuestions += 1;
      log(`resume question: answered Keep everything on routine ${run.scheduledTaskId}'s run in ${threadId}`);
    } finally {
      claims.release(threadId, requestId, "rule");
    }
  }

  function onItem(item) {
    if (item.kind === "snapshot") {
      shellReady = true;
      projects.clear();
      threads.clear();
      for (const project of item.projects) projects.set(project.id, project);
      for (const thread of item.threads) threads.set(thread.id, thread);
    } else if (item.kind === "project") projects.set(item.project.id, item.project);
    else if (item.kind === "project-removed") projects.delete(item.projectId);
    else if (item.kind === "thread-removed") {
      threads.delete(item.threadId);
      codexTurns.forget(item.threadId);
      startLoops.forget(item.threadId);
      sessionAllows.forget(item.threadId);
    } else if (item.kind !== "thread") return;
    const list = item.kind === "snapshot" ? item.threads : item.kind === "thread" ? [item.thread] : [];
    for (const thread of list) {
      threads.set(thread.id, thread);
      const pending = thread.pendingRuntimeRequest;
      // QA's sidecar (`only`: its own Bots): rules and levels for them, nothing else of the shared server's.
      if (only !== null) {
        if (pending && pending.kind !== "user_input") void consider(thread.id, pending.id).catch((error) => log(`rules: ${error?.message ?? error}`));
        continue;
      }
      handAllows.noticed(thread);
      sessionAllows.observe(thread, { first: item.kind === "snapshot" });
      codexTurns.observe(thread);
      void startLoops.observe(thread);
      refusals.observe(thread);
      if (pending && pending.kind !== "user_input") {
        void consider(thread.id, pending.id).catch((error) => log(`rules: ${error?.message ?? error}`));
        void away.consider(thread.id, pending.id);
      }
      else if (pending) void considerQuestion(thread.id, pending.id).catch((error) => log(`resume question: ${error?.message ?? error}`));
    }
  }

  async function run() {
    const watchShell = watch ?? (await loadScriptClient()).watchShell;
    let backoff = 1000;
    let failures = 0;
    while (!stopping) {
      controller = new AbortController();
      try {
        await watchShell(
          { url: t3Url, token: await session.token() },
          {
            signal: controller.signal,
            onOpen: (open) => {
              lookups = open;
              shellReady = false;
              backoff = 1000;
              failures = 0;
            },
            onItem,
          },
        );
      } catch (error) {
        if (stopping) break;
        if (isUnauthorized(error)) session.invalidate?.();
        failures += 1;
        if (watchFailureMatters(error, failures)) log(`rules: shell watch failed: ${error?.message ?? error}`);
      } finally {
        lookups = null;
        shellReady = false;
      }
      if (stopping) break;
      await new Promise((resolve) => setTimeout(resolve, backoff).unref?.());
      backoff = Math.min(backoff * 2, 30_000);
    }
  }

  /** The card as the control API needs it (check, create): the Bot, the card, and whether it qualifies. */
  async function inspect(botId, threadId, requestId, { forOffer = false } = {}) {
    // Connected but before the first snapshot (just after a restart) a chat is not known yet: wait, never "not this Bot's".
    if (lookups === null || !shellReady) return { ok: false, status: 503, reason: "the launcher is not connected to the server yet" };
    const thread = threads.get(threadId);
    const bot = thread === undefined ? null : botOf(thread);
    if (bot === null || bot.botId !== botId) return { ok: false, status: 404, reason: "not a chat of this Bot" };
    if (bot.identity === null) return { ok: false, status: 409, reason: "this Bot has no stored state" };
    const helpers = await cardHelpers();
    const project = projects.get(thread.projectId);
    const chat = await lookups.threadChat(threadId);
    // An offer may read the dev launcher's QA instances too (devRuleOfferInstances); a rule never.
    const instances = forOffer ? [RULES_INSTANCE_ID, ...(paths.devRuleOfferInstances ?? [])] : [RULES_INSTANCE_ID];
    let read = ruleCard(chat, requestId, { ...helpers, instances });
    // A card that can't be answered any more ("Allow next time"): its session ended while it was
    // listed, or T3 closed it with nobody's answer (a Stop, a restart). The same card, read back
    // from T3 and qualified the same way (and its raw call checked the same way, by its tool_use id).
    let closed = false;
    if (!read.ok && (read.reason === "the card has no live session" || read.reason === "the card is not open")) {
      const ended = ruleCard(chat, requestId, { ...helpers, closed: true, instances });
      if (ended.ok || ended.reason !== "the card is not open") {
        read = ended;
        closed = true;
      }
    }
    // No rule is made from a card of a handoff run, or of one OpenBots can't attribute (the card offers Allow once and Deny only).
    if (read.ok) {
      const runId = read.approval.runId ?? (chat?.items ?? []).find((item) => item.kind === "approval" && item.requestId === requestId)?.runId ?? null;
      let attended = false;
      try {
        attended = (await attribution(chat, runId, threadId, readChat)).attended === true;
      } catch {
        attended = false;
      }
      if (!attended) return { ok: false, status: 409, reason: "this card was asked during a handoff: it is answered one at a time, never by a rule" };
    }
    const folders = [bot.folder, project?.workspaceRoot].filter(Boolean);
    // A closed card's record is in Claude's transcript or it isn't: one look, no waiting for it.
    const waits = closed ? [0] : RAW_CALL_WAITS_MS;
    const card = await withRawInput(paths, read, folders, { waits });
    let qualified = qualifyCard(card, await cardContext(paths, bot, card, { env, executorCatalog, computerTokenInfo }));
    // A closed card is offered only when Allow next time can save it: its raw call is checked now
    // too (the create checks it again), so an old one whose transcript is out of reach says why.
    if (closed && qualified.ok) {
      const rawProblem = await rawCallProblem(paths, card, folders, { waits });
      if (rawProblem !== null) qualified = { ok: false, reason: `the call Claude recorded is not what the card shows (${rawProblem})` };
    }
    return { ok: true, bot, card, closed, qualified };
  }

  /**
   * Where an edit card's file really is when a link on its way leads somewhere else than its path
   * reads, else null. Claude Code writes through links, and a Bot's own shell can make one, so the
   * card says so. Any chat of the Bot, whoever started it.
   */
  async function leadsTo(botId, threadId, requestId) {
    if (lookups === null || !shellReady) return null;
    const thread = threads.get(threadId);
    const bot = thread === undefined ? null : botOf(thread);
    if (bot === null || bot.botId !== botId) return null;
    const card = ruleCard(await lookups.threadChat(threadId), requestId, { ...(await cardHelpers()), instances: [RULES_INSTANCE_ID, ...(paths.devRuleOfferInstances ?? [])] });
    return card.ok && card.kind === "edit" ? linkedPlace(card.file, projects.get(thread.projectId)?.workspaceRoot ?? bot.folder) : null;
  }

  return {
    leadsTo,
    start() {
      void run();
      codexTurns.start();
    },
    stop() {
      stopping = true;
      away.stop();
      codexTurns.stop();
      refusals.stop();
      sessionAllows.stop();
      controller?.abort();
    },
    inspect,
    folderTurns,
    handAllows,
    /** The live shell (Maps of its projects and threads, and its open session's reads), or null while not connected: the T3 guard's context. */
    shell: () => (lookups === null || !shellReady ? null : { projects, threads, lookups }),
    /**
     * "Always allow" on a card: the rule (from the card the launcher read itself), then Allow once
     * for that card. `exact`: the bytes the user saw on the card; refused unless they are exactly
     * what the rule would match now (the card changed, or a link moved the canonical path). `turn`:
     * an edit's Allow once goes in the folder's turn (handAllows.mjs `allow`, whose options these are);
     * its `state` comes back, and while it is "waiting" the caller goes on asking there.
     */
    async createFromCard(botId, threadId, requestId, { exact, nextTime = false, turn = null } = {}) {
      const seen = await inspect(botId, threadId, requestId);
      if (!seen.ok) return seen;
      // "Allow next time" is for a card whose session ended, and only for it (nothing is answered then).
      if (seen.closed !== nextTime) return { ok: false, status: 409, reason: seen.closed ? "this card's session ended: Allow next time saves its rule" : "this card can still be answered: Always allow" };
      if (!seen.qualified.ok) return { ok: false, status: 409, reason: seen.qualified.reason };
      const project = projects.get(threads.get(threadId)?.projectId);
      const rawProblem = await rawCallProblem(paths, seen.card, [seen.bot.folder, project?.workspaceRoot].filter(Boolean), seen.closed ? { waits: [0] } : {});
      if (rawProblem !== null) return { ok: false, status: 409, reason: `the call Claude recorded is not what the card shows (${rawProblem})` };
      if (typeof exact !== "string" || exact !== seen.qualified.exact) return { ok: false, status: 409, reason: "the rule would not be for exactly what the card showed; look at the card again" };
      const usable = usableRules(paths, botId, { identity: seen.bot.identity });
      if (!usable.ok) return { ok: false, status: 409, reason: usable.reason };
      // A destination rule keeps its card's line to show (its match is a salted id): the exact text the user approved.
      // A browser-site rule keeps its line ("Use news.test in the browser").
      const label = seen.qualified.kind === "destination" ? seen.qualified.exact : seen.qualified.kind === "browser-site" ? seen.qualified.summary : undefined;
      const { rule, existing } = addRule(paths, botId, { identity: seen.bot.identity, kind: seen.qualified.kind, match: seen.qualified.match, origin: { threadId, requestId }, label, nextTime: seen.closed });
      if (turn !== null && !seen.closed && seen.card.kind === "edit") {
        const allowed = await handAllows.allow(botId, threadId, requestId, turn);
        return { ok: true, rule, existing, answered: allowed.state === "sent", allowed, summary: seen.qualified.summary };
      }
      let answeredOrigin = false;
      if (!seen.closed && claims.claim(threadId, requestId, "user")) {
        try {
          await lookups.respond(threadId, requestId, "accept");
          answeredOrigin = true;
        } catch (error) {
          log(`rules: the card ${requestId} the rule came from was not answered: ${error?.message ?? error}`);
        }
      }
      return { ok: true, rule, existing, answered: answeredOrigin, summary: seen.qualified.summary };
    },
    status: () => ({ connected: lookups !== null, answered, answeredByLevel, answeredQuestions, away: away.status(), codexTurns: codexTurns.status(), startLoops: startLoops.status(), problems: Object.fromEntries(problems) }),
  };
}
