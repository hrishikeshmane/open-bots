import { describe, expect, it, vi } from "vite-plus/test";

import { heldGrant } from "./editGrant.ts";
import { HELD_ASK_MS, HeldEdits, heldEditText, NO_WORD_MS, type AllowEditAsk } from "./heldEdits.ts";
import { CLAUDE_SESSION_WIDE } from "./policy.ts";
import { makeAnswerCard, redirectPlan } from "./thread.ts";
import type { AllowEditAnswer, ApprovalDecision, HeldEdit } from "./types.ts";

const RUNS: AllowEditAnswer = { state: "waiting", command: { command: "npm run build", threadId: "chat-2" } };
const SENT: AllowEditAnswer = { state: "sent", session: false };
const asked = { bot: "scout", threadId: "t1", requestId: "r1", place: null, session: false };
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A launcher that gives these answers in turn, then never answers (as one that waits); a hang-up rejects, as fetch does. */
function launcher(...answers: Array<AllowEditAnswer | Error>) {
  const asks: Array<AllowEditAsk> = [];
  const send = async (ask: AllowEditAsk): Promise<AllowEditAnswer> => {
    asks.push(ask);
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    if (answer !== undefined) return answer;
    return new Promise((_resolve, reject) => ask.signal.addEventListener("abort", () => reject(new Error("aborted"))));
  };
  return { asks, send };
}

describe("a person's Allow of an edit, held at the launcher", () => {
  const held = () => new HeldEdits(async () => {});

  it("asks at once first, says what is in the way, and goes on asking until it is sent", async () => {
    const edits = held();
    const said: Array<HeldEdit | null> = [];
    edits.subscribe(() => said.push(edits.note("k")));
    const { asks, send } = launcher(RUNS, RUNS, SENT);
    expect(await edits.allow("k", asked, send)).toEqual({ kind: "sent", session: false });
    expect(asks.map((ask) => ask.waitMs)).toEqual([0, HELD_ASK_MS, HELD_ASK_MS]);
    expect(said).toEqual([{ kind: "waiting", command: "npm run build", threadId: "chat-2" }, null]);
    expect(edits.note("k")).toBeNull();
  });

  it("taken back while it waits: it hangs up and nothing more is asked", async () => {
    const edits = held();
    const { asks, send } = launcher(RUNS);
    const outcome = edits.allow("k", asked, send);
    await tick();
    expect(edits.takeBack("k")).toBe(true);
    expect(await outcome).toEqual({ kind: "taken-back" });
    expect([asks.length, asks[1]!.signal.aborted, edits.note("k")]).toEqual([2, true, null]);
    expect(edits.takeBack("k")).toBe(false);
  });

  it("a Stop takes back every Allow of its chat, and of no other", async () => {
    const edits = held();
    const [here, there] = ["a r1", "b r1"].map((key) => edits.allow(key, asked, launcher(RUNS).send));
    await tick();
    edits.takeBackAll("a ");
    expect(await here).toEqual({ kind: "taken-back" });
    expect(edits.note("b r1")?.kind).toBe("waiting");
    edits.takeBack("b r1");
    await there;
  });

  it("a place that changed isn't allowed: the card has the new one, and the note says to check it", async () => {
    const edits = held();
    expect(edits.place("k")).toBeUndefined();
    expect(await edits.allow("k", asked, launcher({ state: "changed", place: "/else/a.md" }).send)).toEqual({ kind: "not-sent", note: { kind: "moved", place: "/else/a.md" } });
    expect([edits.place("k"), edits.note("k")?.kind]).toEqual(["/else/a.md", "moved"]);
    await edits.allow("k", asked, launcher({ state: "changed", place: null }).send);
    expect(edits.place("k")).toBeNull();
    // The next press starts clean.
    await edits.allow("k", asked, launcher(SENT).send);
    expect(edits.note("k")).toBeNull();
  });

  it("an answer that never came is asked again, and after three it says that it isn't known", async () => {
    const edits = held();
    expect(await edits.allow("k", asked, launcher({ state: "unknown" }, new Error("cut"), SENT).send)).toEqual({ kind: "sent", session: false });
    const { asks, send } = launcher({ state: "unknown" }, { state: "unknown" }, { state: "unknown" });
    expect(await edits.allow("k", asked, send)).toEqual({ kind: "not-sent", note: { kind: "unsure" } });
    expect(asks.length).toBe(3);
    // Heard in between, the count starts again.
    expect((await edits.allow("k", asked, launcher({ state: "unknown" }, { state: "unknown" }, RUNS, { state: "unknown" }, { state: "unknown" }, SENT).send)).kind).toBe("sent");
  });

  it("no word from the launcher for half a minute ends the press: it hangs up, the card says so, and nothing is asked later", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const edits = held();
      const quiet = launcher();
      const outcome = edits.allow("k", asked, quiet.send);
      await vi.advanceTimersByTimeAsync(NO_WORD_MS - 1);
      expect(quiet.asks[0]!.signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await outcome).toEqual({ kind: "not-sent", note: { kind: "unsure" } });
      expect([edits.note("k")?.kind, quiet.asks.length, quiet.asks[0]!.signal.aborted]).toEqual(["unsure", 1, true]);
      // Lost answers that take long each are held to the same time, by the clock.
      const asks: Array<number> = [];
      const slow = edits.allow("k", asked, async () => (asks.push(Date.now()), vi.setSystemTime(Date.now() + NO_WORD_MS), { state: "unknown" }));
      await vi.advanceTimersByTimeAsync(0);
      expect(await slow).toEqual({ kind: "not-sent", note: { kind: "unsure" } });
      expect(asks).toHaveLength(1);
      // A wait the launcher speaks of goes on.
      const told = launcher();
      const waits = edits.allow("k", asked, (ask) => (told.asks.length > 0 ? told.send(ask) : (told.asks.push(ask), new Promise((resolve) => setTimeout(() => resolve(RUNS), 20_000)))));
      await vi.advanceTimersByTimeAsync(20_000 + NO_WORD_MS - 1_000);
      expect(edits.note("k")?.kind).toBe("waiting");
      edits.takeBack("k");
      expect(await waits).toEqual({ kind: "taken-back" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("a card that is gone was answered elsewhere; after a lost answer it may have been this one", async () => {
    expect(await held().allow("k", asked, launcher({ state: "gone" }).send)).toEqual({ kind: "gone" });
    expect(await held().allow("k", asked, launcher({ state: "unknown" }, { state: "gone" }).send)).toEqual({ kind: "sent", session: null });
  });

  it("says each case in plain words", () => {
    expect(heldEditText({ kind: "waiting", command: null, threadId: null })).toMatch(/Waiting for a command to finish. Keep this open/);
    expect(heldEditText({ kind: "waiting", command: null, threadId: null }, false)).not.toMatch(/open/);
    expect(heldEditText({ kind: "moved", place: "/x" })).toMatch(/nothing was allowed yet/);
    expect(heldEditText({ kind: "refused", why: "No launcher." })).toBe("No launcher.");
    expect(heldEditText({ kind: "unsure" })).toMatch(/isn't known whether/);
  });
});

describe("answering a card", () => {
  const approval = (requestId: string, requestKind = "file-change") => ({ requestId, requestKind, live: true, providerSessionId: "s1", nativeId: `n-${requestId}`, runId: "run-1" });
  const chatOf = (instanceId = "claude-bots", kind = "file-change") =>
    ({
      model: { instanceId, model: "m" },
      providerSession: { id: "s1", status: "running", createdAt: "2026-10-16T12:00:00Z" },
      pending: { approvals: [approval("r1", kind)], questions: [] },
      items: [{ id: "i1", kind: "file_change", nativeId: "n-r1", status: "pending", paths: ["/bots/scout/a.md"] }, { id: "i2", kind: "approval", requestId: "r1", nativeId: "n-r1" }],
    }) as never;
  const setup = (send?: ReturnType<typeof launcher>["send"]) => {
    const heldEdits = new HeldEdits(async () => {});
    const direct: Array<string> = [];
    const card = makeAnswerCard({ heldEdits, codexAccepted: new Set(), ...(send === undefined ? {} : { allowEdit: send }) });
    const answer = (decision: ApprovalDecision, over: { readonly chat?: never | null; readonly folder?: string | null; readonly place?: string | null } = {}) =>
      card("k", { threadId: "t1" as never, requestId: "r1", decision, attended: true, ...(over.place === undefined ? {} : { place: over.place }) }, async () => ({ chat: over.chat === undefined ? chatOf() : over.chat, folder: over.folder === undefined ? "/bots/scout" : over.folder }), async (sends) => {
        direct.push(sends);
        return { ok: true, value: undefined };
      });
    return { heldEdits, direct, answer };
  };

  it("a Claude Bot's edit is allowed by the launcher, never straight at the server", async () => {
    const { asks, send } = launcher({ state: "sent", session: true });
    const { direct, answer } = setup(send);
    expect(await answer("acceptForSession", { place: "/real/a.md" })).toEqual({ ok: true, value: { outcome: "sent", session: true } });
    expect(asks[0]).toMatchObject({ bot: "scout", threadId: "t1", requestId: "r1", place: "/real/a.md", session: true });
    expect(direct).toEqual([]);
  });

  it("no launcher, no folder, a refusal or no answer: nothing is sent, and it says why", async () => {
    for (const [send, folder] of [[undefined, "/bots/scout"], [launcher(SENT).send, null], [launcher({ state: "refused", why: "Not now." }).send, "/bots/scout"], [launcher({ state: "unknown" }, { state: "unknown" }, { state: "unknown" }).send, "/bots/scout"]] as const) {
      const { direct, answer } = setup(send);
      const result = await answer("accept", { folder });
      expect(result.ok).toBe(false);
      expect(direct).toEqual([]);
    }
  });

  it("goes to the server as before when it isn't a Bot's edit: the launcher says so, another provider's, a command, a folder no Bot could have", async () => {
    const said = setup(launcher({ state: "direct" }).send);
    await said.answer("accept");
    expect(said.direct).toEqual(["accept"]);
    for (const over of [{ chat: chatOf("codex-local") }, { chat: chatOf("claude-bots", "command") }, { folder: "/home/me/My Project" }]) {
      const { asks, send } = launcher(SENT);
      const { direct, answer } = setup(send);
      expect((await answer("accept", over)).ok).toBe(true);
      expect([direct, asks.length]).toEqual([["accept"], 0]);
    }
  });

  it("for a Claude Bot the server never hears this session, whatever road the answer takes; it says it was allowed once", async () => {
    for (const [send, over] of [[launcher({ state: "direct" }).send, {}], [launcher(SENT).send, { folder: "/home/me/My Project" }]] as const) {
      const { direct, answer } = setup(send);
      expect(await answer("acceptForSession", over)).toEqual({ ok: true, value: { outcome: "sent", session: false } });
      expect(direct).toEqual(["accept"]);
    }
    const command = setup(launcher(SENT).send);
    expect(await command.answer("acceptForSession", { chat: chatOf("claude-bots", "command") })).toMatchObject({ ok: false, error: CLAUDE_SESSION_WIDE });
    expect(command.direct).toEqual([]);
    // Another provider's own session answer goes as it is.
    const other = setup(launcher(SENT).send);
    await other.answer("acceptForSession", { chat: chatOf("another") });
    expect(other.direct).toEqual(["acceptForSession"]);
  });

  it("a card the page hasn't read is asked of the launcher; with no chat read at all nothing is sent", async () => {
    const { asks, send } = launcher(SENT);
    const { direct, answer } = setup(send);
    expect((await answer("accept", { chat: null })).ok).toBe(false);
    expect([direct, asks.length]).toEqual([[], 0]);
    expect((await answer("accept", { chat: { ...(chatOf() as object), pending: { approvals: [], questions: [] } } as never })).ok).toBe(true);
    expect([direct, asks.length]).toEqual([[], 1]);
  });

  it("is checked by what the page knows once it is connected, and a second press meanwhile isn't taken", async () => {
    const { asks, send } = launcher(SENT);
    const card = makeAnswerCard({ heldEdits: new HeldEdits(async () => {}), codexAccepted: new Set(), allowEdit: send });
    let connect: () => void = () => {};
    const connected = new Promise<void>((resolve) => (connect = resolve));
    // Before it is connected the page's kept copy says another provider, and another folder.
    let seen = { chat: chatOf("codex-local"), folder: "/bots/old" as string | null };
    const direct: Array<string> = [];
    const press = () => card("k", { threadId: "t1" as never, requestId: "r1", decision: "accept", attended: true }, async () => (await connected, seen), async () => (direct.push("sent"), { ok: true, value: undefined }));
    const first = press();
    expect(await press()).toMatchObject({ ok: false, error: "This card is already being answered" });
    expect(asks).toEqual([]);
    seen = { chat: chatOf(), folder: "/bots/scout" };
    connect();
    expect((await first).ok).toBe(true);
    expect([direct, asks.map((ask) => ask.bot)]).toEqual([[], ["scout"]]);
  });

  it("a Deny goes through while an Allow waits, and takes its place; a second Allow doesn't", async () => {
    const { direct, answer } = setup(launcher(RUNS).send);
    const allowed = answer("accept");
    await tick();
    expect(await answer("accept")).toMatchObject({ ok: false, error: "This card is already being answered" });
    expect(await answer("decline")).toEqual({ ok: true, value: { outcome: "sent", session: null } });
    expect(await allowed).toEqual({ ok: true, value: { outcome: "superseded", session: null } });
    expect(direct).toEqual(["decline"]);
  });

  it("allowed again after the place changed, it says the place the card shows now", async () => {
    const { asks, send } = launcher({ state: "changed", place: "/else/a.md" }, SENT);
    const { answer } = setup(send);
    expect((await answer("accept")).ok).toBe(false);
    await answer("accept");
    expect(asks.map((ask) => ask.place)).toEqual([null, "/else/a.md"]);
  });

  it("a Deny ends what the card said of an Allow that wasn't sent", async () => {
    const { heldEdits, answer } = setup(launcher({ state: "refused", why: "Not now." }).send);
    await answer("accept");
    expect(heldEdits.note("k")?.kind).toBe("refused");
    await answer("decline");
    expect(heldEdits.note("k")).toBeNull();
  });

  it("Deny and send leaves a card that waits under the owner's Allow, or that the session's grant answers", () => {
    const chat = chatOf();
    expect(redirectPlan(chat, null, () => true).deny.length).toBe(1);
    expect(redirectPlan(chat, null, () => true, (requestId) => requestId === "r1")).toEqual({ deny: [], held: true });
    expect(redirectPlan(chat, heldGrant(chat, "2026-10-16T12:01:00Z"), () => true)).toEqual({ deny: [], held: true });
    expect(heldGrant(chat, null)).toBeNull();
  });
});
