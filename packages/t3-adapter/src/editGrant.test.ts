// "Allow edits this session" for a Claude Bot (RC3-08): what starts a grant, what ends it, and
// what it may answer by itself. The launcher checks the files (editGrant.mjs tests); this is the
// adapter's half.
import { describe, expect, it } from "vite-plus/test";

import { EDIT_GRANT_INSTANCE_ID, EditGrants, editGrantCandidate, editGrantEnded, editGrantKey, editGrantStart, type EditGrant } from "./editGrant.ts";
import { redirectPlan } from "./thread.ts";
import type { ChatItem, ChatPendingApproval } from "./types.ts";

const common = { type: "file_change", title: null, runId: "run-1", providerTurnId: null, parentItemId: null, position: 1, visibility: "local", startedAt: "2026-10-16T11:00:00Z", completedAt: null, updatedAt: "2026-10-16T11:00:00Z" };
const fileChange = (nativeId: string, paths: string[] = ["/b/scout/notes.md"]): ChatItem =>
  ({ ...common, id: `item-${nativeId}`, status: "pending", nativeId, kind: "file_change", fileName: "notes.md", paths, additions: null, deletions: null }) as never;
const command = (nativeId: string): ChatItem =>
  ({ ...common, type: "command_execution", id: `cmd-${nativeId}`, status: "pending", nativeId, kind: "command", command: "rm -rf x", program: "rm", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false }) as never;
const approval = (requestId: string, over: Partial<ChatPendingApproval> = {}): ChatPendingApproval => ({
  requestId,
  requestKind: "file-change",
  createdAt: "2026-10-16T11:00:01Z",
  prompt: null,
  appName: null,
  options: null,
  nativeId: `call-${requestId}`,
  providerTurnId: null,
  runId: "run-1",
  live: true,
  providerSessionId: "session-1",
  ...over,
});
/** When T3 made the session record (a restart keeps the id and makes a new record). */
const SESSION_START = "2026-10-16T11:00:00Z";
const chatOf = (items: ChatItem[], approvals: ChatPendingApproval[], over: { instanceId?: string; session?: { id: string; status: string; createdAt?: string | null } | null } = {}) => ({
  items,
  pending: { approvals, questions: [] },
  model: { instanceId: over.instanceId ?? EDIT_GRANT_INSTANCE_ID, model: "claude-haiku-4-5" },
  providerSession: over.session === undefined ? { id: "session-1", instanceId: over.instanceId ?? EDIT_GRANT_INSTANCE_ID, status: "running", createdAt: SESSION_START } : over.session === null ? null : { ...over.session, instanceId: over.instanceId ?? EDIT_GRANT_INSTANCE_ID },
});
const grantOf = (over: Partial<EditGrant> = {}): EditGrant => ({ providerSessionId: "session-1", sessionCreatedAt: SESSION_START, instanceId: EDIT_GRANT_INSTANCE_ID, grantedAt: "2026-10-16T11:00:02Z", answered: ["r1"], ...over });

describe("editGrantStart: what an answer grants for the session", () => {
  it("grants only Allow this session on a live Claude Bot file change linked by its native id, with its files", () => {
    const chat = chatOf([fileChange("call-r1")], [approval("r1")]);
    expect(editGrantStart({ decision: "acceptForSession", requestId: "r1", attended: true, chat })).toEqual({ providerSessionId: "session-1", sessionCreatedAt: SESSION_START, files: ["/b/scout/notes.md"] });
    expect(editGrantStart({ decision: "accept", requestId: "r1", attended: true, chat })).toMatch(/not Allow this session/);
    expect(editGrantStart({ decision: "acceptForSession", requestId: "r1", attended: true, chat: null })).toMatch(/isn't loaded/);
  });

  it("never for Codex or another instance, a command, an MCP or connector call, an unlinked or guessed call, or another session", () => {
    expect(editGrantStart({ decision: "acceptForSession", requestId: "r1", attended: true, chat: chatOf([fileChange("call-r1")], [approval("r1")], { instanceId: "codex-bots" }) })).toMatch(/Claude Bot/);
    expect(editGrantStart({ decision: "acceptForSession", requestId: "r1", attended: true, chat: chatOf([fileChange("call-r1")], [approval("r1")], { instanceId: "claude-work" }) })).toMatch(/Claude Bot/);
    expect(editGrantStart({ decision: "acceptForSession", requestId: "r1", attended: true, chat: chatOf([command("call-r1")], [approval("r1", { requestKind: "command" })]) })).toMatch(/only file edits/);
    expect(editGrantStart({ decision: "acceptForSession", requestId: "r1", attended: true, chat: chatOf([command("call-r1")], [approval("r1")]) })).toMatch(/not a file change/);
    expect(editGrantStart({ decision: "acceptForSession", requestId: "r1", attended: true, chat: chatOf([fileChange("call-other")], [approval("r1")]) })).toMatch(/not linked/);
    expect(editGrantStart({ decision: "acceptForSession", requestId: "r1", attended: true, chat: chatOf([fileChange("call-r1")], [approval("r1", { providerSessionId: null })]) })).toMatch(/no live session/);
    expect(editGrantStart({ decision: "acceptForSession", requestId: "r1", attended: true, chat: chatOf([fileChange("call-r1")], [approval("r1", { live: false })]) })).toMatch(/no live session/);
    expect(editGrantStart({ decision: "acceptForSession", requestId: "r1", attended: true, chat: chatOf([fileChange("call-r1")], [approval("r1")], { session: { id: "session-2", status: "running" } }) })).toMatch(/not the chat's current one/);
    expect(editGrantStart({ decision: "acceptForSession", requestId: "r1", attended: true, chat: chatOf([fileChange("call-r1", [])], [approval("r1")]) })).toMatch(/names no file/);
  });
});

describe("editGrantEnded: a grant lasts its Claude session", () => {
  it("holds while the thread runs in the same session of the same instance", () => {
    expect(editGrantEnded(grantOf(), chatOf([], []))).toBeNull();
  });
  it("ends on a new session (restart, persona save), a stopped or failed one, an instance change, a thread not loaded", () => {
    expect(editGrantEnded(grantOf(), chatOf([], [], { session: { id: "session-2", status: "ready" } }))).toMatch(/session ended/);
    expect(editGrantEnded(grantOf(), chatOf([], [], { session: { id: "session-1", status: "stopped" } }))).toMatch(/session ended/);
    expect(editGrantEnded(grantOf(), chatOf([], [], { session: { id: "session-1", status: "error" } }))).toMatch(/session ended/);
    expect(editGrantEnded(grantOf(), chatOf([], [], { session: null }))).toMatch(/session ended/);
    expect(editGrantEnded(grantOf(), chatOf([], [], { instanceId: "codex-bots" }))).toMatch(/provider changed/);
    expect(editGrantEnded(grantOf(), null)).toMatch(/isn't loaded/);
  });
});

/** A card of the owner's own run (the handoff ledger says so: bot-web's `attended`). */
const candidate = (grant: EditGrant, chat: ReturnType<typeof chatOf>, card: ChatPendingApproval) => editGrantCandidate(grant, chat, card, { attended: true });

describe("editGrantCandidate: what a grant may answer by itself", () => {
  it("a later live file change of the same session, linked by its native id: its files go to the launcher next", () => {
    expect(candidate(grantOf(), chatOf([fileChange("call-r2", ["/b/scout/a.md", "/b/scout/b.md"])], [approval("r2")]), approval("r2"))).toEqual({ files: ["/b/scout/a.md", "/b/scout/b.md"] });
  });
  it("never a command, another session's card, one already answered, an unlinked one, or after the grant ended", () => {
    expect(candidate(grantOf(), chatOf([command("call-r2")], [approval("r2", { requestKind: "command" })]), approval("r2", { requestKind: "command" }))).toMatch(/only file edits/);
    expect(candidate(grantOf(), chatOf([fileChange("call-r2")], [approval("r2", { providerSessionId: "session-0" })]), approval("r2", { providerSessionId: "session-0" }))).toMatch(/another session/);
    expect(candidate(grantOf({ answered: ["r1", "r2"] }), chatOf([fileChange("call-r2")], [approval("r2")]), approval("r2"))).toMatch(/already answered/);
    expect(candidate(grantOf(), chatOf([fileChange("call-elsewhere")], [approval("r2")]), approval("r2"))).toMatch(/not linked/);
    // A name that is no absolute path might not be the file Claude writes (security review of 4168f94).
    for (const name of ["~/x", "NotebookEdit result", "notes.md"]) {
      expect(candidate(grantOf(), chatOf([fileChange("call-r2", ["/b/scout/ok.md", name])], [approval("r2")]), approval("r2"))).toMatch(/no absolute path/);
      expect(editGrantStart({ decision: "acceptForSession", requestId: "r1", attended: true, chat: chatOf([fileChange("call-r1", [name])], [approval("r1")]) })).toMatch(/no absolute path/);
    }
    expect(candidate(grantOf(), chatOf([fileChange("call-r2")], [approval("r2")], { session: { id: "session-2", status: "running" } }), approval("r2"))).toMatch(/session ended/);
    expect(candidate(grantOf(), chatOf([fileChange("call-r2")], [approval("r2", { live: false })]), approval("r2", { live: false }))).toMatch(/no live session/);
  });
});

describe("EditGrants: one tab's grants, in memory", () => {
  const key = editGrantKey("env-1", "thread-1");
  it("starts, records what it answered (each once), and revokes; never crosses threads", () => {
    const grants = new EditGrants();
    let changes = 0;
    const stop = grants.subscribe(() => (changes += 1));
    grants.start(key, { providerSessionId: "session-1", requestId: "r1" });
    expect(grants.get(key)).toMatchObject({ providerSessionId: "session-1", instanceId: EDIT_GRANT_INSTANCE_ID, answered: ["r1"] });
    expect(grants.get(editGrantKey("env-1", "thread-2"))).toBeNull();
    grants.answered(key, "r2", ["/b/scout/a.md"]);
    grants.answered(key, "r2", ["/b/scout/a.md"]);
    expect(grants.get(key)?.answered).toEqual(["r1", "r2"]);
    expect(grants.autoAllowed(key)).toEqual({ r2: ["/b/scout/a.md"] });
    expect(grants.revoke(key)).toBe(true);
    expect(grants.get(key)).toBeNull();
    expect(grants.revoke(key)).toBe(false);
    // The feed still says which edits a grant allowed after it ended.
    expect(grants.autoAllowed(key)).toEqual({ r2: ["/b/scout/a.md"] });
    expect(changes).toBe(4);
    stop();
  });
  it("a new session starts over; the same session keeps what it answered", () => {
    const grants = new EditGrants();
    grants.start(key, { providerSessionId: "session-1", requestId: "r1" });
    grants.answered(key, "r2", null);
    grants.start(key, { providerSessionId: "session-1", requestId: "r3" });
    expect(grants.get(key)?.answered).toEqual(["r1", "r2", "r3"]);
    grants.start(key, { providerSessionId: "session-2", requestId: "r4" });
    expect(grants.get(key)).toMatchObject({ providerSessionId: "session-2", answered: ["r4"] });
  });
});

describe("a grant never outlives a restart, and never answers in a handoff run (docs/hld/handoffs-rooms.md Phase 1 measurements)", () => {
  // Security review r1 (NIT): a start time missing on either side was "the same session".
  it("grants nothing, and holds no grant, when the session's start time is missing on either side", () => {
    const unknownStart = chatOf([fileChange("call-r1")], [approval("r1")], { session: { id: "session-1", status: "running", createdAt: null } });
    expect(editGrantStart({ decision: "acceptForSession", requestId: "r1", attended: true, chat: unknownStart })).toMatch(/start isn't known/);
    expect(editGrantEnded(grantOf({ sessionCreatedAt: null }), chatOf([], []))).toMatch(/start isn't known/);
    expect(editGrantEnded(grantOf({ sessionCreatedAt: null }), chatOf([], [], { session: { id: "session-1", status: "running", createdAt: null } }))).toMatch(/start isn't known/);
    expect(editGrantEnded(grantOf(), chatOf([], [], { session: { id: "session-1", status: "running", createdAt: null } }))).toMatch(/start isn't known/);
    expect(editGrantEnded(grantOf(), chatOf([], []))).toBeNull();
  });

  it("ends when T3 starts a new session under the same id (a persona save, a handoff's delivery): the record's createdAt changed", () => {
    const started = editGrantStart({ decision: "acceptForSession", requestId: "r1", attended: true, chat: chatOf([fileChange("call-r1")], [approval("r1")], { session: { id: "session-1", status: "running", createdAt: "2026-10-16T11:00:00.000Z" } }) });
    expect(started).toMatchObject({ providerSessionId: "session-1", sessionCreatedAt: "2026-10-16T11:00:00.000Z" });
    const grant = grantOf({ sessionCreatedAt: "2026-10-16T11:00:00.000Z" });
    expect(editGrantEnded(grant, chatOf([], [], { session: { id: "session-1", status: "running", createdAt: "2026-10-16T11:00:00.000Z" } }))).toBeNull();
    // A normal chat: the owner's persona save restarted the session; T3 kept its id.
    const restarted = chatOf([fileChange("call-r2")], [approval("r2")], { session: { id: "session-1", status: "ready", createdAt: "2026-10-16T11:05:00.000Z" } });
    expect(editGrantEnded(grant, restarted)).toMatch(/restarted/);
    expect(candidate(grant, restarted, approval("r2"))).toMatch(/restarted/);
    const grants = new EditGrants();
    const key = editGrantKey("env-1", "thread-1");
    grants.start(key, { providerSessionId: "session-1", sessionCreatedAt: "2026-10-16T11:00:00.000Z", requestId: "r1" });
    grants.start(key, { providerSessionId: "session-1", sessionCreatedAt: "2026-10-16T11:05:00.000Z", requestId: "r3" });
    expect(grants.get(key)?.answered).toEqual(["r3"]);
  });

  it("grants nothing and answers nothing for a card of a handoff run, or of a run nobody can attribute", () => {
    const chat = chatOf([fileChange("call-r1")], [approval("r1")]);
    expect(editGrantStart({ decision: "acceptForSession", requestId: "r1", chat })).toMatch(/handoff/);
    expect(editGrantStart({ decision: "acceptForSession", requestId: "r1", attended: false, chat })).toMatch(/handoff/);
    expect(editGrantCandidate(grantOf(), chatOf([fileChange("call-r2")], [approval("r2")]), approval("r2"))).toMatch(/handoff/);
  });
});

// "Deny and send" (T3 #21503, research 29 WP7): what a send while approvals wait denies first.
describe("redirectPlan: a send while approvals wait denies only what nobody else will allow", () => {
  const owner = () => true;
  const ids = (plan: ReturnType<typeof redirectPlan>) => plan.deny.map((card) => card.requestId);

  it("a connector draft and two approvals: all three, in the dock's order, and the message steers", () => {
    const draft = approval("d1", { requestKind: "mcp-elicitation", nativeId: null, providerSessionId: "session-1" });
    const chat = chatOf([command("call-c1"), fileChange("call-f1")], [draft, approval("c1", { requestKind: "command" }), approval("f1")]);
    const plan = redirectPlan(chat, null, owner);
    expect(ids(plan)).toEqual(["d1", "c1", "f1"]);
    expect(plan.deny.map((card) => card.requestKind)).toEqual(["mcp-elicitation", "command", "file-change"]);
    expect(plan.held).toBe(false);
  });

  it("skips a card whose session is gone (it can't be answered) and holds nothing for it", () => {
    const plan = redirectPlan(chatOf([command("call-c1")], [approval("c1", { requestKind: "command", live: false }), approval("c2", { requestKind: "command" })]), null, owner);
    expect(ids(plan)).toEqual(["c2"]);
    expect(plan.held).toBe(false);
  });

  it("never denies a file change the live edit grant would allow: it is held, so the message queues", () => {
    const chat = chatOf([fileChange("call-r2"), command("call-c1")], [approval("r2"), approval("c1", { requestKind: "command" })]);
    const plan = redirectPlan(chat, grantOf(), owner);
    expect(ids(plan)).toEqual(["c1"]);
    expect(plan.held).toBe(true);
    // Only the grant's card: nothing else waits, nothing is denied.
    expect(redirectPlan(chatOf([fileChange("call-r2")], [approval("r2")]), grantOf(), owner)).toEqual({ deny: [], held: true });
  });

  it("a grant that ended (session restarted or gone) allows nothing, so its old cards are denied like any other", () => {
    const card = approval("r2");
    expect(redirectPlan(chatOf([fileChange("call-r2")], [card], { session: { id: "session-2", status: "running", createdAt: SESSION_START } }), grantOf(), owner)).toEqual({ deny: [{ requestId: "r2", requestKind: "file-change" }], held: false });
    expect(redirectPlan(chatOf([fileChange("call-r2")], [card], { session: { id: "session-1", status: "stopped", createdAt: SESSION_START } }), grantOf(), owner).held).toBe(false);
  });

  it("a handoff run's file change is the owner's to answer: the grant doesn't take it, so it is denied", () => {
    expect(ids(redirectPlan(chatOf([fileChange("call-r2")], [approval("r2")]), grantOf(), () => false))).toEqual(["r2"]);
  });

  it("an ended run leaves nothing pending, and an unloaded chat plans nothing", () => {
    expect(redirectPlan(chatOf([], []), grantOf(), owner)).toEqual({ deny: [], held: false });
    expect(redirectPlan(null, grantOf(), owner)).toEqual({ deny: [], held: false });
  });
});
