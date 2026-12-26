// @vitest-environment jsdom
/**
 * A message sent while the Bot's model pick is being saved leaves once it is saved: it runs on the
 * model the pill names. The server starts a message on the model its chat holds when it arrives.
 */
import { RegistryContext } from "@effect/atom-react";
import type { RunBlocker } from "@open-bots/bot-kit/readiness";
import type { ThreadChatView } from "@open-bots/t3-adapter";
import { Atom } from "effect/reactivity";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const world = vi.hoisted(() => ({
  commands: { markVisited: { label: "mark-visited" }, send: { label: "send" }, createChat: { label: "create-chat" }, resumeQueue: { label: "resume-queue" }, respondToApproval: { label: "respond-to-approval" } },
  chatAtom: { current: null as unknown },
  runCommand: vi.fn(async (_command: unknown, _input: unknown): Promise<unknown> => ({ ok: true, value: { threadId: "side" } })),
  toast: vi.fn(),
  /** The launcher, for the one test that writes to it. */
  control: null as unknown,
  folder: vi.fn(async (_slug: string): Promise<string | null> => null),
  /** Edits the owner allowed that wait for a command to end, by request. */
  heldNotes: new Map<string, unknown>(),
}));
vi.mock("../../connection/client", async () => {
  const { Atom: A } = await import("effect/reactivity");
  const none = A.make(null);
  const unknown = A.make(undefined);
  const routines = A.make({ status: "ready", routines: [], error: null });
  return {
    t3: {
      thread: { ...world.commands, chatAtom: () => world.chatAtom.current, summaryAtom: () => none, visitMarkAtom: () => unknown, folderAtom: () => none, heldEdits: { subscribe: () => () => undefined, version: () => 0, note: (_env: string, _thread: string, requestId: string) => world.heldNotes.get(requestId) ?? null, place: () => undefined, takeBack: () => false } },
      routines: { listAtom: () => routines },
      servers: { infoAtom: () => none, firstConnection: { label: "first-connection" } },
      bots: { createChat: world.commands.createChat },
    },
  };
});
vi.mock("../../lib/commands", () => ({ runCommand: world.runCommand }));
vi.mock("../../lib/toast", () => ({ toast: world.toast }));
vi.mock("../../lib/limits", async (importOriginal) => ({ ...(await importOriginal<object>()), currentBudgetLine: async () => null }));
vi.mock("../../lib/codexBots", async (importOriginal) => ({ ...(await importOriginal<object>()), codexFolderProblem: world.folder }));
vi.mock("../../lib/bots/directory", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  lastBotRecord: () => ({ environmentId: "env-1", record: { slug: "ana", project: { id: "p1", defaultModel: { instanceId: "fake", model: "old" } }, homeThread: { id: "thread-1" }, state: null } }),
  refreshBotDirectory: async () => undefined,
}));
vi.mock("../../connection/control", async (importOriginal) => ({ ...(await importOriginal<object>()), launcherControlClient: () => world.control }));

const { appAtomRegistry } = await import("../../lib/atomRegistry");
const { forgetPicks, holdPick } = await import("../../lib/bots/pickHolds");
const { startBotChat } = await import("../../lib/bots/chats");
const { sendFromDesktop } = await import("../../lib/desktop");
const { useChat } = await import("./useChat");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chat = (instanceId: string): ThreadChatView => ({
  threadId: "thread-1" as never,
  projectId: "p1" as never,
  title: "Chat",
  model: { instanceId, model: "old" },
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
});
let controller: ReturnType<typeof useChat>;
let unmount = async () => {};
let end: (error?: string) => void = () => undefined;
const sends = () => world.runCommand.mock.calls.filter(([command]) => command === world.commands.send).map(([, input]) => input as { text: string; messageId: string });
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));

/** The owner picks a model; its save ends when the test says. */
function pick(instanceId = "fake") {
  const hold = holdPick({
    environmentId: "env-1",
    slug: "ana",
    field: "model",
    value: { instanceId, model: "new" },
    wanted: ["new"],
    save: () => new Promise((resolve) => (end = (error) => resolve(error === undefined ? { ok: true, value: ["old"] } : { ok: false, error }))),
    refresh: async () => undefined,
  });
  void hold.run();
}
async function open(instanceId = "fake", extra: Partial<ThreadChatView> = {}, runBlocker: RunBlocker | null = null) {
  world.chatAtom.current = Atom.make<ThreadChatView | null>({ ...chat(instanceId), ...extra });
  function Probe() {
    controller = useChat("env-1" as never, "thread-1" as never, { isBot: true, botSlug: "ana", runBlocker });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(Probe))));
  unmount = () => act(async () => root.unmount());
}

beforeEach(() => {
  world.runCommand.mockClear();
  world.toast.mockClear();
  world.folder.mockReset().mockResolvedValue(null);
  sessionStorage.clear();
});
afterEach(async () => {
  await unmount();
  forgetPicks();
  world.control = null;
  world.heldNotes.clear();
});

describe("a message to a Claude Bot while the Bots' safety settings are missing", () => {
  const missing: RunBlocker = { checkId: "bots-instance", title: "Bots setup", message: "Bots setup: x.", action: "ensure-bots", since: null };
  /** The launcher: its report, and what else a Claude Bot's chat asks it for. */
  const launcher = (report: object) => ({ botsProvider: vi.fn(async () => report), rules: { list: async () => ({ ok: false, error: "none" }), uses: async () => ({ ok: false, error: "none" }) }, proactive: async () => ({ ok: false, error: "none" }) });
  const says = (settingsPresent: boolean) => launcher({ ok: true, value: { configDir: "/s/claude-bots", settingsPresent } });

  it("isn't sent: the words stay in the composer, and it says what to do", async () => {
    world.control = says(false);
    await open("claude-bots", {}, missing);
    let sent: boolean | null = null;
    await act(async () => void (sent = await controller.send("hello")));
    expect([sent, sends(), controller.rows.filter((row) => row.kind === "user")]).toEqual([false, [], []]);
    expect(world.toast).toHaveBeenCalledWith({ type: "error", title: expect.stringMatching(/^Not sent: your Bots' safety settings are missing\..*Set up/) });
  });

  it("is sent when the launcher says they are there by now, when it can't be asked, and to a Bot elsewhere", async () => {
    for (const [control, instanceId] of [[says(true), "claude-bots"], [launcher({ ok: false, error: "down" }), "claude-bots"], [null, "claude-bots"], [says(false), "fake"]] as const) {
      world.control = control;
      await open(instanceId, {}, missing);
      await act(async () => void (await controller.send("hello")));
      await unmount();
    }
    expect(sends()).toHaveLength(4);
  });

  it("a late answer, or none, is never read as missing: the message leaves after 3 seconds, with the answer 6, 10 or 20 seconds away", async () => {
    await open("claude-bots", {}, missing);
    vi.useFakeTimers();
    try {
      for (const [index, late] of [6_000, 10_000, 20_000, Infinity].entries()) {
        const control = says(false);
        const answer = control.botsProvider.getMockImplementation()!;
        control.botsProvider.mockImplementation(() => new Promise((resolve) => void (late === Infinity || setTimeout(() => resolve(answer()), late))));
        world.control = control;
        await act(async () => void controller.send(`hello ${late}`));
        await act(async () => vi.advanceTimersByTimeAsync(2_900));
        expect(sends(), `${late}: still asking`).toHaveLength(index);
        await act(async () => vi.advanceTimersByTimeAsync(200));
        expect(sends().map((input) => input.text).at(-1)).toBe(`hello ${late}`);
        await act(async () => vi.advanceTimersByTimeAsync(20_000));
        expect(sends(), `${late}: once`).toHaveLength(index + 1);
      }
      expect(world.toast).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("an answer that isn't a report, or a call that throws, sends", async () => {
    for (const control of [launcher({ ok: true, value: { configDir: "", settingsPresent: false } }), { ...says(false), botsProvider: async () => Promise.reject(new Error("gone")) }]) {
      world.control = control;
      await open("claude-bots", {}, missing);
      await act(async () => void (await controller.send("hello")));
      await unmount();
    }
    expect(sends()).toHaveLength(2);
  });

  it("asks nothing, and waits for nothing, while readiness has nothing to say", async () => {
    const control = says(false);
    world.control = control;
    await open("claude-bots");
    await act(async () => void (await controller.send("hello")));
    expect([sends().length, control.botsProvider.mock.calls.length]).toEqual([1, 0]);
  });
});

describe("a message sent while the Bot's model is being saved", () => {
  it("shows at once and leaves when the pick is saved", async () => {
    await open();
    pick();
    let sent: boolean | null = null;
    await act(async () => void controller.send("hello").then((value) => (sent = value)));
    await settle();
    expect(sends()).toEqual([]);
    expect(controller.sentAt).not.toBeNull();
    await act(async () => end());
    await settle();
    expect(sends().map((input) => input.text)).toEqual(["hello"]);
    expect(sent).toBe(true);
  });

  it("leaves on the old model when the save fails", async () => {
    await open();
    pick();
    await act(async () => void controller.send("hello"));
    await act(async () => end("It broke."));
    await settle();
    expect(sends().map((input) => input.text)).toEqual(["hello"]);
  });

  it("waits for nothing with no pick on its way", async () => {
    await open();
    await act(async () => void (await controller.send("hello")));
    expect(sends()).toHaveLength(1);
  });

  it("is checked for Codex when the pick is Codex, though the chat still names the old model; a Retry waits and is checked too", async () => {
    await open("fake");
    world.folder.mockResolvedValue("its folder holds .codex");
    pick("codex-bots");
    let sent: boolean | null = null;
    await act(async () => void controller.send("hello").then((value) => (sent = value)));
    await act(async () => end());
    await settle();
    expect(world.folder).toHaveBeenCalledWith("ana");
    expect(sends()).toEqual([]);
    expect(sent).toBe(false);
    const failed = controller.rows.find((row) => row.kind === "user") as { messageId: string } | undefined;
    expect(failed).toBeDefined();
    pick("codex-bots");
    await act(async () => controller.retryLocal(failed!.messageId));
    await settle();
    expect(world.folder).toHaveBeenCalledTimes(1);
    await act(async () => end());
    await settle();
    expect(world.folder).toHaveBeenCalledTimes(2);
    expect(sends()).toEqual([]);
    world.folder.mockResolvedValue(null);
    pick("codex-bots");
    await act(async () => controller.retryLocal(failed!.messageId));
    await act(async () => end());
    await settle();
    expect(sends().map((input) => input.messageId)).toEqual([failed!.messageId]);
  });

  it("is checked for Codex when the save off or onto it failed and the chat is on Codex", async () => {
    await open("codex-bots");
    world.folder.mockResolvedValue("its folder holds .codex");
    pick("fake");
    await act(async () => void controller.send("hello"));
    await act(async () => end("It broke."));
    await settle();
    expect(world.folder).toHaveBeenCalledTimes(1);
    expect(sends()).toEqual([]);
  });

  it("isn't held back by Codex when the pick moved the chat off it", async () => {
    await open("codex-bots");
    world.folder.mockResolvedValue("its folder holds .codex");
    pick("fake");
    await act(async () => void controller.send("hello"));
    await act(async () => {
      appAtomRegistry.set(world.chatAtom.current as never, chat("fake") as never);
      end();
    });
    await settle();
    expect(sends()).toHaveLength(1);
  });

  it("messages held in line wait for it too, before they are let go", async () => {
    await open("fake", { queue: { messages: [{ messageId: "m0", text: "earlier" }], held: true, canPromoteToSteer: false } as never });
    pick();
    await act(async () => void controller.send("hello"));
    await settle();
    const resumed = () => world.runCommand.mock.calls.filter(([command]) => command === world.commands.resumeQueue).length;
    expect(resumed()).toBe(0);
    await act(async () => end());
    await settle();
    expect(resumed()).toBe(1);
    expect(sends()).toHaveLength(1);
  });

  it("a redirect while an edit you allowed waits: that card is left alone, the other denied, and the message queues once the pick is saved", async () => {
    const card = (requestId: string, requestKind: string) => ({ requestId, requestKind, createdAt: "2026-10-15T00:00:01.000Z", prompt: null, appName: null, options: null, nativeId: null, providerTurnId: null, runId: "run-1", live: true, providerSessionId: "session-1" });
    await open("fake", {
      runs: [{ id: "run-1", status: "running" }] as never,
      activity: { working: true, workStartedAt: null, runStatus: "running", activeRunId: "run-1", interruptibleRunId: "run-1", lastError: null } as never,
      pending: { approvals: [card("r1", "command"), card("r2", "file-change")] as never, questions: [] },
    });
    world.heldNotes.set("r2", { kind: "waiting", command: null, threadId: null });
    world.runCommand.mockImplementation(async (command) => ({ ok: true, value: command === world.commands.respondToApproval ? { outcome: "sent", session: null } : { threadId: "side" } }));
    pick();
    await act(async () => void controller.redirect("Skip the shell step"));
    await settle();
    const answers = () => world.runCommand.mock.calls.filter(([command]) => command === world.commands.respondToApproval).map(([, input]) => [(input as { requestId: string }).requestId, (input as { decision: string }).decision]);
    expect(answers()).toEqual([["r1", "decline"]]);
    expect(sends()).toEqual([]);
    await act(async () => end());
    await settle();
    expect(answers()).toEqual([["r1", "decline"]]);
    expect(sends()).toEqual([expect.objectContaining({ text: "Skip the shell step", dispatchMode: "queue" })]);
  });

  it("the desktop's quick ask waits too", async () => {
    pick();
    const sent = sendFromDesktop("ana", "hello");
    await settle();
    expect(sends()).toEqual([]);
    end();
    expect(await sent).toEqual({ ok: true });
    expect(sends()).toHaveLength(1);
  });

  it("a new chat starts on the picked model, once it is saved", async () => {
    world.control = { botState: async () => ({ ok: false, status: 404, error: "none" }) };
    pick();
    const started = startBotChat("ana", []);
    await settle();
    expect(world.runCommand).not.toHaveBeenCalled();
    end();
    expect(await started).toEqual({ ok: true, value: { threadId: "side" } });
    expect(world.runCommand).toHaveBeenCalledWith(world.commands.createChat, expect.objectContaining({ model: { instanceId: "fake", model: "new" } }));
  });
});
