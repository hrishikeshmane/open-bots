// The terminal side of a person's Bots (research 28 §6, the `openbots` skill pack): what an agent
// on this computer (Claude Code, Codex) may run for its owner, every read through this install's
// launcher API (the status digest, a Bot's receipts) and every change through a fresh, short server
// session the command mints for itself and revokes at once, so the agent never holds a token.
//
//   answer <card> --preview | --decision decline | --decision allow --user-approved --expect <hash> [--bot <slug>]
//       a card by its id (or the end of it). --preview prints the card's exact target and its hash and
//       sends nothing; decline needs nothing; allow refuses with NEEDS_USER_APPROVAL unless
//       --user-approved says the owner said yes to THIS card (the flag is the owner's word, never the
//       agent's: the skill says so), and with REFUSED unless the target is still the one the preview
//       showed (--expect), exact (nothing stripped, masked or cut) and a command or file edit (an
//       app's action is allowed in the app, where its card shows every field). Allow is Allow once.
//       Then the owner types `allow` on this computer's terminal (/dev/tty, `ttyConfirm`): an agent
//       passing the flag can't approve alone, and with no terminal (a script, an agent's pipe) it is
//       REFUSED (allow it in the app).
//       Questions and sign-ins are answered in the app.
//   routines [--bot <slug>] [--json] | routines run <id>
//       each Bot's routines (the digest's), and Run now for one of them.
//   receipts --bot <slug> [--limit N] [--json]
//       what the Bot did through connected apps (the hash-chained audit), newest first.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as readline from "node:readline";
import * as tty from "node:tty";

/** The decisions `answer` takes, and what each sends (T3's words). */
export const ANSWER_DECISIONS = Object.freeze({ allow: "accept", decline: "decline" });

/** Why `answer` refuses before anything is read or sent, or null. */
export function answerRefusal({ decision, userApproved, expect = undefined }) {
  if (!Object.hasOwn(ANSWER_DECISIONS, decision ?? "")) return { word: "USAGE", message: "answer takes --preview, --decision decline, or --decision allow" };
  if (decision === "allow" && userApproved !== true) {
    return { word: "NEEDS_USER_APPROVAL", message: "nothing was sent: allow needs the owner's yes for this card (--user-approved); decline needs nothing" };
  }
  if (decision === "allow" && (typeof expect !== "string" || !/^[0-9a-f]{16}$/u.test(expect))) {
    return { word: "USAGE", message: "nothing was sent: allow takes --expect <hash> from `openbots answer <card> --preview`, the target the owner said yes to" };
  }
  return null;
}

/** How long the terminal waits for the owner's typed `allow`. */
export const CONFIRM_TIMEOUT_MS = 120_000;

/**
 * The owner's typed yes: `lines` (the card and its target) and a prompt on `output`, then one line
 * from `input`. True only for exactly `allow`; false for anything else, end of input or the timeout.
 */
export function typedConfirm({ input, output, lines, timeoutMs = CONFIRM_TIMEOUT_MS }) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input, output, terminal: false });
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      rl.close();
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    output.write(`${lines.join("\n")}\nType allow to allow this card once (anything else sends nothing): `);
    rl.once("line", (line) => finish(line.trim() === "allow"));
    rl.once("close", () => finish(false));
  });
}

/**
 * `typedConfirm` on this computer's terminal (`ttyPath`, /dev/tty): what an agent's stdin or argv
 * can't fake. Null when there is no terminal to ask on (no controlling tty: a script, CI, an agent's
 * pipe).
 */
export async function ttyConfirm(lines, { ttyPath = "/dev/tty", timeoutMs = CONFIRM_TIMEOUT_MS } = {}) {
  let inFd;
  let outFd;
  try {
    inFd = fs.openSync(ttyPath, "r");
    outFd = fs.openSync(ttyPath, "w");
  } catch {
    if (inFd !== undefined) fs.closeSync(inFd);
    return null;
  }
  if (!tty.isatty(inFd)) {
    fs.closeSync(inFd);
    fs.closeSync(outFd);
    return null;
  }
  const input = new tty.ReadStream(inFd);
  const output = new tty.WriteStream(outFd);
  try {
    return await typedConfirm({ input, output, lines, timeoutMs });
  } finally {
    input.destroy();
    output.end();
  }
}

/** The hash `--preview` prints and `--expect` passes back: the card, its exact target and, for an edit through a link, the file it really goes to (`leadsTo`). */
export const targetHash = (card) => createHash("sha256").update(`${card.requestId}\0${card.target?.kind ?? ""}\0${card.target?.text ?? ""}${card.leadsTo ? `\0${card.leadsTo}` : ""}`).digest("hex").slice(0, 16);

/** Why the terminal may not allow this card (its target isn't one an owner's yes here can name), or null. */
export function allowRefusal(card) {
  const target = card.target ?? null;
  if (target === null) return `${card.botName}'s card says nothing more than "${card.label}" here: allow it in the app, where it shows what it asks`;
  if (target.kind === "action" || target.kind === "request") return `${card.botName}'s card is an app's action: open it in the app, where its card shows every field (to, subject, the whole text)`;
  if (target.exact !== true || target.cut === true) return `what ${card.botName}'s card would run isn't shown here exactly (cut, or with hidden or masked characters): open it in the app`;
  return null;
}

/** A card as `status --bots` and these commands print it: the end of its id after "…" (the whole id is internal). */
export const shortCardId = (requestId) => (requestId.length > 12 ? `…${requestId.slice(-12)}` : requestId);

/**
 * The one Bot `query` names in the digest: its slug, else its name as `status --bots` shows it (any
 * case), else its slug in any case. `{ slug }`, or `{ word, message }` (NO_SUCH_BOT; AMBIGUOUS_BOT
 * listing the slugs when two Bots share the name).
 */
export function pickBot(digest, query) {
  const bots = digest?.bots ?? [];
  const exact = bots.find((entry) => entry.slug === query);
  if (exact) return { slug: exact.slug };
  const folded = String(query).trim().toLowerCase();
  const named = bots.filter((entry) => typeof entry.name === "string" && entry.name.trim().toLowerCase() === folded);
  if (named.length > 1) return { word: "AMBIGUOUS_BOT", message: `more than one Bot is called ${JSON.stringify(query)}: pass its slug, ${named.map((entry) => `${entry.slug} (${entry.name})`).join(" or ")}` };
  if (named.length === 1) return { slug: named[0].slug };
  const slugs = bots.filter((entry) => entry.slug.toLowerCase() === folded);
  if (slugs.length === 1) return { slug: slugs[0].slug };
  return { word: "NO_SUCH_BOT", message: `no Bot is ${JSON.stringify(query)}` };
}

/** The digest's open cards, each with its Bot. */
export const openCards = (digest, bot = null) =>
  (digest?.bots ?? []).filter((entry) => bot === null || entry.slug === bot).flatMap((entry) => entry.waiting.cards.map((card) => ({ ...card, bot: entry.slug, botName: entry.name })));

/**
 * The one card `query` names: its whole id, else the only one whose id ends with it (6 characters
 * or more). `{ card }`, or `{ word, message }` (NO_SUCH_CARD, AMBIGUOUS_CARD).
 */
export function pickCard(cards, rawQuery) {
  // As `status --bots` prints it (…5f0664aba0dc), or without the "…" (or "...").
  const query = typeof rawQuery === "string" ? rawQuery.trim().replace(/^(?:…|\.\.\.)/u, "") : rawQuery;
  const exact = cards.filter((card) => card.requestId === query);
  if (exact.length === 1) return { card: exact[0] };
  const suffix = typeof query === "string" && query.length >= 6 ? cards.filter((card) => card.requestId.endsWith(query)) : [];
  if (exact.length > 1 || suffix.length > 1) return { word: "AMBIGUOUS_CARD", message: `more than one waiting card matches ${JSON.stringify(query)}: ${[...exact, ...suffix].map((card) => `${card.requestId} (${card.botName})`).join(", ")}` };
  if (suffix.length === 1) return { card: suffix[0] };
  return { word: "NO_SUCH_CARD", message: `no waiting card is ${JSON.stringify(rawQuery)}` };
}

/** The receipts as lines: when, the app and what it did, its class and outcome; then the chain. */
export function receiptsText(audit, { bot }) {
  const lines = (audit?.entries ?? []).map((entry) => {
    const what = [entry.app, entry.appTool ?? entry.tool].filter(Boolean).join(" · ");
    const outcome = entry.phase === "intent" ? "may have been sent" : (entry.decision ?? entry.result ?? entry.errorCode ?? "");
    return [entry.ts, what, entry.class, outcome].filter(Boolean).join("  ");
  });
  // The chain's word as a person reads it, the way the app's activity page says it.
  const chain = CHAIN_WORDS[audit?.chain?.status ?? "unchained"] ?? `the record could not be checked (${audit?.chain?.status})`;
  const head = audit?.archived ? `${bot}: earlier receipts (its apps were removed ${audit.archivedAt ?? ""})`.trim() : `${bot}: ${lines.length === 0 ? "no receipts yet" : `${lines.length} of ${audit.total} receipts, newest first`}`;
  return [head, ...lines, chain].join("\n");
}

/** `chain.status` (control/audit) → one line. */
const CHAIN_WORDS = Object.freeze({
  verified: "the record is intact: no receipt was changed",
  altered: "the record was changed after it was written (`--json` shows where)",
  unchained: "the record can't be checked yet: these receipts are from before it was chained",
  too_large: "the record is too large to check here",
});

/** One routine as a line: its title and id, on or paused, when next (`when`: the digest's clock in the owner's zone). */
const routineLine = (routine, when) => `  ${routine.title} (${routine.id})${routine.enabled ? "" : " · paused"}${routine.nextRunAt ? ` · next ${when(routine.nextRunAt)}` : ""}${routine.lastRunStatus === "failed" ? " · last run failed" : ""}`;

/**
 * The three commands. `ctx`: `{ values, positionals, say, die, api, apiTry, withSession, statusKit }`: `api`
 * the proven launcher call (controlCall.mjs), `apiTry` the same one throwing instead of exiting, `withSession(body)` a fresh operate session on this
 * install's server through the adapter (revoked after), `statusKit()` bot-kit `status` (kit.mjs).
 */
export function createBotsCli(ctx) {
  const { values, positionals, say, die, api, withSession } = ctx;
  const write = ctx.write ?? ((text) => process.stdout.write(text));
  const confirm = ctx.confirm ?? ttyConfirm;
  /** `--bot` as the digest knows it: the slug, from the slug or the name `status --bots` shows (null: every Bot). */
  const botIn = (digest) => {
    if (values.bot === undefined || values.bot === null) return null;
    const picked = pickBot(digest, values.bot);
    if (!picked.slug) die(picked.message, picked.word);
    return picked.slug;
  };

  /** What the card would do, as lines: its target and, for an edit through a link, the file it really goes to. */
  const cardLines = (card, kit) => [...(card.target ? kit.targetLines(card.target) : []), ...(card.leadsTo ? [`  through a link, to: ${kit.terminalSafe(card.leadsTo).text}`] : [])];

  /**
   * Allows an edit through the launcher, once no command runs in the Bot's folder
   * (control/handAllows.mjs), asking again for as long as this command runs: it sends nothing itself.
   * False: not an edit the launcher holds back (a Codex Bot's).
   */
  async function allowEdit(card, record) {
    const stays = (why, word = "REFUSED", what = "nothing was allowed") => {
      ctx.forgetAnswer?.(record);
      die(`${what}: ${why}`, word);
    };
    /** It went out and no answer came back: allowed or not. The terminal's note stays, as it may be the terminal's. */
    const unknown = (why) =>
      die(`no answer came back (${why}), so it isn't known whether the edit was allowed. Look with \`openbots status --bots\`: while the card is still there, nothing was; once it is gone, the file or ${card.botName}'s chat says`, "NOT_KNOWN");
    let said = null;
    for (;;) {
      // The first ask doesn't wait, so what is in the way is said at once.
      // Again at each ask: the note of an answer on its way counts for two minutes only.
      ctx.recordAnswer?.(record);
      let done;
      try {
        done = await ctx.apiTry("POST", `/v1/bots/${encodeURIComponent(card.bot)}/allow-edit`, { threadId: card.chatId, requestId: card.requestId, place: card.leadsTo ?? null, waitMs: said === null ? 0 : 10_000 });
      } catch (error) {
        if (error?.lost === true || (error?.word ?? "INTERNAL") === "INTERNAL") unknown(error?.message ?? String(error));
        stays(error?.word === "NOT_FOUND" ? "OpenBots was updated and still runs the version before; run `openbots restart`, then try again" : error.message, error.word);
      }
      done ??= {};
      if (done.state === "sent") return true;
      if (done.state === "direct") return false;
      if (done.state === "changed") stays(`${card.botName}'s file now goes ${done.place === null ? "where its path says" : `through a link, to ${done.place}`}, not where the preview said; preview it again`);
      if (done.state === "gone") stays("the card isn't waiting any more (answered somewhere else, or its turn ended)", "NO_SUCH_CARD", "nothing was sent from here");
      if (done.state === "failed") stays(`the server refused it (${done.reason})`);
      if (done.state === "unavailable") stays("OpenBots isn't connected to its server just now; try again in a moment", "UNAVAILABLE");
      if (done.state !== "waiting") unknown(done.reason ?? "the launcher's answer couldn't be read");
      const command = done.command?.command ?? null;
      const line = `${card.botName} is still running ${command === null ? "a command" : `\`${(await ctx.statusKit()).terminalSafe(command, { maxLines: 1, maxChars: 120 }).text}\``}: the edit goes ahead once that ends. To end it now, stop ${card.botName} in the app. Ctrl-C stops waiting; the card stays unless the edit was just let through.`;
      if (line !== said) say(line);
      said = line;
      await (ctx.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(250);
    }
  }

  async function answer() {
    const query = positionals[1];
    if (!query) die("answer takes a card: openbots answer <card id> --preview (`openbots status --bots` lists the cards)", "USAGE");
    const preview = values.preview === true;
    if (!preview) {
      const refusal = answerRefusal({ decision: values.decision, userApproved: values["user-approved"] === true, expect: values.expect });
      if (refusal !== null) die(refusal.message, refusal.word);
    }
    const digest = await api("GET", "/v1/status/bots");
    const picked = pickCard(openCards(digest, botIn(digest)), query);
    if (!picked.card) die(picked.message, picked.word);
    let card = picked.card;
    if (card.kind !== "approval") die(`${card.botName}'s card is a ${card.kind === "question" ? "question" : "sign-in"}: answer it in the app`, "REFUSED");
    const kit = await ctx.statusKit();
    if (card.target?.kind === "files" && (preview || values.decision === "allow")) {
      // Where the file really goes when a link leads its path elsewhere, as the app's card says it.
      // Not known: taken as "where its path says", and the launcher refuses the Allow if that isn't so.
      const { leadsTo } = await ctx.apiTry("POST", `/v1/bots/${encodeURIComponent(card.bot)}/rules/check`, { threadId: card.chatId, requestId: card.requestId }).catch(() => ({}));
      if (typeof leadsTo === "string") card = { ...card, leadsTo };
    }
    const hash = targetHash(card);
    if (preview) {
      // What the owner says yes to: the exact target, and the hash the send must pass back. Nothing is sent.
      const refusal = allowRefusal(card);
      if (values.json) write(`${JSON.stringify({ card: card.requestId, bot: card.bot, label: card.label, target: card.target ?? null, ...(card.leadsTo ? { leadsTo: card.leadsTo } : {}), expect: hash, allowable: refusal === null, ...(refusal === null ? {} : { why: refusal }) })}\n`);
      else {
        say(`${card.botName}'s card ${shortCardId(card.requestId)} (${card.label})`);
        for (const line of cardLines(card, kit)) say(line);
        say(refusal === null ? `expect: ${hash} (allow with --decision allow --user-approved --expect ${hash}; nothing was sent)` : `${refusal}; nothing was sent`);
      }
      return;
    }
    if (values.decision === "allow") {
      // The owner's yes is for a target they could see exactly, and it must still be that target.
      const refusal = allowRefusal(card);
      if (refusal !== null) die(refusal, "REFUSED");
      if (values.expect !== hash) die(`${card.botName}'s card is not the one the preview showed (its target changed, or the hash is another card's): preview it again`, "REFUSED");
      // The flag is an agent's word too: the owner types the yes on this computer's terminal.
      const shown = [`${card.botName}'s card ${shortCardId(card.requestId)} (${card.label})`, ...cardLines(card, kit)];
      const typed = await confirm(shown);
      if (typed === null) die("nothing was sent: allow asks the owner to type it on this computer's terminal, and there is none here (allow it in the app)", "REFUSED");
      if (typed !== true) die("nothing was sent: allow wasn't typed", "REFUSED");
    }
    say(`${values.decision === "allow" ? "allowing once" : "declining"}: ${card.botName}'s card ${shortCardId(card.requestId)} (${card.label})`);
    for (const line of cardLines(card, kit)) say(line);
    // Its follow-ups say "answered from the terminal" (control/closers.mjs): written as in flight before
    // the send (the notifier may see the card close first), marked sent after it; taken back on a failure.
    const record = { botId: card.bot, threadId: card.chatId, requestId: card.requestId, decision: ANSWER_DECISIONS[values.decision] };
    if (values.decision !== "allow" || card.target?.kind !== "files" || !(await allowEdit(card, record))) {
      ctx.recordAnswer?.(record);
      try {
        await withSession((session) => session.respond(card.chatId, card.requestId, ANSWER_DECISIONS[values.decision]));
      } catch (error) {
        ctx.forgetAnswer?.(record);
        throw error;
      }
    }
    ctx.markAnswerSent?.(record);
    const done = values.decision === "allow" ? "allowed once" : "declined";
    if (values.json) write(`${JSON.stringify({ card: card.requestId, bot: card.bot, decision: values.decision, sent: ANSWER_DECISIONS[values.decision], target: card.target ?? null })}\n`);
    else say(`${done}: ${card.botName}'s card ${shortCardId(card.requestId)} (${card.label})`);
  }

  async function routines() {
    const digest = await api("GET", "/v1/status/bots");
    const bot = botIn(digest);
    const bots = digest.bots.filter((entry) => bot === null || entry.slug === bot);
    if (positionals[1] === "run") {
      const id = positionals[2];
      const owner = bots.find((entry) => entry.routines.some((routine) => routine.id === id));
      if (!id) die("routines run takes a routine's id: `openbots routines` lists them", "USAGE");
      if (owner === undefined) die(`no routine has the id ${JSON.stringify(id)}${bot === null ? "" : ` for that Bot`}`, "NO_SUCH_ROUTINE");
      await withSession((session) => session.runNow(id));
      say(`started ${owner.routines.find((routine) => routine.id === id).title} for ${owner.name}`);
      return;
    }
    if (positionals[1] !== undefined) die(`routines takes run <id>, or nothing, not ${JSON.stringify(positionals[1])}`, "USAGE");
    if (values.json) {
      write(`${JSON.stringify(bots.map((entry) => ({ bot: entry.slug, name: entry.name, routines: entry.routines })), null, 2)}\n`);
      return;
    }
    // The same clock as `status --bots` (bot-kit status `digestWhen`), in the owner's zone.
    const { digestWhen } = await ctx.statusKit();
    const when = digestWhen(digest, digest.timeZone ? { timeZone: digest.timeZone } : {});
    const lines = bots.flatMap((entry) => [`${entry.name} (${entry.slug})${entry.routines.length === 0 ? ": no routines" : ""}`, ...entry.routines.map((routine) => routineLine(routine, when))]);
    write(`${lines.join("\n") || "No Bots yet."}\n`);
  }

  async function receipts() {
    if (values.bot === undefined || values.bot === null) die("receipts takes --bot <name> (`openbots status --bots` lists them)", "USAGE");
    const limit = values.limit === undefined ? 20 : Number(values.limit);
    if (!Number.isInteger(limit) || limit <= 0) die(`--limit takes a count, not ${JSON.stringify(values.limit)}`, "USAGE");
    // A Bot that isn't there is NO_SUCH_BOT, as for the other commands, never "no receipts yet".
    const bot = botIn(await api("GET", "/v1/status/bots"));
    const audit = await api("GET", `/v1/connectors/${encodeURIComponent(bot)}/audit?limit=${limit}`);
    write(values.json ? `${JSON.stringify(audit, null, 2)}\n` : `${receiptsText(audit, { bot })}\n`);
  }

  return { answer, routines, receipts };
}
