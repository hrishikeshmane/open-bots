// @vitest-environment jsdom
/**
 * The chat's commands decide from the registry's view, not the committed one: streamed frames
 * commit as transitions, so a run that started a frame ago may not be rendered yet (perf nits).
 */
import { RegistryContext } from "@effect/atom-react";
import { draftEditKey, draftEditKeyOfMessageId, type BotFeedRow } from "@open-bots/bot-kit/chat";
import type { ThreadChatView } from "@open-bots/t3-adapter";
import { Atom } from "effect/reactivity";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { chatAtom, commands, runCommand, shellRow, toast } = vi.hoisted(() => {
  const commands = {
    markVisited: { label: "mark-visited" },
    send: { label: "send" },
    interrupt: { label: "interrupt" },
    steerQueued: { label: "steer-queued" },
    resumeQueue: { label: "resume-queue" },
    respondToApproval: { label: "respond" },
    closeLeftOpen: { label: "close-left-open" },
  };
  return {
    chatAtom: { current: null as unknown },
    // The thread's shell row and the server's mark (t3 `visitMarkAtom`), when a test gives them: else none, and not known.
    shellRow: { summary: null as unknown, mark: null as unknown },
    commands,
    runCommand: vi.fn(async (_command: unknown, _input: unknown) => ({ ok: true as const, value: { outcome: "sent", session: null } as unknown })),
    toast: vi.fn(),
  };
});

const { heldNotes } = vi.hoisted(() => ({ heldNotes: new Map<string, unknown>() }));
vi.mock("../../connection/client", async () => {
  const { Atom: A } = await import("effect/reactivity");
  const none = A.make(null);
  const unknown = A.make(undefined);
  const routines = A.make({ status: "ready", routines: [], error: null });
  return { t3: { thread: { ...commands, chatAtom: () => chatAtom.current, summaryAtom: () => shellRow.summary ?? none, visitMarkAtom: () => shellRow.mark ?? unknown, folderAtom: () => none, heldEdits: { subscribe: () => () => undefined, version: () => 0, note: (_env: string, _thread: string, requestId: string) => heldNotes.get(requestId) ?? null, place: () => undefined, takeBack: () => false } }, routines: { listAtom: () => routines }, servers: { infoAtom: () => none, firstConnection: { label: "first-connection" } } } };
});
vi.mock("../../lib/commands", () => ({ runCommand }));
vi.mock("../../lib/toast", () => ({ toast }));

const { appAtomRegistry } = await import("../../lib/atomRegistry");
const { forgetOnTheirWay, useChat } = await import("./useChat");
const { resetLeftOpenClaims } = await import("./leftOpen");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const idle: ThreadChatView = {
  threadId: "thread-1" as never,
  projectId: "project-1" as never,
  title: "Chat",
  model: { instanceId: "fake", model: "default" },
  runtimeMode: "approval-required",
  interactionMode: "default",
  sync: { status: "live", error: null },
  history: { hasMore: false, loading: false, error: null },
  runs: [],
  activity: { working: false, workStartedAt: null, runStatus: null, activeRunId: null, interruptibleRunId: null, lastError: null },
  items: [],
  pending: { approvals: [], questions: [] },
  requests: [],
  queue: { messages: [], held: false, canPromoteToSteer: false },
  capabilities: { steer: true, queue: true },
};
const working = (runId: string): ThreadChatView => ({
  ...idle,
  activity: { ...idle.activity, working: true, runStatus: "running", activeRunId: runId, interruptibleRunId: runId, workStartedAt: "2026-10-15T00:00:00.000Z" },
});

describe("useChat commands", () => {
  let controller: ReturnType<typeof useChat> | null = null;
  let frames: Array<FrameRequestCallback> = [];
  let unmount: () => Promise<void> = async () => {};

  beforeEach(async () => {
    runCommand.mockClear();
    toast.mockClear();
    resetLeftOpenClaims();
    localStorage.clear();
    const atom = Atom.make<ThreadChatView | null>(idle);
    chatAtom.current = atom;
    // Frames never run: what the registry holds is never committed.
    frames = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
    function Probe() {
      controller = useChat("env-1" as never, "thread-1" as never);
      return null;
    }
    const element = document.createElement("div");
    const root = createRoot(element);
    await act(async () => root.render(createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(Probe))));
    unmount = () => act(async () => root.unmount());
    expect(controller!.running).toBe(false);
    // A run starts on the server: the registry has it, the chat hasn't rendered it yet.
    appAtomRegistry.set(atom as never, working("run-1"));
    expect(controller!.running).toBe(false);
  });
  afterEach(async () => {
    await unmount();
    vi.restoreAllMocks();
  });

  it("steers a run that started a frame ago instead of starting another", async () => {
    await act(async () => void (await controller!.send("Also check Porto")));
    expect(runCommand).toHaveBeenCalledWith(commands.send, expect.objectContaining({ dispatchMode: "steer", text: "Also check Porto" }));
    // No optimistic bubble: a steered message is not a new turn.
    expect(controller!.sentAt).toBeNull();
  });

  // The adapter's `sendFailure`: T3 answered and refused it, it never left (the image upload, the
  // connection), or the answer was lost on the way.
  const refused = { ok: false, error: "The run is not ready to be steered", cause: { _tag: "OrchestrationV2DispatchCommandError" } } as never;
  const notSent = { ok: false, error: "Image too large", cause: { _tag: "OpenBotsSendNotSent", cause: { _tag: "PersistChatAttachmentsError" } } } as never;
  const lost = { ok: false, error: "Request timed out", cause: { _tag: "RpcClientError" } } as never;

  it("queues a steer T3 refused, with the same message id, and says so (RC-11)", async () => {
    runCommand.mockResolvedValueOnce(refused);
    let sent: boolean | null = null;
    await act(async () => void (sent = await controller!.send("Only 8")));
    expect(runCommand).toHaveBeenNthCalledWith(1, commands.send, expect.objectContaining({ dispatchMode: "steer", text: "Only 8" }));
    expect(runCommand).toHaveBeenNthCalledWith(2, commands.send, expect.objectContaining({ dispatchMode: "queue", text: "Only 8" }));
    // The same id (the refusal, not the id, is what makes the second dispatch safe: T3 upserts by id).
    const ids = runCommand.mock.calls.map(([, input]) => (input as { messageId: string }).messageId);
    expect(ids[1]).toBe(ids[0]);
    expect(sent).toBe(true);
    expect(toast).toHaveBeenCalledWith({ title: expect.stringContaining("queued") });
    // Neither works: the text goes back to the composer (false) with the reason.
    runCommand.mockClear();
    toast.mockClear();
    runCommand.mockResolvedValueOnce(refused).mockResolvedValueOnce({ ok: false, error: "Offline", cause: { _tag: "EnvironmentRpcUnavailableError" } } as never);
    await act(async () => void (sent = await controller!.send("Only 8")));
    expect(sent).toBe(false);
    expect(toast).toHaveBeenCalledWith({ type: "error", title: "Couldn't send it: Offline" });
  });

  it("a steer that never left (an image upload, the connection) keeps the text and shows the real reason", async () => {
    runCommand.mockResolvedValueOnce(notSent);
    let sent: boolean | null = null;
    await act(async () => void (sent = await controller!.send("Only 8")));
    // Not queued: it would fail the same way. Not "Couldn't tell": T3 never saw it.
    expect(runCommand).toHaveBeenCalledTimes(1);
    expect(sent).toBe(false);
    expect(toast).toHaveBeenCalledWith({ type: "error", title: "Couldn't send it: Image too large" });
  });

  describe("Retry of a new message that failed: the same message again, never a copy", () => {
    const images = [{ name: "dot.png", mimeType: "image/png", sizeBytes: 68, dataUrl: "data:image/png;base64,iVBORw0KGgo=" }];
    const offline = { ok: false, error: "Offline", cause: { _tag: "EnvironmentRpcUnavailableError" } } as never;
    type Sent = { messageId: string; commandId: string; text: string; images?: unknown; dispatchMode: string };
    const sends = () => runCommand.mock.calls.filter(([command]) => command === commands.send).map(([, input]) => input as Sent);
    const localRows = () => controller!.rows.filter((row) => row.kind === "user" && row.local !== null) as Array<Extract<BotFeedRow, { kind: "user" }>>;
    /** A new message (no run going) whose send fails with `first`. */
    const failNew = async (first: unknown, text = "Plan the offsite", options: { images?: typeof images } = {}) => {
      appAtomRegistry.set(chatAtom.current as never, idle);
      runCommand.mockResolvedValueOnce(first as never);
      await act(async () => void (await controller!.send(text, options)));
      await act(async () => frames.splice(0).forEach((frame) => frame(0)));
      const [row] = localRows();
      expect(row).toMatchObject({ local: "failed" });
      return { row: row!, first: sends()[0]! };
    };
    const retry = async (messageId: string) => {
      await act(async () => controller!.retryLocal(messageId));
      await act(async () => frames.splice(0).forEach((frame) => frame(0)));
    };

    it("after a lost answer reuses the message id and the command id (T3 replays it, no second run)", async () => {
      const { row, first } = await failNew(lost);
      runCommand.mockClear();
      await retry(row.messageId);
      expect(sends()).toEqual([expect.objectContaining({ messageId: first.messageId, commandId: first.commandId, dispatchMode: "start", text: "Plan the offsite" })]);
    });

    it("after a refusal keeps the message id with a new command id (T3 refuses a refused id for good)", async () => {
      const { row, first } = await failNew(refused);
      runCommand.mockClear();
      await retry(row.messageId);
      const [again] = sends();
      expect(again).toMatchObject({ messageId: first.messageId });
      expect(again!.commandId).not.toBe(first.commandId);
    });

    it("sends once on a double click, images included (an image-only message isn't lost)", async () => {
      const { row } = await failNew(offline, "", { images });
      runCommand.mockClear();
      let resolve: (value: unknown) => void = () => {};
      runCommand.mockImplementationOnce(() => new Promise((done) => (resolve = done)) as never);
      await act(async () => {
        controller!.retryLocal(row.messageId);
        controller!.retryLocal(row.messageId);
      });
      expect(sends()).toEqual([expect.objectContaining({ messageId: row.messageId, text: "", images })]);
      await act(async () => resolve({ ok: true, value: { messageId: row.messageId } }));
    });

    it("offline, retries keep one bubble with one id; T3's copy then replaces it", async () => {
      const { row } = await failNew(offline);
      runCommand.mockResolvedValueOnce(offline).mockResolvedValueOnce(offline);
      await retry(row.messageId);
      await retry(row.messageId);
      expect(localRows().map((local) => [local.messageId, local.local])).toEqual([[row.messageId, "failed"]]);
      expect(new Set(sends().map((sent) => sent.messageId))).toEqual(new Set([row.messageId]));
      // Back online, T3 has it (one of the tries went through): the bubble goes.
      const echoed: ThreadChatView = {
        ...idle,
        items: [{ kind: "user", id: "item-1", messageId: row.messageId, text: "Plan the offsite", attachments: [], runId: null, status: "completed" } as never],
      };
      await act(async () => appAtomRegistry.set(chatAtom.current as never, echoed));
      await act(async () => frames.splice(0).forEach((frame) => frame(0)));
      expect(localRows()).toEqual([]);
    });

    it("Delete (discardLocal) takes a failed message out of the chat, and it stays out", async () => {
      const { row } = await failNew(offline);
      runCommand.mockClear();
      await act(async () => controller!.discardLocal(row.messageId));
      await act(async () => frames.splice(0).forEach((frame) => frame(0)));
      expect(localRows()).toEqual([]);
      // Nothing is sent, and a Retry after it does nothing either.
      await retry(row.messageId);
      expect(sends()).toEqual([]);
      expect(localRows()).toEqual([]);
    });

    it("Delete does nothing while that message is being retried, or to one still sending", async () => {
      const { row } = await failNew(offline);
      runCommand.mockClear();
      let resolve: (value: unknown) => void = () => {};
      runCommand.mockImplementationOnce(() => new Promise((done) => (resolve = done)) as never);
      await act(async () => controller!.retryLocal(row.messageId));
      await act(async () => controller!.discardLocal(row.messageId));
      await act(async () => frames.splice(0).forEach((frame) => frame(0)));
      expect(localRows().map((local) => local.messageId)).toEqual([row.messageId]);
      await act(async () => resolve(offline));
      await act(async () => frames.splice(0).forEach((frame) => frame(0)));
      expect(localRows().map((local) => [local.messageId, local.local])).toEqual([[row.messageId, "failed"]]);
      // A new message still on its way isn't a failed one: Delete leaves it.
      let answer: (value: unknown) => void = () => {};
      runCommand.mockImplementationOnce(() => new Promise((done) => (answer = done)) as never);
      await act(async () => void controller!.send("Second one"));
      await act(async () => frames.splice(0).forEach((frame) => frame(0)));
      const sending = localRows().find((local) => local.local === "sending")!;
      expect(sending).toBeDefined();
      await act(async () => controller!.discardLocal(sending.messageId));
      expect(localRows().some((local) => local.messageId === sending.messageId)).toBe(true);
      await act(async () => answer({ ok: true, value: { messageId: sending.messageId } }));
    });
  });

  it("doesn't queue a refused steer after a Stop sent meanwhile (it would start right after the Stop)", async () => {
    let answer: (value: unknown) => void = () => {};
    runCommand.mockImplementationOnce(() => new Promise((done) => (answer = done)) as never);
    let sent: Promise<boolean> | null = null;
    await act(async () => void (sent = controller!.send("Only 8")));
    await act(async () => void (await controller!.stop()));
    await act(async () => answer(refused));
    expect(await sent).toBe(false);
    const modes = runCommand.mock.calls.filter(([command]) => command === commands.send).map(([, input]) => (input as { dispatchMode: string }).dispatchMode);
    expect(modes).toEqual(["steer"]);
    expect(toast).toHaveBeenCalledWith({ type: "error", title: "Couldn't send it: The run is not ready to be steered" });
  });

  it("never queues a copy of a steer whose answer was lost (T3 may have taken it)", async () => {
    runCommand.mockResolvedValueOnce(lost);
    let sent: boolean | null = null;
    await act(async () => void (sent = await controller!.send("Only 8")));
    expect(runCommand).toHaveBeenCalledTimes(1);
    expect(sent).toBe(false);
    expect(toast).toHaveBeenCalledWith({ type: "error", title: expect.stringContaining("Couldn't tell whether it reached the Bot") });
  });

  it("closes in T3, once, what T3 left open on a run that ended (once per tab and request)", async () => {
    const atom = chatAtom.current as Atom.Writable<ThreadChatView | null>;
    const leftOpen = (ids: ReadonlyArray<string>, status = "live"): ThreadChatView => ({
      ...idle,
      sync: { status, error: null },
      requests: [
        ...ids.map((id) => ({ id, kind: "file-change", status: "cancelled", decision: null, interruption: "stop" as const, resolvedAt: null, leftOpen: true })),
        { id: "still-open", kind: "command", status: "pending", decision: null },
      ],
    });
    const closes = () => runCommand.mock.calls.filter(([command]) => command === commands.closeLeftOpen).map(([, input]) => (input as { requestId: string }).requestId);
    // A cached snapshot may predate T3's own answer: nothing yet.
    await act(async () => appAtomRegistry.set(atom as never, leftOpen(["left-1"], "cached")));
    await act(async () => frames.splice(0).forEach((frame) => frame(0)));
    expect(closes()).toEqual([]);
    await act(async () => appAtomRegistry.set(atom as never, leftOpen(["left-1"])));
    await act(async () => frames.splice(0).forEach((frame) => frame(0)));
    expect(closes()).toEqual(["left-1"]);
    // More renders, and a second one left open: each closed once, the open one never.
    await act(async () => appAtomRegistry.set(atom as never, leftOpen(["left-1", "left-2"])));
    await act(async () => frames.splice(0).forEach((frame) => frame(0)));
    await act(async () => appAtomRegistry.set(atom as never, leftOpen(["left-2", "left-1"])));
    await act(async () => frames.splice(0).forEach((frame) => frame(0)));
    expect(closes()).toEqual(["left-1", "left-2"]);
  });

  // H8: a failed reply (or a Stop) left a message held; T3 would start the new one first and the held one after it.
  it("resumes a held queue before a new message, which queues behind it, so the Bot answers in the order sent", async () => {
    const held: ThreadChatView = { ...idle, queue: { messages: [{ runId: "queued-1", messageId: "m-held", text: "Then do B", scheduledTaskId: null, createdBy: "user", creationSource: "web", senderThreadId: null }], held: true, canPromoteToSteer: false } };
    await act(async () => appAtomRegistry.set(chatAtom.current as never, held));
    await act(async () => void (await controller!.send("And C")));
    expect(runCommand.mock.calls.map(([command, input]) => [(command as { label: string }).label, (input as { dispatchMode?: string }).dispatchMode ?? null])).toEqual([
      ["resume-queue", null],
      ["send", "queue"],
    ]);
    // Resume refused (nothing held any more): the message just starts.
    runCommand.mockClear();
    runCommand.mockResolvedValueOnce({ ok: false, error: "Nothing to resume" } as never);
    await act(async () => void (await controller!.send("And D")));
    expect(runCommand).toHaveBeenLastCalledWith(commands.send, expect.objectContaining({ dispatchMode: "start", text: "And D" }));
    // Not held: no resume.
    runCommand.mockClear();
    await act(async () => appAtomRegistry.set(chatAtom.current as never, idle));
    await act(async () => void (await controller!.send("And E")));
    expect(runCommand.mock.calls.map(([command]) => (command as { label: string }).label)).toEqual(["send"]);
  });

  it("steers a queued message into the run the registry has, and says so when T3 refuses", async () => {
    runCommand.mockResolvedValueOnce({ ok: false, error: "The run already finished" } as never);
    await act(async () => controller!.steerQueued("queued-1"));
    expect(runCommand).toHaveBeenCalledWith(commands.steerQueued, expect.objectContaining({ queuedRunId: "queued-1", targetRunId: "run-1" }));
    expect(toast).toHaveBeenCalledWith({ type: "error", title: expect.stringContaining("The run already finished") });
  });

  it("stops that run, and queues a draft's edit note behind it", async () => {
    await act(async () => void (await controller!.stop()));
    expect(runCommand).toHaveBeenCalledWith(commands.interrupt, expect.objectContaining({ runId: "run-1" }));
    await act(async () => void (await controller!.editDraft("request-1", "gmail_send", "Shorter, please")));
    expect(runCommand).toHaveBeenCalledWith(commands.send, expect.objectContaining({ dispatchMode: "queue", text: "Shorter, please" }));
  });

  // "Deny and send" (research 29 WP7, T3 #21503): the owner typed while only approvals wait.
  describe("redirect", () => {
    const card = (requestId: string, over: Record<string, unknown> = {}) => ({ requestId, requestKind: "command", createdAt: "2026-10-15T00:00:01.000Z", prompt: null, appName: null, options: null, nativeId: null, providerTurnId: null, runId: "run-1", live: true, providerSessionId: "session-1", ...over });
    const waitingOn = (cards: ReadonlyArray<ReturnType<typeof card>>, over: Partial<ThreadChatView> = {}): ThreadChatView => ({ ...working("run-1"), pending: { approvals: cards as never, questions: [] }, ...over });
    const setChat = (view: ThreadChatView) => appAtomRegistry.set(chatAtom.current as never, view);
    const calls = () => runCommand.mock.calls.map(([command, input]) => [command, input as Record<string, unknown>] as const);
    const declines = () => calls().filter(([command]) => command === commands.respondToApproval).map(([, input]) => [input.requestId, input.decision]);
    const sends = () => calls().filter(([command]) => command === commands.send).map(([, input]) => input.dispatchMode);

    it("denies every live card in order, then steers the message into the waiting turn", async () => {
      setChat(waitingOn([card("r1"), card("r2", { requestKind: "file-change" }), card("gone", { live: false })]));
      let sent: boolean | null = null;
      await act(async () => void (sent = await controller!.redirect("No, list the files instead", { drafts: new Set(["r2"]) })));
      expect(declines()).toEqual([["r1", "decline"], ["r2", "decline"]]);
      // Never an Allow, and the card that can't be answered is left alone.
      expect(calls().some(([command, input]) => command === commands.respondToApproval && input.decision !== "decline")).toBe(false);
      expect(sends()).toEqual(["steer"]);
      expect(runCommand.mock.calls.at(-1)?.[1]).toEqual(expect.objectContaining({ text: "No, list the files instead" }));
      expect(sent).toBe(true);
    });

    it("a Deny that fails sends nothing and tries no other card", async () => {
      setChat(waitingOn([card("r1"), card("r2")]));
      runCommand.mockResolvedValueOnce({ ok: false, error: "Offline" } as never);
      let sent: boolean | null = null;
      await act(async () => void (sent = await controller!.redirect("Stop that")));
      expect(declines()).toEqual([["r1", "decline"]]);
      expect(sends()).toEqual([]);
      expect(sent).toBe(false);
      expect(toast).toHaveBeenCalledWith({ type: "error", title: "Couldn't deny it, so your message wasn't sent." });
    });

    it("a card already being answered (a click on it) sends nothing and says so", async () => {
      setChat(waitingOn([card("r1")]));
      runCommand.mockResolvedValueOnce({ ok: false, error: "This card is already being answered" } as never);
      await act(async () => void (await controller!.redirect("Stop that")));
      expect(sends()).toEqual([]);
      expect(toast).toHaveBeenCalledWith({ type: "error", title: "That card is already being answered, so your message wasn't sent." });
    });

    it("the draft changed while the Deny was on its way: nothing more is denied and nothing is sent", async () => {
      setChat(waitingOn([card("r1"), card("r2")]));
      let typed = false;
      runCommand.mockImplementationOnce(async () => {
        typed = true;
        return { ok: true as const, value: { outcome: "sent", session: null } };
      });
      let sent: boolean | null = null;
      await act(async () => void (sent = await controller!.redirect("Stop that", { draftChanged: () => typed })));
      expect(declines()).toEqual([["r1", "decline"]]);
      expect(sends()).toEqual([]);
      expect(sent).toBe(false);
      expect(toast).toHaveBeenCalledWith({ type: "error", title: "Your message changed, so it wasn't sent." });
    });

    it("the field's clearing not yet on screen when the send starts is no change", async () => {
      setChat(waitingOn([card("r1")]));
      // The field still shows the words until the first Deny is on its way (a render later).
      let answered = false;
      runCommand.mockImplementationOnce(async () => {
        answered = true;
        return { ok: true as const, value: { outcome: "sent", session: null } };
      });
      await act(async () => void (await controller!.redirect("Stop that", { draftChanged: () => !answered })));
      expect(declines()).toEqual([["r1", "decline"]]);
      expect(sends()).toEqual(["steer"]);
    });

    it("a new card that came in meanwhile is never cut off by a steer", async () => {
      setChat(waitingOn([card("r1")]));
      runCommand.mockImplementationOnce(async () => {
        setChat(waitingOn([card("r9")]));
        return { ok: true as const, value: { outcome: "sent", session: null } };
      });
      await act(async () => void (await controller!.redirect("Stop that")));
      expect(declines()).toEqual([["r1", "decline"]]);
      expect(sends()).toEqual([]);
      expect(toast).toHaveBeenCalledWith({ type: "error", title: "Another card came in, so your message wasn't sent. Send again to deny it too." });
    });

    it("a question the resumed turn asked during the Deny is never cut off by a steer (review R1)", async () => {
      setChat(waitingOn([card("r1")]));
      runCommand.mockImplementationOnce(async () => {
        setChat(waitingOn([], { pending: { approvals: [], questions: [{ requestId: "q9", createdAt: "", questions: [], dismissible: false, nativeId: null, runId: "run-1", live: true }] } }));
        return { ok: true as const, value: { outcome: "sent", session: null } };
      });
      let sent: boolean | null = null;
      await act(async () => void (sent = await controller!.redirect("Stop that")));
      expect(declines()).toEqual([["r1", "decline"]]);
      expect(sends()).toEqual([]);
      expect(sent).toBe(false);
      expect(toast).toHaveBeenCalledWith({ type: "error", title: "A question came in, so your message wasn't sent. Answer it, then send again." });
    });

    it("a denied draft's message is its edit note, so every device reads Asked for changes (review R2)", async () => {
      setChat(waitingOn([card("r1"), card("d1", { requestKind: "mcp-elicitation" }), card("d2", { requestKind: "mcp-elicitation" })]));
      await act(async () => void (await controller!.redirect("Shorter, and to Ana only", { drafts: new Set(["d1", "d2"]) })));
      expect(declines()).toEqual([["r1", "decline"], ["d1", "decline"], ["d2", "decline"]]);
      const input = calls().find(([command]) => command === commands.send)![1];
      expect(draftEditKeyOfMessageId(input.messageId as string)).toBe(draftEditKey("d1"));
      // No draft among the denied: a plain message id.
      runCommand.mockClear();
      setChat(waitingOn([card("r2")]));
      await act(async () => void (await controller!.redirect("Stop that")));
      expect(draftEditKeyOfMessageId(calls().find(([command]) => command === commands.send)![1].messageId as string)).toBeNull();
    });

    it("a card a grant claims while an earlier one is denied is left to it, and the message queues", async () => {
      setChat(waitingOn([card("r1"), card("r2", { requestKind: "file-change" })]));
      runCommand.mockImplementationOnce(async () => {
        localStorage.setItem("openbots.approvalClaim.env-1:r2", `${Date.now()} grant`);
        return { ok: true as const, value: { outcome: "sent", session: null } };
      });
      await act(async () => void (await controller!.redirect("Skip the shell step")));
      expect(declines()).toEqual([["r1", "decline"]]);
      expect(sends()).toEqual(["queue"]);
    });

    it("leaves a card that waits under the owner's own Allow, and queues behind it", async () => {
      setChat(waitingOn([card("r1"), card("r2", { requestKind: "file-change" })]));
      heldNotes.set("r2", { kind: "waiting", command: null, threadId: null });
      try {
        await act(async () => void (await controller!.redirect("Skip the shell step")));
        expect(declines()).toEqual([["r1", "decline"]]);
        expect(sends()).toEqual(["queue"]);
      } finally {
        heldNotes.clear();
      }
    });

    it("a question in the dock keeps the queue: nothing is denied", async () => {
      setChat(waitingOn([card("r1")], { pending: { approvals: [card("r1")] as never, questions: [{ requestId: "q1", createdAt: "", questions: [], dismissible: false, nativeId: null, runId: "run-1", live: true }] } }));
      await act(async () => void (await controller!.redirect("Use the blue one")));
      expect(declines()).toEqual([]);
      expect(sends()).toEqual(["queue"]);
    });

    it("leaves a card an edit grant claimed (here or in another tab) and queues behind it", async () => {
      setChat(waitingOn([card("r1"), card("r2", { requestKind: "file-change" })]));
      localStorage.setItem("openbots.approvalClaim.env-1:r2", `${Date.now()} grant`);
      await act(async () => void (await controller!.redirect("Skip the shell step")));
      expect(declines()).toEqual([["r1", "decline"]]);
      expect(sends()).toEqual(["queue"]);
    });

    it("a steer T3 refuses after the Deny goes to the queue (the existing fallback)", async () => {
      setChat(waitingOn([card("r1")]));
      runCommand.mockResolvedValueOnce({ ok: true as const, value: { outcome: "sent", session: null } }).mockResolvedValueOnce({ ok: false, error: "The run is not ready to be steered", cause: { _tag: "OrchestrationV2DispatchCommandError" } } as never);
      let sent: boolean | null = null;
      await act(async () => void (sent = await controller!.redirect("Stop that")));
      expect(sends()).toEqual(["steer", "queue"]);
      expect(sent).toBe(true);
    });

    it("counts what a send would deny for the composer's hint", async () => {
      setChat(waitingOn([card("r1"), card("gone", { live: false })]));
      for (const frame of frames.splice(0)) await act(async () => frame(performance.now()));
      expect(controller!.redirectable).toBe(1);
    });
  });
});

// A failed new message's words survive a reload, as words in the field, never sent by themselves.
describe("marking the chat read", () => {
  let root: ReturnType<typeof createRoot> | null = null;
  const summary = { id: "thread-1", updatedAt: "2026-10-15T10:00:00.000Z", latestRunCompletedAt: "2026-10-15T10:00:00.000Z" };
  const mark = Atom.make<string | null | undefined>(undefined);
  beforeEach(() => {
    runCommand.mockReset();
    runCommand.mockResolvedValue({ ok: true, value: undefined });
    chatAtom.current = Atom.make<ThreadChatView | null>(idle);
    shellRow.summary = Atom.make(summary);
    shellRow.mark = mark;
    appAtomRegistry.set(mark, undefined);
  });
  afterEach(async () => {
    if (root) await act(async () => root!.unmount());
    root = null;
    shellRow.summary = null;
    shellRow.mark = null;
    vi.useRealTimers();
  });
  const marks = () => runCommand.mock.calls.filter(([command]) => command === commands.markVisited);

  it("waits for the server's own mark (a live shell): a mark sent from the cache could come back and take the New line away", async () => {
    vi.useFakeTimers();
    function Probe() {
      useChat("env-1" as never, "thread-1" as never);
      return null;
    }
    root = createRoot(document.createElement("div"));
    // The chat is loaded and the shell row is there, but only from this browser's cache.
    await act(async () => root!.render(createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(Probe))));
    await act(async () => void vi.runOnlyPendingTimers());
    expect(marks()).toEqual([]);
    // The live shell says when you last looked: now this visit marks it, with the row's own time.
    await act(async () => appAtomRegistry.set(mark, "2026-10-15T09:00:00.000Z"));
    await act(async () => void vi.runOnlyPendingTimers());
    expect(marks()).toEqual([[commands.markVisited, { environmentId: "env-1", threadId: "thread-1", visitedAt: "2026-10-15T10:00:00.000Z" }]]);
  });
});

describe("a failed message's words after a reload", () => {
  let controller: ReturnType<typeof useChat> | null = null;
  let frames: Array<FrameRequestCallback> = [];
  let root: ReturnType<typeof createRoot> | null = null;
  const givenBack: Array<string> = [];
  const offline = { ok: false, error: "Offline", cause: { _tag: "EnvironmentRpcUnavailableError" } } as never;
  const diskFull = { ok: false, error: "Your computer's disk is full, so this wasn't saved.", cause: { _tag: "OrchestrationV2DispatchCommandError" } } as never;
  const lost = { ok: false, error: "Request timed out", cause: { _tag: "RpcClientError" } } as never;
  const loading = { ...idle, sync: { status: "loading", error: null } };
  const withMessage = (messageId: string): ThreadChatView => ({
    ...idle,
    items: [{ kind: "user", id: "item-1", messageId, text: "Plan the offsite", attachments: [], runId: null, status: "completed" } as never],
  });

  const flush = () => act(async () => frames.splice(0).forEach((frame) => frame(0)));
  /** This page opens the chat (first load, or a reload: a new page, nothing in memory). */
  const open = async (chat: ThreadChatView = idle) => {
    if (root) await act(async () => root!.unmount());
    appAtomRegistry.set(chatAtom.current as never, chat);
    function Probe() {
      controller = useChat("env-1" as never, "thread-1" as never, { giveBack: (text) => givenBack.push(text) });
      return null;
    }
    root = createRoot(document.createElement("div"));
    await act(async () => root!.render(createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(Probe))));
  };
  const failNew = async (failure: unknown, text = "Plan the offsite") => {
    runCommand.mockResolvedValueOnce(failure as never);
    await act(async () => void (await controller!.send(text)));
    await flush();
    const row = controller!.rows.find((candidate) => candidate.kind === "user" && candidate.local === "failed") as Extract<BotFeedRow, { kind: "user" }>;
    expect(row).toBeDefined();
    return row;
  };

  beforeEach(async () => {
    runCommand.mockReset();
    runCommand.mockResolvedValue({ ok: true, value: undefined });
    sessionStorage.clear();
    givenBack.length = 0;
    chatAtom.current = Atom.make<ThreadChatView | null>(idle);
    frames = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
    await open();
  });
  afterEach(async () => {
    if (root) await act(async () => root!.unmount());
    root = null;
    vi.restoreAllMocks();
  });

  it("a send the computer couldn't save (disk full, or unreachable) comes back to the field, once", async () => {
    await failNew(diskFull);
    await failNew(offline, "And book a room");
    // This page shows the failed bubbles with Retry: no second copy in the field.
    expect(givenBack).toEqual([]);
    await open({ ...idle, sync: { status: "reconnecting", error: null } });
    // Neither reached the server: back at once, even before the chat is live (the computer may still be away).
    expect(givenBack).toEqual(["Plan the offsite\nAnd book a room"]);
    await open();
    expect(givenBack).toHaveLength(1);
  });

  it("while this page still shows the failed bubble, the computer coming back gives nothing to the field (Retry and the field would send it twice)", async () => {
    const row = await failNew(offline);
    // The connection drops and returns under the open page: the same look runs again each time.
    await act(async () => appAtomRegistry.set(chatAtom.current as never, { ...idle, sync: { status: "reconnecting", error: null } }));
    await flush();
    await act(async () => appAtomRegistry.set(chatAtom.current as never, idle));
    await flush();
    expect(givenBack).toEqual([]);
    expect(controller!.rows.some((candidate) => candidate.kind === "user" && candidate.local === "failed" && candidate.messageId === row.messageId)).toBe(true);
    // The words are still held for a page that no longer shows the bubble: a reload brings them back, once.
    await open();
    expect(givenBack).toEqual(["Plan the offsite"]);
  });

  it("not after a Retry that worked, nor after Delete, nor once the server's copy arrived", async () => {
    const retried = await failNew(offline);
    await act(async () => controller!.retryLocal(retried.messageId));
    await flush();
    const deleted = await failNew(offline, "Delete me");
    await act(async () => controller!.discardLocal(deleted.messageId));
    const echoed = await failNew(offline, "Echoed");
    await act(async () => appAtomRegistry.set(chatAtom.current as never, withMessage(echoed.messageId)));
    await flush();
    await open();
    expect(givenBack).toEqual([]);
  });

  it("one that may have reached the Bot comes back only once the live chat shows it isn't there", async () => {
    const maybe = await failNew(lost);
    await open(loading);
    expect(givenBack).toEqual([]);
    await act(async () => appAtomRegistry.set(chatAtom.current as never, idle));
    await flush();
    expect(givenBack).toEqual(["Plan the offsite"]);
    // And never if the chat has it: it was sent.
    givenBack.length = 0;
    const taken = await failNew(lost, "Taken");
    await open(loading);
    await act(async () => appAtomRegistry.set(chatAtom.current as never, withMessage(taken.messageId)));
    await flush();
    await open();
    expect(givenBack).toEqual([]);
    expect(maybe.messageId).not.toBe(taken.messageId);
  });

  it("a reload while its Retry is on its way waits for the live chat too", async () => {
    const row = await failNew(offline);
    runCommand.mockImplementationOnce(() => new Promise(() => undefined) as never);
    await act(async () => controller!.retryLocal(row.messageId));
    await open(loading);
    expect(givenBack).toEqual([]);
    await act(async () => appAtomRegistry.set(chatAtom.current as never, withMessage(row.messageId)));
    await flush();
    expect(givenBack).toEqual([]);
  });

  it("a reload while a new message is on its way brings its words back, unless the chat has it", async () => {
    runCommand.mockImplementationOnce(() => new Promise(() => undefined) as never);
    await act(async () => void controller!.send("Plan the offsite"));
    const { messageId } = runCommand.mock.calls.at(-1)![1] as { messageId: string };
    // This page still sends it: another look at the chat (a switch of Bots and back) gives nothing to the field.
    await open();
    expect(givenBack).toEqual([]);
    // A new page: nothing in memory.
    forgetOnTheirWay();
    await open(loading);
    expect(givenBack).toEqual([]);
    await act(async () => appAtomRegistry.set(chatAtom.current as never, idle));
    await flush();
    expect(givenBack).toEqual(["Plan the offsite"]);
    // One the chat has by then was sent.
    sessionStorage.clear();
    givenBack.length = 0;
    runCommand.mockImplementationOnce(() => new Promise(() => undefined) as never);
    await act(async () => void controller!.send("Plan the offsite"));
    const second = runCommand.mock.calls.at(-1)![1] as { messageId: string };
    expect(second.messageId).not.toBe(messageId);
    forgetOnTheirWay();
    await open(withMessage(second.messageId));
    expect(givenBack).toEqual([]);
  });

  it("a message that was sent leaves nothing behind for a reload", async () => {
    await act(async () => void (await controller!.send("Plan the offsite")));
    forgetOnTheirWay();
    await open();
    expect(givenBack).toEqual([]);
  });

  it("a steer or queue that failed isn't held: the composer gave its words back already", async () => {
    appAtomRegistry.set(chatAtom.current as never, working("run-1"));
    runCommand.mockResolvedValueOnce(offline);
    await act(async () => void (await controller!.send("Also check Porto")));
    await open();
    expect(givenBack).toEqual([]);
  });
});

describe("a Codex Bot's message", () => {
  it("is checked after the wait for the first connection: what stops the Bot by then stops the message", async () => {
    runCommand.mockReset();
    toast.mockClear();
    chatAtom.current = Atom.make<ThreadChatView | null>({ ...idle, model: { instanceId: "codex-bots", model: "gpt" } });
    let controller: ReturnType<typeof useChat> | null = null;
    let blocker: unknown = null;
    function Probe() {
      controller = useChat("env-1" as never, "thread-1" as never, { isBot: true, codexRunBlocker: blocker as never });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    const render = () => act(async () => root.render(createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(Probe))));
    await render();
    let connected: () => void = () => undefined;
    runCommand.mockImplementation(((command: { label: string }) => (command.label === "first-connection" ? new Promise((resolve) => void (connected = () => resolve({ ok: true, value: undefined }))) : Promise.resolve({ ok: true, value: undefined }))) as never);
    let sent: Promise<boolean> | null = null;
    await act(async () => void (sent = controller!.send("Plan the offsite")));
    blocker = { checkId: "codex-sandbox", title: "t", message: "no sandbox", action: null, since: null };
    await render();
    connected();
    await act(async () => void (await sent));
    expect(await sent).toBe(false);
    expect(toast).toHaveBeenCalledWith({ type: "error", title: "Not sent: no sandbox" });
    expect(runCommand).not.toHaveBeenCalledWith(commands.send, expect.anything());
    await act(async () => root.unmount());
  });
});

describe("a chat left open over midnight", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("its \"Today 11:00 PM\" stamp says \"Yesterday\" once the day changes, without a reload", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(2026, 11, 14, 23, 59, 30));
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 0);
    const at = new Date(2026, 11, 14, 23, 0).toISOString();
    chatAtom.current = Atom.make<ThreadChatView | null>({ ...idle, items: [{ kind: "user", id: "item-1", messageId: "m1", text: "Plan the offsite", attachments: [], runId: null, status: "completed", createdAt: at, updatedAt: at } as never] });
    let controller: ReturnType<typeof useChat> | null = null;
    function Probe() {
      controller = useChat("env-1" as never, "thread-1" as never);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(Probe))));
    const caption = () => (controller!.rows.find((row) => row.kind === "caption") as { text: string } | undefined)?.text;
    expect(caption()).toMatch(/^Today /);
    await act(async () => void vi.advanceTimersByTime(60_000));
    expect(caption()).toMatch(/^Yesterday /);
    await act(async () => root.unmount());
  });
});
