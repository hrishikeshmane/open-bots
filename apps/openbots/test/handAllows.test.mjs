// handAllows.mjs: an edit a person allows by hand is sent in the folder's turn, and "Allow edits
// this session" is kept by the launcher and never covers more than Claude's own grant would.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

import { createFolderTurns } from "../src/control/folderTurns.mjs";
import { createHandAllows, saidNo } from "../src/control/handAllows.mjs";
import { createClaims } from "../src/control/ruleClaims.mjs";
import { ruleCard } from "../src/control/rulesAnswerer.mjs";

const { linkApprovalTool } = await import("../../../packages/t3-adapter/src/policy.ts");
const kit = () => import("../../../packages/t3-adapter/src/editGrant.ts");

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-hand-")));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const folder = path.join(root, "scout");
const outside = path.join(root, "outside");
fs.mkdirSync(path.join(folder, "notes"), { recursive: true });
fs.mkdirSync(outside);
const inNotes = (name) => path.join(folder, "notes", name);

/** The server's own no, as the script client brings it. */
const no = Object.assign(new Error("no"), { cause: { _tag: "OrchestrationV2DispatchCommandError" } });

describe("an edit a person allows", () => {
  let chats;
  let sent;
  let claims;
  let hand;
  let turns;
  let here;
  let refuse;
  let slowRead;
  let attended;
  let marks;
  /** A chat with one open edit card `requestId` for `file`. */
  const chat = (requestId, file, over = {}) => ({
    model: { instanceId: "claude-bots", model: "sonnet" },
    providerSession: { id: "s1", instanceId: "claude-bots", status: "running", createdAt: "2026-10-16T12:00:00Z" },
    runs: [{ id: "run-1", status: "running" }],
    pending: { approvals: [{ requestId, requestKind: "file-change", live: true, providerSessionId: "s1", nativeId: `n-${requestId}`, runId: "run-1" }] },
    items: [{ kind: "file_change", nativeId: `n-${requestId}`, status: "pending", paths: [file] }, { kind: "approval", requestId, nativeId: `n-${requestId}` }],
    ...over,
  });
  const command = (text = "npm run dev") => ({ kind: "command", nativeId: "c1", status: "running", command: text });
  const running = (text) => ({ pending: { approvals: [] }, items: [command(text)] });
  const make = () =>
    createHandAllows({
      turns,
      claims,
      kit,
      changed: (botId) => marks.push(botId),
      sleep: async () => {},
      find: (botId, threadId) => {
        if (here !== true) return here;
        return {
          folder,
          root: folder,
          botFolders: [folder],
          seat: threadId === "seat",
          chat: async () => (await slowRead?.(), chats[threadId]),
          card: async (view, requestId) => {
            const card = ruleCard(view, requestId, { linkApprovalTool });
            return view.model.instanceId !== "claude-bots" || (card.ok && card.kind !== "edit") ? { ok: false, direct: true } : card;
          },
          attended: async () => attended,
          respond: async (requestId) => {
            if (refuse) throw await refuse();
            sent.push(requestId);
            chats[threadId] = { ...chats[threadId], pending: { approvals: chats[threadId].pending.approvals.filter((approval) => approval.requestId !== requestId) }, items: chats[threadId].items.map((item) => (item.nativeId === `n-${requestId}` && item.kind === "file_change" ? { ...item, status: "completed" } : item)) };
          },
        };
      },
    });
  const allow = (options = {}) => hand.allow("scout", "a", "r1", options);
  const later = (requestId, file = inNotes("b.md"), over = {}) => {
    chats.a = chat(requestId, file, over);
    return hand.consider("scout", "a", requestId);
  };

  beforeEach(() => {
    chats = { a: chat("r1", inNotes("a.md")), b: { pending: { approvals: [] }, items: [] } };
    sent = [];
    marks = [];
    here = true;
    refuse = null;
    slowRead = null;
    attended = true;
    claims = createClaims();
    turns = createFolderTurns({ threadsIn: () => [{ id: "a", activeRunId: "run-1" }, { id: "b", activeRunId: "run-b" }], readChat: async (id) => chats[id], sleep: () => new Promise((resolve) => setImmediate(resolve)) });
    hand = make();
  });

  it("is sent at once when nothing runs, and only once", async () => {
    assert.deepEqual(await allow(), { state: "sent", session: false });
    assert.equal((await allow()).state, "sent");
    assert.deepEqual(sent, ["r1"]);
  });

  it("waits while a command runs in any chat of the Bot, says which and whose, and is sent once it ends", async () => {
    chats.b = running();
    assert.deepEqual(await allow(), { state: "waiting", command: { command: "npm run dev", threadId: "b" } });
    assert.deepEqual(sent, []);
    const asked = allow({ waitMs: 10_000 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(sent, []);
    chats.b = { pending: { approvals: [] }, items: [] };
    assert.equal((await asked).state, "sent");
    assert.deepEqual(sent, ["r1"]);
  });

  it("isn't sent when the file goes somewhere else than the card said, and says where", async () => {
    fs.renameSync(path.join(folder, "notes"), path.join(folder, "kept"));
    fs.symlinkSync(outside, path.join(folder, "notes"));
    try {
      assert.deepEqual(await allow(), { state: "changed", place: path.join(outside, "a.md") });
      assert.deepEqual(sent, []);
      // Allowed as the card shows it now.
      assert.equal((await allow({ place: path.join(outside, "a.md") })).state, "sent");
    } finally {
      fs.unlinkSync(path.join(folder, "notes"));
      fs.renameSync(path.join(folder, "kept"), path.join(folder, "notes"));
    }
    chats.a = chat("r2", inNotes("a.md"));
    assert.deepEqual(await hand.allow("scout", "a", "r2", { place: path.join(outside, "a.md") }), { state: "changed", place: null }, "the link is gone: that is said too");
  });

  it("isn't sent once it was denied, or nobody asks for it any more, while it waited", async () => {
    chats.b = running();
    let gone = false;
    const left = allow({ waitMs: 10_000, left: () => gone });
    await new Promise((resolve) => setTimeout(resolve, 5));
    gone = true;
    assert.equal((await left).state, "waiting");
    // The command ends in the same moment the page is closed.
    chats.b = { pending: { approvals: [] }, items: [] };
    assert.equal((await allow({ left: () => true })).state, "waiting");
    assert.equal((await allow({ alive: () => false })).state, "waiting", "signed out");
    chats.b = running();
    const denied = allow({ waitMs: 10_000 });
    await new Promise((resolve) => setTimeout(resolve, 5));
    chats.a = { ...chats.a, pending: { approvals: [] } };
    chats.b = { pending: { approvals: [] }, items: [] };
    assert.equal((await denied).state, "gone");
    assert.deepEqual(sent, []);
  });

  it("leaves another kind of card to the caller, and sends nothing when it can't be known or is refused", async () => {
    chats.a = chat("r1", inNotes("a.md"), { model: { instanceId: "codex-bots", model: "x" } });
    assert.deepEqual(await allow(), { state: "direct" });
    chats.a = chat("r1", inNotes("a.md"));
    here = { state: "unavailable" };
    assert.deepEqual(await allow(), { state: "unavailable" });
    here = true;
    refuse = () => no;
    assert.deepEqual(await allow(), { state: "failed", reason: "no" });
    refuse = null;
    assert.equal((await allow()).state, "sent", "it can be allowed again");
    assert.deepEqual(sent, ["r1"]);
  });

  it("two asks at once share one send: refused, both hear so; taken, both hear that, and it went once", async () => {
    let answer;
    let asked = 0;
    refuse = () => {
      asked += 1;
      return new Promise((resolve) => (answer = resolve));
    };
    const first = allow();
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = allow();
    await new Promise((resolve) => setTimeout(resolve, 5));
    answer(no);
    assert.deepEqual(await Promise.all([first, second]), [{ state: "failed", reason: "no" }, { state: "failed", reason: "no" }]);
    assert.equal(asked, 1);
    // Both past the first look before either has sent.
    asked = 0;
    refuse = async () => ((asked += 1), no);
    assert.deepEqual((await Promise.all([allow(), allow()])).map((said) => said.state), ["failed", "failed"]);
    assert.equal(asked, 1);
    refuse = null;
    const lasting = allow({ session: true });
    while (sent.length === 0) await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(await Promise.all([lasting, allow()]), [{ state: "sent", session: true }, { state: "sent", session: true }]);
    assert.deepEqual(sent, ["r1"]);
  });

  it("an ask that reads the card just after another's Allow took it hears that it was sent, not that it is gone", async () => {
    let read;
    slowRead = () => new Promise((resolve) => (read = resolve));
    const second = allow();
    slowRead = null;
    assert.equal((await allow()).state, "sent");
    read();
    assert.equal((await second).state, "sent");
    assert.deepEqual(sent, ["r1"]);
  });

  it("says it isn't known when the server's answer never came, gives no grant, and keeps the folder's turn", async () => {
    refuse = () => new Error("All fibers interrupted without error");
    assert.deepEqual(await allow({ session: true }), { state: "unknown", reason: "All fibers interrupted without error" });
    assert.equal((await hand.session("scout", "a")).granted, null);
    let ran = false;
    const command = turns.command({ folder, threadId: "b", requestId: "c" }, async () => (ran = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(ran, false, "the edit may be written now");
    chats.a = { ...chats.a, items: chats.a.items.map((item) => ({ ...item, status: "completed" })) };
    await command;
    assert.equal(ran, true);
  });

  it("knows the server's no, and the gate's, from an answer that never came", () => {
    for (const error of [no, Object.assign(new Error("x"), { word: "REFUSED" }), Object.assign(new Error("x"), { cause: { _tag: "EnvironmentAuthorizationError" } })]) assert.equal(saidNo(error), true);
    for (const error of [new Error("All fibers interrupted without error"), Object.assign(new Error("x"), { cause: { _tag: "RpcClientError" } }), undefined]) assert.equal(saidNo(error), false);
  });

  it("is the person's from the moment it is allowed: no rule takes the card while it waits", async () => {
    chats.b = running();
    await allow();
    assert.equal(claims.claim("a", "r1", "rule"), false);
  });

  describe("for the session", () => {
    const grant = async (options = {}) => assert.deepEqual(await allow({ session: true, ...options }), { state: "sent", session: true });

    it("answers the later edits of that chat, each in its turn", async () => {
      await grant();
      assert.equal(await later("r2"), true);
      assert.deepEqual(sent, ["r1", "r2"]);
      assert.deepEqual((await hand.session("scout", "a")).allowed, { r1: [inNotes("a.md")], r2: [inNotes("b.md")] });
      chats.b = running("sleep 9");
      const third = later("r3");
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.deepEqual(sent, ["r1", "r2"]);
      assert.deepEqual((await hand.session("scout", "a")).waiting, { r3: { command: "sleep 9", threadId: "b" } });
      chats.b = { pending: { approvals: [] }, items: [] };
      assert.equal(await third, true);
      assert.deepEqual(sent, ["r1", "r2", "r3"]);
      assert.deepEqual((await hand.session("scout", "a")).waiting, {});
    });

    it("answers the edits that were asked in the same go", async () => {
      const [one, two] = [chat("r1", inNotes("a.md")), chat("r2", inNotes("b.md"))];
      chats.a = { ...one, pending: { approvals: [...one.pending.approvals, ...two.pending.approvals] }, items: [...one.items, ...two.items] };
      await grant();
      for (let i = 0; i < 50 && sent.length < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
      assert.deepEqual(sent, ["r1", "r2"]);
    });

    it("isn't given by an Allow once", async () => {
      await allow();
      assert.equal(await later("r2"), false);
    });

    it("answers no other chat of the Bot", async () => {
      await grant();
      chats.b = chat("r2", inNotes("b.md"));
      assert.equal(await hand.consider("scout", "b", "r2"), false);
      assert.deepEqual(sent, ["r1"]);
    });

    it("answers no other tool", async () => {
      await grant();
      const asks = chat("r2", inNotes("b.md"));
      asks.pending.approvals[0].requestKind = "command";
      asks.items[0] = { kind: "command", nativeId: "n-r2", status: "pending", command: "rm a" };
      assert.equal(await later("r2", "", asks), false);
      assert.deepEqual(sent, ["r1"]);
    });

    it("answers nothing outside the Bot's folder, through a link neither, and none of its protected files", async () => {
      await grant();
      fs.symlinkSync(outside, path.join(folder, "shared"));
      for (const [i, file] of [path.join(outside, "x.md"), path.join(folder, "shared", "x.md"), path.join(folder, "CLAUDE.md")].entries()) assert.equal(await later(`o${i}`, file), false, file);
      assert.deepEqual(sent, ["r1"]);
    });

    it("isn't given for a file outside the folder: that one is allowed once", async () => {
      chats.a = chat("r1", path.join(outside, "x.md"));
      assert.deepEqual(await allow({ session: true }), { state: "sent", session: false });
      assert.equal(await later("r2"), false);
    });

    it("is never given in a group chat, or for a card another Bot's request asked", async () => {
      chats.seat = chats.a;
      assert.deepEqual(await hand.allow("scout", "seat", "r1", { session: true }), { state: "sent", session: false });
      chats.a = chat("r2", inNotes("a.md"));
      attended = false;
      assert.deepEqual(await hand.allow("scout", "a", "r2", { session: true }), { state: "sent", session: false });
    });

    it("answers no card another Bot's request asked", async () => {
      await grant();
      attended = false;
      assert.equal(await later("r2"), false);
    });

    for (const [when, over] of [
      ["the chat's session ended", { providerSession: null }],
      ["its session started again", { providerSession: { id: "s1", instanceId: "claude-bots", status: "running", createdAt: "2026-10-16T13:00:00Z" } }],
      ["the Bot's model changed", { model: { instanceId: "claude-bots", model: "opus" } }],
      ["the Bot was stopped", { runs: [{ id: "run-1", status: "interrupted" }, { id: "run-2", status: "running" }] }],
    ]) {
      it(`ends when ${when}`, async () => {
        await grant();
        assert.equal(await later("r2", inNotes("b.md"), over), false);
        assert.equal(await later("r3"), false, "and stays ended");
        assert.deepEqual(sent, ["r1"]);
      });
    }

    it("ends when the browser or phone that gave it is signed out", async () => {
      let signedIn = true;
      await grant({ alive: () => signedIn });
      assert.equal(await later("r2"), true);
      signedIn = false;
      assert.equal(await later("r3"), false);
      assert.deepEqual(sent, ["r1", "r2"]);
    });

    it("ends with the launcher", async () => {
      await grant();
      hand = make();
      assert.equal(await later("r2"), false);
    });

    it("can be taken back, while an edit waits for a command too", async () => {
      await grant();
      chats.b = running();
      const second = later("r2");
      await new Promise((resolve) => setTimeout(resolve, 5));
      assert.equal(hand.revoke("ana", "a"), false, "not by another Bot's name");
      assert.equal(hand.revoke("scout", "a"), true);
      assert.equal(await second, false, "at once, whatever the command does");
      assert.deepEqual(sent, ["r1"]);
      assert.equal((await hand.session("scout", "a")).granted, null);
    });

    it("says each time what a page shows of it changed: given, an edit that waits, one allowed, a run that ends, taken back", async () => {
      /** The marks one step makes: at least one, all for the Bot. */
      const marked = (step) => {
        assert.ok(marks.length > 0 && marks.every((bot) => bot === "scout"), `${step}: ${marks}`);
        marks = [];
      };
      await grant();
      marked("given");
      chats.b = running();
      const second = later("r2");
      await new Promise((resolve) => setTimeout(resolve, 20));
      marked("waits");
      chats.b = { pending: { approvals: [] }, items: [] };
      await second;
      marked("allowed");
      const row = { id: "a", status: "running", activeRunId: "run-1", model: { model: "sonnet" } };
      hand.noticed(row);
      marked("first seen");
      hand.noticed({ ...row, lastMessage: "more words" });
      hand.noticed({ ...row, id: "b", status: "idle" });
      assert.deepEqual(marks, [], "nothing it depends on");
      hand.noticed({ ...row, status: "idle", activeRunId: null });
      marked("a run ended");
      chats.b = running();
      const third = later("r3");
      await new Promise((resolve) => setTimeout(resolve, 20));
      marked("waits");
      chats.a = { ...chats.a, pending: { approvals: [] } };
      chats.b = { pending: { approvals: [] }, items: [] };
      assert.equal(await third, false);
      marked("denied, so it waits no more");
      hand.revoke("scout", "a");
      marked("taken back");
    });

    it("leaves a card the person holds, or one denied while it waited", async () => {
      await grant();
      claims.claim("a", "r2", "user");
      assert.equal(await later("r2"), false);
      chats.b = running();
      const third = later("r3");
      await new Promise((resolve) => setTimeout(resolve, 5));
      chats.a = { ...chats.a, pending: { approvals: [] } };
      chats.b = { pending: { approvals: [] }, items: [] };
      assert.equal(await third, false);
      assert.deepEqual(sent, ["r1"]);
    });
  });
});
