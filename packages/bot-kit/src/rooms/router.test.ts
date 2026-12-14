import { describe, expect, it } from "vite-plus/test";

import { decodeRoomState } from "../domain/room.ts";
import { scanMentions } from "./mentions.ts";
import { addTurn, budgetLabel, budgetToday, DEFAULT_ROOM_BUDGET, MAX_ROOM_BOTS, MAX_ROOM_BUDGET, MIN_TURN_ESTIMATE, wakeEstimate, newRouter, onAdvance, onNewDay, onOwnerMessage, onResume, onStop, onTurnFinished, type RouterContext, type RouterState, type RouterStep } from "./router.ts";

const id = (n: number) => `rm_${String(n).padStart(26, "0")}`;
const members = [
  { slug: "researcher", mentionName: "Researcher", role: "lead" as const },
  { slug: "writer", mentionName: "Writer", role: "member" as const },
  { slug: "editor", mentionName: "Editor", role: "member" as const },
];
const ctx: RouterContext = { members, today: "2026-10-18", budget: 200_000, maxHandoffs: 2, names: new Map([["writer", "Writer Bot"]]) };
const handoff = (to: string, task = "Draft it.") => `Here.\n\n\`\`\`openbots-handoff\n${JSON.stringify({ to, task })}\n\`\`\``;

function reply(state: RouterState, text: string, n: number, extra: Partial<{ tokens: number | null; runId: string }> = {}, c = ctx): RouterStep {
  const turn = state.chain!.current!;
  return onTurnFinished(state, { turnId: turn.id, outcome: { kind: "replied", text, replyId: id(n) }, runId: extra.runId ?? `run-${n}`, tokens: extra.tokens === undefined ? 1000 : extra.tokens }, c);
}

describe("RoomRouter", () => {
  it("wakes the lead when nobody is mentioned", () => {
    const step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "hi", mentions: [] }, ctx);
    expect(step.wake?.slug).toBe("researcher");
    expect(step.wake?.cause).toBe("lead");
    expect(step.log[0]).toMatchObject({ id: id(1), kind: "owner", author: { kind: "owner" } });
  });

  it("wakes mentioned members in mention order, one at a time", () => {
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "@Editor @Writer go", mentions: ["editor", "writer"] }, ctx);
    expect(step.wake?.slug).toBe("editor");
    expect(step.router.chain?.pending.map((t) => t.slug)).toEqual(["writer"]);
    step = reply(step.router, "Edited.", 2);
    expect(step.wake?.slug).toBe("writer");
    expect(step.router.chain?.replies).toEqual([id(2)]);
    step = reply(step.router, "Written.", 3);
    expect(step.wake).toBeNull();
    expect(step.router.chain).toBeNull();
  });

  it("logs NO_REPLY as a pass, never as a reply", () => {
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: [] }, ctx);
    step = reply(step.router, "NO_REPLY", 2);
    expect(step.log).toEqual([expect.objectContaining({ kind: "event", event: { code: "passed", slug: "researcher" } })]);
    expect(step.router.chain).toBeNull();
  });

  it("posts a reply that ends in NO_REPLY: only a bare token is a pass (review R1)", () => {
    for (const text of ["I'll look into it.\n\nNO_REPLY", "You have 2 new emails from Alice.\n\nNO_REPLY"]) {
      let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: [] }, ctx);
      step = reply(step.router, text, 2);
      expect(step.log[0], text).toMatchObject({ kind: "reply", text });
    }
  });

  it("a round-1 handoff wakes a member in round 2; round 2 can't hand off", () => {
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: [] }, ctx);
    step = reply(step.router, handoff("@Writer"), 2);
    expect(step.log.map((l) => l.kind)).toEqual(["reply", "handoff"]);
    expect(step.wake).toMatchObject({ slug: "writer", round: 2, cause: "handoff", parentId: id(2), handoff: { from: "researcher", task: "Draft it." } });
    step = reply(step.router, handoff("Editor"), 3);
    expect(step.log[1]).toMatchObject({ kind: "event", event: { code: "rounds" } });
    expect(step.log[1]!.text).toMatch(/Each message gets two rounds, so write again/);
    expect(step.wake).toBeNull();
  });

  it("resolves a handoff by mention name, slug or display name, and refuses outsiders and self", () => {
    for (const to of ["Writer", "writer", "Writer Bot", "@writer"]) {
      const start = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: [] }, ctx);
      expect(reply(start.router, handoff(to), 2).wake?.slug, to).toBe("writer");
    }
    for (const [to, reason] of [["inbox-concierge", /isn't in this group chat/], ["Researcher", /itself/]] as const) {
      const start = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: [] }, ctx);
      const step = reply(start.router, handoff(to), 2);
      expect(step.wake, to).toBeNull();
      expect(step.log[1]!.text).toMatch(reason);
    }
  });

  it("refuses files in a room handoff and a nested block", () => {
    const start = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: [] }, ctx);
    const files = reply(start.router, `\`\`\`openbots-handoff\n${JSON.stringify({ to: "Writer", task: "t", files: ["out/a.md"] })}\n\`\`\``, 2);
    expect(files.log[1]!.text).toMatch(/files can't be handed over/);
    const nested = reply(start.router, `\`\`\`\`md\n\`\`\`openbots-handoff\n${JSON.stringify({ to: "Writer", task: "t" })}\n\`\`\`\n\`\`\`\``, 2);
    expect(nested.wake).toBeNull();
    expect(nested.log[1]!.text).toBe("Researcher's reply quoted a handoff, so nobody else was asked.");
  });

  it("ignores a Bot's mention of itself, in its reply and as a handoff (QA v0.5: \"@Beta SECOND\")", () => {
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "@Writer your name?", mentions: ["writer"] }, ctx);
    expect(step.wake?.slug).toBe("writer");
    const own = reply(step.router, "@Writer SECOND", 2);
    expect(own.wake).toBeNull();
    expect(own.router.chain).toBeNull();
    expect(own.log.map((entry) => entry.kind)).toEqual(["reply"]);
    step = onOwnerMessage(own.router, { id: id(3), text: "@Writer again", mentions: ["writer"] }, ctx);
    const self = reply(step.router, handoff("@Writer"), 4);
    expect(self.wake).toBeNull();
    expect(self.log[1]!.text).toBe("Writer Bot wanted to hand this on, but it named itself, so nobody else was asked.");
  });

  it("never routes a Bot's @Name", () => {
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: [] }, ctx);
    step = reply(step.router, "@Writer @Editor please send this now.", 2);
    expect(step.wake).toBeNull();
    expect(step.router.chain).toBeNull();
  });

  it("allows at most two handoff turns and one per member", () => {
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: ["researcher", "writer", "editor"] }, ctx);
    step = reply(step.router, handoff("Writer"), 2);
    step = reply(step.router, handoff("Researcher"), 3);
    expect(step.router.chain?.handoffs).toBe(2);
    step = reply(step.router, handoff("Writer"), 4);
    expect(step.log[1]!.text).toMatch(/already asked two Bots/);
    const one = { ...ctx, maxHandoffs: 3 };
    let again = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: ["researcher", "editor"] }, one);
    again = reply(again.router, handoff("Writer"), 2, {}, one);
    again = reply(again.router, handoff("Writer"), 3, {}, one);
    expect(again.log[1]!.text).toMatch(/already asked/);
  });

  it("queues an owner message behind the exchange in progress", () => {
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: [] }, ctx);
    step = onOwnerMessage(step.router, { id: id(5), text: "@Writer y", mentions: ["writer"] }, ctx);
    expect(step.wake).toBeNull();
    expect(step.router.queue).toEqual([{ id: id(5), mentions: ["writer"] }]);
    step = reply(step.router, "done", 2);
    expect(step.wake).toMatchObject({ slug: "writer", id: `${id(5)}-1` });
  });

  it("logs a timeout and a failure, then goes on", () => {
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: ["writer", "editor"] }, ctx);
    step = onTurnFinished(step.router, { turnId: step.wake!.id, outcome: { kind: "timeout" }, runId: "r1", tokens: 10 }, ctx);
    expect(step.log[0]).toMatchObject({ event: { code: "timeout" } });
    expect(step.wake?.slug).toBe("editor");
    step = onTurnFinished(step.router, { turnId: step.wake!.id, outcome: { kind: "failed", reason: "couldn't start" } }, ctx);
    expect(step.log[0]).toMatchObject({ event: { code: "failed" } });
  });

  it("ignores a finish for a turn that isn't running", () => {
    const step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: [] }, ctx);
    const other = onTurnFinished(step.router, { turnId: `${id(9)}-1`, outcome: { kind: "timeout" } }, ctx);
    expect(other.router).toBe(step.router);
  });

  it("Stop room pauses first, interrupts the running turn, drops the rest; a late reply is logged, not routed", () => {
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: ["writer", "editor"] }, ctx);
    step = onOwnerMessage(step.router, { id: id(3), text: "y", mentions: [] }, ctx);
    const stop = onStop(step.router, ctx);
    expect(stop.router.state).toBe("paused");
    expect(stop.router.pausedReason).toBe("stopped");
    expect(stop.interrupt?.slug).toBe("writer");
    expect(stop.router.queue).toEqual([]);
    expect(stop.log.map((l) => l.event?.code)).toEqual(["stopped"]);
    expect(stop.log[0]?.text).toMatch(/^Stopped\. Writer Bot and \S+ won't answer\. Your next message wasn't sent\. Write again to go on\.$/);
    // The message it dropped, named on its line so the feed draws it as not sent (qa-2 c-06).
    expect(stop.log[0]?.event?.dropped).toEqual([id(3)]);
    const late = reply(stop.router, handoff("Editor"), 4);
    expect(late.wake).toBeNull();
    expect(late.log.map((l) => l.event?.code ?? l.kind)).toEqual(["reply", "late"]);
    expect(late.router.chain).toBeNull();
    expect(late.router.budget?.spent).toBe(1000);
    const resumed = onOwnerMessage(late.router, { id: id(6), text: "again", mentions: [] }, ctx);
    expect(resumed.router.state).toBe("active");
    expect(resumed.wake?.slug).toBe("researcher");
  });

  it("a message written after a stop waits for the stopped turn to end, then goes (QA: it never started)", () => {
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "go", mentions: [] }, ctx);
    step = onStop(step.router, ctx);
    step = onOwnerMessage(step.router, { id: id(3), text: "again", mentions: ["writer"] }, ctx);
    expect(step.wake).toBeNull();
    expect(step.router.queue.map((queued) => queued.id)).toEqual([id(3)]);
    step = onTurnFinished(step.router, { turnId: step.router.chain!.current!.id, outcome: { kind: "failed", reason: "x" } }, ctx);
    expect(step.wake?.slug).toBe("writer");
    // And a tick wakes what is due when nothing else would.
    const stuck = { ...newRouter(ctx.today), queue: [{ id: id(5) as never, mentions: [] }] };
    expect(onAdvance(stuck, ctx).wake?.slug).toBe("researcher");
    expect(onAdvance(step.router, ctx).wake).toBeNull();
  });

  it("checks the budget before every wake and pauses at it", () => {
    const small = { ...ctx, budget: 2500 };
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: ["researcher", "writer", "editor"] }, small);
    step = reply(step.router, "a", 2, { tokens: 1500 }, small);
    expect(step.wake?.slug).toBe("writer");
    step = reply(step.router, "b", 3, { tokens: 1500 }, small);
    expect(step.wake).toBeNull();
    expect(step.router).toMatchObject({ state: "paused", pausedReason: "budget" });
    expect(step.log.at(-1)).toMatchObject({ event: { code: "budget" } });
    const refused = onOwnerMessage(step.router, { id: id(4), text: "more", mentions: [] }, small);
    expect(refused.refused).toMatch(/Raise its budget/);
    expect(refused.log).toEqual([]);
    expect(onResume(step.router, small).refused).toMatch(/Raise its budget/);
    const raised = onResume(step.router, { ...small, budget: 10_000 });
    expect(raised.router.state).toBe("active");
    expect(raised.wake?.slug).toBe("editor");
    const tomorrow = onOwnerMessage(step.router, { id: id(4), text: "more", mentions: [] }, { ...small, today: "2026-10-19" });
    expect(tomorrow.refused).toBeUndefined();
  });

  it("a message over the budget (lowered below today's spend) pauses the room with its card and waits; Raise and resume sends it (QA MVP)", () => {
    const roomy = { ...ctx, budget: 10_000 };
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: ["researcher"] }, roomy);
    step = reply(step.router, "a", 2, { tokens: 6000 }, roomy);
    expect(step.router.state).toBe("active");
    const lowered = { ...ctx, budget: 5000 };
    const sent = onOwnerMessage(step.router, { id: id(3), text: "more", mentions: ["writer"] }, lowered);
    expect(sent.refused).toBeUndefined();
    expect(sent.wake).toBeNull();
    expect(sent.log.map((line) => line.event?.code ?? line.kind)).toEqual(["owner", "budget"]);
    expect(sent.log[1]).toMatchObject({ causation: { rootId: id(3) }, text: "This group chat used its 5k tokens for today." });
    expect(sent.router).toMatchObject({ state: "paused", pausedReason: "budget", queue: [{ id: id(3), mentions: ["writer"] }] });
    expect(onResume(sent.router, lowered).refused).toMatch(/Raise its budget/);
    const raised = onResume(sent.router, { ...ctx, budget: 20_000 });
    expect(raised.router.state).toBe("active");
    expect(raised.wake?.slug).toBe("writer");
    // With a turn still running, the message only waits: that turn's end pauses the room (nothing new wakes).
    const running = onOwnerMessage(newRouter(ctx.today), { id: id(5), text: "x", mentions: ["researcher"] }, roomy);
    const over = onOwnerMessage(running.router, { id: id(6), text: "more", mentions: [] }, { ...ctx, budget: 0 });
    expect(over.refused).toBeUndefined();
    expect(over.router.state).toBe("active");
    expect(over.router.queue.map((queued) => queued.id)).toEqual([id(6)]);
    expect(over.log.map((line) => line.kind)).toEqual(["owner"]);
    // A stopped room whose stopped turn is still finishing: the message waits, and that turn's end
    // pauses the room for its budget, card and all; nothing runs over budget (review r-mvp-polish).
    const stopped = onStop(running.router, roomy);
    expect(stopped.router).toMatchObject({ state: "paused", pausedReason: "stopped" });
    const asked = onOwnerMessage(stopped.router, { id: id(7), text: "more", mentions: [] }, { ...ctx, budget: 0 });
    expect(asked.refused).toBeUndefined();
    expect(asked.wake).toBeNull();
    const turnId = stopped.router.chain!.current!.id;
    const ended = onTurnFinished(asked.router, { turnId, outcome: { kind: "timeout" } }, { ...ctx, budget: 0 });
    expect(ended.wake).toBeNull();
    expect(ended.router).toMatchObject({ state: "paused", pausedReason: "budget" });
    expect(ended.log.some((line) => line.event?.code === "budget")).toBe(true);
    expect(ended.router.chain?.rootId ?? ended.router.queue[0]?.id).toBe(id(7));
    // Closed or short of Bots still refuses outright.
    expect(onOwnerMessage({ ...step.router, state: "archived" }, { id: id(4), text: "x", mentions: [] }, lowered).refused).toBe("This group chat is closed.");
  });

  it("pauses as soon as a message's last turn reaches the budget, not on the next send (v0.5 QA bug 6)", () => {
    const small = { ...ctx, budget: 3000 };
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: ["researcher", "writer"] }, small);
    step = reply(step.router, "a", 2, { tokens: 1500 }, small);
    expect(step.wake?.slug).toBe("writer");
    step = reply(step.router, "b", 3, { tokens: 1500 }, small);
    expect(step.wake).toBeNull();
    expect(step.router).toMatchObject({ state: "paused", pausedReason: "budget", chain: null });
    expect(step.log.at(-1)).toMatchObject({ event: { code: "budget" }, causation: { rootId: id(1) } });
    // Under the budget, the room rests active.
    const roomy = { ...ctx, budget: 3001 };
    let under = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: ["researcher", "writer"] }, roomy);
    under = reply(under.router, "a", 2, { tokens: 1500 }, roomy);
    under = reply(under.router, "b", 3, { tokens: 1500 }, roomy);
    expect(under.router.state).toBe("active");
    expect(under.log.some((line) => line.event?.code === "budget")).toBe(false);
    // Raised, it resumes with nothing to run; tomorrow a message goes.
    expect(onResume(step.router, { ...small, budget: 10_000 }).router.state).toBe("active");
    expect(onOwnerMessage(step.router, { id: id(4), text: "more", mentions: [] }, { ...small, today: "2026-10-19" }).refused).toBeUndefined();
  });

  it("a new day lifts a budget pause: active on today's budget, what it held dropped and said once; the same day nothing changes (v0.5 review)", () => {
    const small = { ...ctx, budget: 2500 };
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: ["researcher", "writer"] }, small);
    step = reply(step.router, "a", 2, { tokens: 3000 }, small);
    expect(step.router).toMatchObject({ state: "paused", pausedReason: "budget" });
    expect(step.router.chain?.pending.length).toBe(1);
    expect(onNewDay(step.router, small).router).toBe(step.router);
    const next = onNewDay(step.router, { ...small, today: "2026-10-19" });
    expect(next.router).toMatchObject({ state: "active", chain: null, queue: [], budget: { day: "2026-10-19", spent: 0 } });
    expect(next.router.pausedReason).toBeUndefined();
    expect(next.wake).toBeNull();
    expect(next.log).toEqual([expect.objectContaining({ event: { code: "resumed" }, text: "A new day: this group chat's budget starts again. What waited didn't go, so write again to go on." })]);
    // A stop isn't lifted by the day.
    const stopped = { ...step.router, pausedReason: "stopped" as const };
    expect(onNewDay(stopped, { ...small, today: "2026-10-19" }).router).toBe(stopped);
  });

  it("budget fails closed: an unreadable turn counts at the estimate, a run counts once", () => {
    let budget = budgetToday(undefined, "2026-10-18");
    budget = addTurn(budget, "r1", 30_000);
    budget = addTurn(budget, "r1", 30_000);
    expect(budget.spent).toBe(30_000);
    budget = addTurn(budget, "r2", null);
    expect(budget.spent).toBe(60_000);
    expect(budget.estimated).toBe(1);
    expect(addTurn(budgetToday(undefined, "d"), "x", Number.NaN).spent).toBe(MIN_TURN_ESTIMATE);
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: [] }, ctx);
    step = reply(step.router, "a", 2, { tokens: null });
    expect(step.router.budget).toMatchObject({ spent: MIN_TURN_ESTIMATE, estimated: 1 });
  });

  it("two turns in a row whose tokens can't be read pause the room (security review M3); a readable one starts the count again; Resume too", () => {
    const three = { ...ctx, members: [...ctx.members, { slug: "fourth", mentionName: "Fourth", role: "member" as const }] };
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: ["researcher", "writer", "editor", "fourth"] }, three);
    step = reply(step.router, "a", 2, { tokens: null }, three);
    step = reply(step.router, "b", 3, { tokens: 500 }, three);
    expect(step.router.budget?.estimatedInRow).toBe(0);
    step = reply(step.router, "c", 4, { tokens: null }, three);
    expect(step.wake?.slug).toBe("fourth");
    step = reply(step.router, "d", 5, { tokens: null }, three);
    expect(step.router).toMatchObject({ state: "paused", pausedReason: "usage" });
    expect(step.wake).toBeNull();
    expect(step.log.at(-1)).toMatchObject({ event: { code: "usage" }, text: "Couldn't read what this group chat used, so it paused." });
    expect(onOwnerMessage(step.router, { id: id(9), text: "more", mentions: [] }, three).refused).toMatch(/Couldn't read what this group chat used/);
    const resumed = onResume(step.router, three);
    expect(resumed.router.state).toBe("active");
    expect(resumed.router.budget?.estimatedInRow).toBe(0);
  });

  it("a raised maxEstimatedInRow (the launcher's dev mode) lets more unreadable turns run before the pause", () => {
    const three = { ...ctx, members: [...ctx.members, { slug: "fourth", mentionName: "Fourth", role: "member" as const }], maxEstimatedInRow: 3 };
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: ["researcher", "writer", "editor", "fourth"] }, three);
    step = reply(step.router, "a", 2, { tokens: null }, three);
    step = reply(step.router, "b", 3, { tokens: null }, three);
    expect(step.router.state).toBe("active");
    step = reply(step.router, "c", 4, { tokens: null }, three);
    expect(step.router).toMatchObject({ state: "paused", pausedReason: "usage" });
  });

  it("says a refused handoff in plain words, never the block's parse error (design review 7)", () => {
    const start = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: ["writer"] }, ctx);
    const bad = reply(start.router, ["Here.", "```openbots-handoff", "{not json", "```"].join("\n"), 2);
    expect(bad.log.at(-1)).toMatchObject({ event: { code: "refused" }, text: "Writer Bot wanted to hand this on, but OpenBots couldn't read who to ask, so nobody else was asked." });
    const stranger = reply(start.router, handoff("Nobody"), 2);
    expect(stranger.log.at(-1)?.text).toBe("Writer Bot wanted to hand this on, but the Bot it named isn't in this group chat, so nobody else was asked.");
  });

  it("a partial turn (stopped, failed, timed out) counts the larger of its lower bound and the estimate, and doesn't count toward the pause (round-4 review)", () => {
    const start = budgetToday(undefined, ctx.today);
    expect(addTurn(start, "run-1", 5_000, true)).toMatchObject({ spent: 20_000, estimated: 1, estimatedInRow: 0, largest: 5_000 });
    expect(addTurn(start, "run-2", 900_000, true)).toMatchObject({ spent: 900_000, estimated: 0, estimatedInRow: 0, largest: 900_000 });
    expect(addTurn({ ...start, estimatedInRow: 1 }, "run-3", 5_000, true).estimatedInRow).toBe(0);
    expect(addTurn({ ...start, estimatedInRow: 1 }, "run-4", null, true)).toMatchObject({ spent: 20_000, estimatedInRow: 2 });
  });

  it("a room's budget is 1M a day by default, up to 10M (v0.5 QA: every token counts, a real one-line reply is about 19k)", () => {
    expect([DEFAULT_ROOM_BUDGET, MAX_ROOM_BUDGET]).toEqual([1_000_000, 10_000_000]);
    expect([budgetLabel(1_000_000), budgetLabel(10_000_000), budgetLabel(10_000), budgetLabel(250_000), budgetLabel(1_500_000)]).toEqual(["1M", "10M", "10k", "250k", "1,500k"]);
  });

  it("round-trips through RoomState", () => {
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: [] }, ctx);
    step = reply(step.router, handoff("Writer"), 2);
    const state = decodeRoomState({
      stateVersion: 1,
      slug: "launch-crew",
      environmentId: "env",
      folder: "/x",
      members: [],
      router: step.router,
      placement: { pinned: false, hidden: false, section: null, label: null },
      createdAt: "2026-10-18T00:00:00Z",
      updatedAt: "2026-10-18T00:00:00Z",
    });
    expect(state.router.chain?.current?.slug).toBe("writer");
  });

  it("six Bots and @everyone, plus two handoffs, fit one message's turns: 8 of the 12 a chain holds, the lead last in round 1", () => {
    expect(MAX_ROOM_BOTS).toBe(6);
    const six = [
      { slug: "chief", mentionName: "Chief", role: "lead" as const },
      ...["writer", "editor", "researcher", "designer", "analyst"].map((slug) => ({ slug, mentionName: slug[0]!.toUpperCase() + slug.slice(1), role: "member" as const })),
    ];
    const team: RouterContext = { members: six, today: ctx.today, budget: 1_000_000, maxHandoffs: 2 };
    const mentions = scanMentions("@everyone what's blocking launch?", six.map((member) => ({ ...member, lead: member.role === "lead" }))).mentions;
    let step = onOwnerMessage(newRouter(team.today), { id: id(1), text: "@everyone what's blocking launch?", mentions }, team);
    const woke: Array<string> = [];
    let n = 2;
    while (step.wake !== null) {
      woke.push(`${step.wake.slug}:${step.wake.round}`);
      // The first two members hand on; everyone else just answers.
      const text = woke.length === 1 ? handoff("Researcher", "Check the numbers.") : woke.length === 2 ? handoff("Analyst", "Chart it.") : "Done.";
      step = reply(step.router, text, n, {}, team);
      n += 1;
      expect(step.router.chain === null || step.router.chain.pending.length <= 12).toBe(true);
    }
    expect(woke).toEqual(["writer:1", "editor:1", "researcher:1", "designer:1", "analyst:1", "chief:1", "researcher:2", "analyst:2"]);
    expect(step.log.some((line) => line.kind === "event" && line.event?.code === "refused")).toBe(false);
    // The chain round-trips through RoomState at its widest (8 pending once the first reply handed on).
    const wide = onOwnerMessage(newRouter(team.today), { id: id(30), text: "x", mentions }, team);
    const handed = reply(wide.router, handoff("Researcher"), 31, {}, team);
    expect(() => decodeRoomState({ stateVersion: 1, slug: "team", environmentId: "env", folder: "/x", members: [], router: handed.router, placement: { pinned: false, hidden: false, section: null, label: null }, createdAt: "2026-10-18T00:00:00Z", updatedAt: "2026-10-18T00:00:00Z" })).not.toThrow();
  });

  it("while handoffs are paused (Settings, or a switch that can't be read), a member's block asks nobody and says so", () => {
    const paused = { ...ctx, handoffsPaused: true };
    let step = onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: [] }, paused);
    step = reply(step.router, handoff("Writer"), 2, {}, paused);
    expect(step.wake).toBeNull();
    expect(step.log.map((line) => line.kind)).toEqual(["reply", "event"]);
    expect(step.log[1]).toMatchObject({ event: { code: "refused", slug: "researcher" }, text: "Researcher wanted to ask Writer Bot, but handoffs are paused, so nobody else was asked." });
    expect(step.router.chain).toBeNull();
    // Not paused: the same block wakes Writer in round 2.
    const on = reply(onOwnerMessage(newRouter(ctx.today), { id: id(1), text: "x", mentions: [] }, ctx).router, handoff("Writer"), 2);
    expect(on.wake?.slug).toBe("writer");
  });

  it("estimates a turn as the median of today's turns read whole, else 20k", () => {
    expect(wakeEstimate(undefined)).toBe(MIN_TURN_ESTIMATE);
    let budget = budgetToday(undefined, ctx.today);
    expect(wakeEstimate(budget)).toBe(20_000);
    budget = addTurn(budget, "r1", 19_000);
    budget = addTurn(budget, "r2", 25_000);
    budget = addTurn(budget, "r3", 17_000);
    // Unreadable and partial turns aren't samples.
    budget = addTurn(budget, "r4", null);
    budget = addTurn(budget, "r5", 2_000, true);
    expect(budget.turns).toEqual([19_000, 25_000, 17_000]);
    expect(wakeEstimate(budget)).toBe(19_000);
    expect(wakeEstimate(addTurn(budget, "r6", 21_000))).toBe(20_000);
    // A new day starts with no samples.
    expect(budgetToday(budget, "2026-10-19").turns).toEqual([]);
  });
});
