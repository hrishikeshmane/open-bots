// The terminal side of a person's Bots (research 28 §6, the `openbots` skill pack): what an agent
// on this computer (Claude Code, Codex) may run for its owner, every read through this install's
// launcher API (the status digest, a Bot's receipts) and every change through a fresh, short server
// session the command mints for itself and revokes at once, so the agent never holds a token.
//
//   answer <card> --decision allow|decline [--user-approved] [--bot <slug>]
//       a card by its id (or the end of it). decline needs nothing; allow refuses with
//       NEEDS_USER_APPROVAL unless --user-approved says the owner said yes to THIS card: the flag is
//       the owner's word, never the agent's (the skill says so). Allow is Allow once. Questions and
//       sign-ins are answered in the app.
//   routines [--bot <slug>] [--json] | routines run <id>
//       each Bot's routines (the digest's), and Run now for one of them.
//   receipts --bot <slug> [--limit N] [--json]
//       what the Bot did through connected apps (the hash-chained audit), newest first.

/** The decisions `answer` takes, and what each sends (T3's words). */
export const ANSWER_DECISIONS = Object.freeze({ allow: "accept", decline: "decline" });

/** Why `answer` refuses before anything is read or sent, or null. */
export function answerRefusal({ decision, userApproved }) {
  if (!Object.hasOwn(ANSWER_DECISIONS, decision ?? "")) return { word: "USAGE", message: "answer takes --decision allow or --decision decline" };
  if (decision === "allow" && userApproved !== true) {
    return { word: "NEEDS_USER_APPROVAL", message: "nothing was sent: allow needs the owner's yes for this card (--user-approved); decline needs nothing" };
  }
  return null;
}

/** The digest's open cards, each with its Bot. */
export const openCards = (digest, bot = null) =>
  (digest?.bots ?? []).filter((entry) => bot === null || entry.slug === bot).flatMap((entry) => entry.waiting.cards.map((card) => ({ ...card, bot: entry.slug, botName: entry.name })));

/**
 * The one card `query` names: its whole id, else the only one whose id ends with it (6 characters
 * or more). `{ card }`, or `{ word, message }` (NO_SUCH_CARD, AMBIGUOUS_CARD).
 */
export function pickCard(cards, query) {
  const exact = cards.filter((card) => card.requestId === query);
  if (exact.length === 1) return { card: exact[0] };
  const suffix = typeof query === "string" && query.length >= 6 ? cards.filter((card) => card.requestId.endsWith(query)) : [];
  if (exact.length > 1 || suffix.length > 1) return { word: "AMBIGUOUS_CARD", message: `more than one waiting card matches ${JSON.stringify(query)}: ${[...exact, ...suffix].map((card) => `${card.requestId} (${card.botName})`).join(", ")}` };
  if (suffix.length === 1) return { card: suffix[0] };
  return { word: "NO_SUCH_CARD", message: `no waiting card is ${JSON.stringify(query)}` };
}

/** The receipts as lines: when, the app and what it did, its class and outcome; then the chain. */
export function receiptsText(audit, { bot }) {
  const lines = (audit?.entries ?? []).map((entry) => {
    const what = [entry.app, entry.appTool ?? entry.tool].filter(Boolean).join(" · ");
    const outcome = entry.phase === "intent" ? "may have been sent" : (entry.decision ?? entry.result ?? entry.errorCode ?? "");
    return [entry.ts, what, entry.class, outcome].filter(Boolean).join("  ");
  });
  const chain = audit?.chain?.status ?? "unchained";
  const head = audit?.archived ? `${bot}: earlier receipts (its apps were removed ${audit.archivedAt ?? ""})`.trim() : `${bot}: ${lines.length === 0 ? "no receipts yet" : `${lines.length} of ${audit.total} receipts, newest first`}`;
  return [head, ...lines, `the record's chain: ${chain}`].join("\n");
}

/** One routine as a line: its title and id, on or paused, when next. */
const routineLine = (routine) => `  ${routine.title} (${routine.id})${routine.enabled ? "" : " · paused"}${routine.nextRunAt ? ` · next ${routine.nextRunAt}` : ""}${routine.lastRunStatus === "failed" ? " · last run failed" : ""}`;

/**
 * The three commands. `ctx`: `{ values, positionals, say, die, api, withSession }`: `api` the proven
 * launcher call (controlCall.mjs), `withSession(body)` a fresh operate session on this install's
 * server through the adapter (revoked after).
 */
export function createBotsCli(ctx) {
  const { values, positionals, say, die, api, withSession } = ctx;
  const write = ctx.write ?? ((text) => process.stdout.write(text));
  const bot = values.bot ?? null;

  async function answer() {
    const query = positionals[1];
    if (!query) die("answer takes a card: openbots answer <card id> --decision allow|decline (`openbots status --bots --json` lists the cards)", "USAGE");
    const refusal = answerRefusal({ decision: values.decision, userApproved: values["user-approved"] === true });
    if (refusal !== null) die(refusal.message, refusal.word);
    const picked = pickCard(openCards(await api("GET", "/v1/status/bots"), bot), query);
    if (!picked.card) die(picked.message, picked.word);
    const card = picked.card;
    if (card.kind !== "approval") die(`${card.botName}'s card is a ${card.kind === "question" ? "question" : "sign-in"}: answer it in the app`, "REFUSED");
    await withSession((session) => session.respond(card.chatId, card.requestId, ANSWER_DECISIONS[values.decision]));
    // Its follow-ups say "answered from the terminal" (control/closers.mjs).
    ctx.recordAnswer?.({ botId: card.bot, threadId: card.chatId, requestId: card.requestId, decision: ANSWER_DECISIONS[values.decision] });
    const done = values.decision === "allow" ? "allowed once" : "declined";
    if (values.json) write(`${JSON.stringify({ card: card.requestId, bot: card.bot, decision: values.decision, sent: ANSWER_DECISIONS[values.decision] })}\n`);
    else say(`${done}: ${card.botName}'s card ${card.requestId} (${card.label})`);
  }

  async function routines() {
    const digest = await api("GET", "/v1/status/bots");
    const bots = digest.bots.filter((entry) => bot === null || entry.slug === bot);
    if (bot !== null && bots.length === 0) die(`no Bot is ${JSON.stringify(bot)}`, "NO_SUCH_BOT");
    if (positionals[1] === "run") {
      const id = positionals[2];
      const owner = bots.find((entry) => entry.routines.some((routine) => routine.id === id));
      if (!id || owner === undefined) die(`no routine is ${JSON.stringify(id ?? "")}: \`openbots routines\` lists them`, id ? "NOT_FOUND" : "USAGE");
      await withSession((session) => session.runNow(id));
      say(`started ${owner.routines.find((routine) => routine.id === id).title} for ${owner.name}`);
      return;
    }
    if (positionals[1] !== undefined) die(`routines takes run <id>, or nothing, not ${JSON.stringify(positionals[1])}`, "USAGE");
    if (values.json) {
      write(`${JSON.stringify(bots.map((entry) => ({ bot: entry.slug, name: entry.name, routines: entry.routines })), null, 2)}\n`);
      return;
    }
    const lines = bots.flatMap((entry) => [`${entry.name} (${entry.slug})${entry.routines.length === 0 ? ": no routines" : ""}`, ...entry.routines.map(routineLine)]);
    write(`${lines.join("\n") || "No Bots yet."}\n`);
  }

  async function receipts() {
    if (bot === null) die("receipts takes --bot <slug> (`openbots status --bots` lists them)", "USAGE");
    const limit = values.limit === undefined ? 20 : Number(values.limit);
    if (!Number.isInteger(limit) || limit <= 0) die(`--limit takes a count, not ${JSON.stringify(values.limit)}`, "USAGE");
    const audit = await api("GET", `/v1/connectors/${encodeURIComponent(bot)}/audit?limit=${limit}`);
    write(values.json ? `${JSON.stringify(audit, null, 2)}\n` : `${receiptsText(audit, { bot })}\n`);
  }

  return { answer, routines, receipts };
}
