// @vitest-environment jsdom
/**
 * The chat's commands decide from the registry's view, not the committed one: streamed frames
 * commit as transitions, so a run that started a frame ago may not be rendered yet (perf nits).
 */
import { RegistryContext } from "@effect/atom-react";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import type { ThreadChatView } from "@open-bots/t3-adapter";
import { Atom } from "effect/reactivity";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { chatAtom, commands, runCommand, toast } = vi.hoisted(() => {
  const commands = {
    send: { label: "send" },
    interrupt: { label: "interrupt" },
    steerQueued: { label: "steer-queued" },
    respondToApproval: { label: "respond" },
    closeLeftOpen: { label: "close-left-open" },
  };
  return {
    chatAtom: { current: null as unknown },
    commands,
    runCommand: vi.fn(async (_command: unknown, _input: unknown) => ({ ok: true as const, value: undefined as unknown })),
    toast: vi.fn(),
  };
});

vi.mock("../../connection/client", async () => {
  const { Atom: A } = await import("effect/reactivity");
  const none = A.make(null);
  const routines = A.make({ status: "ready", routines: [], error: null });
  const noneAllowed = {};
  return { t3: { thread: { ...commands, chatAtom: () => chatAtom.current, summaryAtom: () => none, folderAtom: () => none, editGrants: { subscribe: () => () => undefined, peek: () => null, autoAllowed: () => noneAllowed, revoke: () => false } }, routines: { listAtom: () => routines }, servers: { infoAtom: () => none } } };
});
vi.mock("../../lib/commands", () => ({ runCommand }));
vi.mock("../../lib/toast", () => ({ toast }));

const { appAtomRegistry } = await import("../../lib/atomRegistry");
const { useChat } = await import("./useChat");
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
});
