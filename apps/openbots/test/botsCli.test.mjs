// The terminal side of a person's Bots (botsCli.mjs, research 28 §6): `answer` never allows a card
// without the owner's word (--user-approved), declines need nothing, and every read goes through
// the launcher API; changes through a fresh session the command makes itself.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { answerRefusal, createBotsCli, openCards, pickCard, receiptsText } from "../src/botsCli.mjs";

const digest = {
  bots: [
    { slug: "ana", name: "Ana", routines: [{ id: "r1", title: "Morning brief", enabled: true, nextRunAt: "2026-10-29T07:00:00.000Z", lastRunStatus: "succeeded" }], waiting: { cards: [{ chat: "Ana", chatId: "t-ana", requestId: "req-aaaa-111111", kind: "approval", label: "Wants to run a command", since: null }, { chat: "Ana", chatId: "t-ana", requestId: "req-q-222222", kind: "question", label: "Has a question", since: null }] } },
    { slug: "ops", name: "Ops", routines: [], waiting: { cards: [{ chat: "Ops", chatId: "t-ops", requestId: "req-bbbb-111111", kind: "approval", label: "Wants to edit files", since: null }] } },
  ],
};

class Died extends Error {
  constructor(message, word) {
    super(message);
    this.word = word;
  }
}

function harness(values, positionals) {
  const calls = { api: [], sent: [], said: [], ran: [], recorded: [] };
  const cli = createBotsCli({
    values,
    positionals,
    say: (line) => calls.said.push(line),
    die: (message, word) => {
      throw new Died(message, word);
    },
    write: (text) => calls.said.push(text),
    recordAnswer: (answer) => calls.recorded.push(answer),
    api: async (method, route) => {
      calls.api.push(`${method} ${route}`);
      return route.startsWith("/v1/connectors/") ? { entries: [], total: 0, chain: { status: "verified" } } : digest;
    },
    withSession: async (body) =>
      body({
        respond: async (threadId, requestId, decision) => calls.sent.push([threadId, requestId, decision]),
        runNow: async (id) => calls.ran.push(id),
      }),
  });
  return { cli, calls };
}

describe("openbots answer", () => {
  it("refuses allow without --user-approved before reading or sending anything (NEEDS_USER_APPROVAL)", async () => {
    const { cli, calls } = harness({ decision: "allow" }, ["answer", "req-aaaa-111111"]);
    await assert.rejects(cli.answer(), (error) => error.word === "NEEDS_USER_APPROVAL");
    assert.deepEqual(calls, { api: [], sent: [], said: [], ran: [], recorded: [] });
    assert.deepEqual(answerRefusal({ decision: "allow", userApproved: false })?.word, "NEEDS_USER_APPROVAL");
    assert.equal(answerRefusal({ decision: "decline", userApproved: false }), null);
    assert.equal(answerRefusal({ decision: "allow", userApproved: true }), null);
    assert.equal(answerRefusal({ decision: "always", userApproved: true })?.word, "USAGE");
  });

  it("declines with no flag, and allows once only with the owner's word", async () => {
    const declined = harness({ decision: "decline" }, ["answer", "req-aaaa-111111"]);
    await declined.cli.answer();
    assert.deepEqual(declined.calls.sent, [["t-ana", "req-aaaa-111111", "decline"]]);
    // Its follow-ups say "answered from the terminal" (control/closers.mjs).
    assert.deepEqual(declined.calls.recorded, [{ botId: "ana", threadId: "t-ana", requestId: "req-aaaa-111111", decision: "decline" }]);
    const allowed = harness({ decision: "allow", "user-approved": true }, ["answer", "aaaa-111111"]);
    await allowed.cli.answer();
    assert.deepEqual(allowed.calls.sent, [["t-ana", "req-aaaa-111111", "accept"]]);
    assert.deepEqual(allowed.calls.api, ["GET /v1/status/bots"]);
  });

  it("never sends anything but accept or decline, and never for a question", async () => {
    const question = harness({ decision: "decline" }, ["answer", "req-q-222222"]);
    await assert.rejects(question.cli.answer(), (error) => error.word === "REFUSED");
    assert.deepEqual(question.calls.sent, []);
    for (const decision of ["acceptForSession", "cancel", "allow-session"]) {
      const odd = harness({ decision, "user-approved": true }, ["answer", "req-aaaa-111111"]);
      await assert.rejects(odd.cli.answer(), (error) => error.word === "USAGE");
      assert.deepEqual(odd.calls.sent, []);
    }
  });

  it("names one card by its id or a unique end of it", () => {
    const cards = openCards(digest);
    assert.equal(pickCard(cards, "req-bbbb-111111").card.bot, "ops");
    assert.equal(pickCard(cards, "111111").word, "AMBIGUOUS_CARD");
    assert.equal(pickCard(cards, "1111").word, "NO_SUCH_CARD", "under 6 characters is no suffix");
    assert.equal(pickCard(cards, "nope-nope").word, "NO_SUCH_CARD");
    assert.equal(pickCard(openCards(digest, "ana"), "111111").card.requestId, "req-aaaa-111111");
  });
});

describe("openbots routines and receipts", () => {
  it("lists routines from the digest and runs one only by its id", async () => {
    const list = harness({}, ["routines"]);
    await list.cli.routines();
    assert.match(list.calls.said.join(""), /Ana \(ana\)\n  Morning brief \(r1\) · next 2026-10-29T07:00:00.000Z/);
    const run = harness({}, ["routines", "run", "r1"]);
    await run.cli.routines();
    assert.deepEqual(run.calls.ran, ["r1"]);
    const unknown = harness({}, ["routines", "run", "r9"]);
    await assert.rejects(unknown.cli.routines(), (error) => error.word === "NOT_FOUND");
    assert.deepEqual(unknown.calls.ran, []);
  });

  it("reads receipts through the launcher API and says whether the record is intact", async () => {
    const receipts = harness({ bot: "ana", limit: "5" }, ["receipts"]);
    await receipts.cli.receipts();
    assert.deepEqual(receipts.calls.api, ["GET /v1/connectors/ana/audit?limit=5"]);
    assert.match(receipts.calls.said.join(""), /ana: no receipts yet\nthe record's chain: verified/);
    assert.equal(receiptsText({ entries: [{ ts: "2026-10-28T09:00:00Z", app: "Gmail", appTool: "send", class: "outbound", phase: "intent" }], total: 1, chain: { status: "altered" } }, { bot: "ana" }), "ana: 1 of 1 receipts, newest first\n2026-10-28T09:00:00Z  Gmail · send  outbound  may have been sent\nthe record's chain: altered");
    await assert.rejects(harness({}, ["receipts"]).cli.receipts(), (error) => error.word === "USAGE");
  });
});
