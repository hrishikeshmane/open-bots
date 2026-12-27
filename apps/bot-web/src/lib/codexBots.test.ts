import { describe, expect, it, vi } from "vite-plus/test";

const { launcher } = vi.hoisted(() => ({ launcher: { current: null as unknown } }));
vi.mock("../connection/control", () => ({ launcherControlClient: () => launcher.current }));
vi.mock("../connection/client", () => ({ t3: { routines: { runNow: { label: "run-now" } }, servers: { firstConnection: { label: "first-connection" } } } }));
vi.mock("./commands", () => ({ runCommand: vi.fn() }));

const { codexSendRefusal, refreshCodexBots, runRoutineNowChecked } = await import("./codexBots");
const { runCommand } = await import("./commands");

describe("Run now on a routine whose own model this host lacks (QA-2 B3 review)", () => {
  const models = { restricted: true, available: ["claude-haiku-5-5"], source: "modelOverrides" };
  const input = (model: string) => ({ environmentId: "env-1" as never, id: "task-1", model: { instanceId: "claude-bots", model }, slug: "chief", models });
  it("starts nothing and says why: Claude would quietly use its own default", async () => {
    vi.mocked(runCommand).mockClear();
    const refused = await runRoutineNowChecked(input("claude-opus-4-1"));
    expect(refused).toEqual({ ok: false, error: expect.stringContaining("claude-opus-4-1 isn't available on this computer") });
    expect(runCommand).not.toHaveBeenCalled();
  });
  it("starts it once however often it is pressed while the first press is on its way", async () => {
    vi.mocked(runCommand).mockClear();
    let answer: (result: unknown) => void = () => undefined;
    vi.mocked(runCommand).mockImplementationOnce(() => new Promise((resolve) => void (answer = resolve)) as never);
    const presses = [runRoutineNowChecked(input("claude-haiku-5-5")), runRoutineNowChecked(input("claude-haiku-5-5"))];
    await Promise.resolve();
    answer({ ok: true, value: undefined });
    expect(await Promise.all(presses)).toEqual([{ ok: true }, { ok: true }]);
    expect(runCommand).toHaveBeenCalledTimes(1);
    vi.mocked(runCommand).mockResolvedValue({ ok: true, value: undefined } as never);
    await runRoutineNowChecked(input("claude-haiku-5-5"));
    expect(runCommand).toHaveBeenCalledTimes(2);
    vi.mocked(runCommand).mockClear();
  });
  it("runs one on a model that works here (or when the host's models aren't known)", async () => {
    vi.mocked(runCommand).mockResolvedValue({ ok: true, value: undefined } as never);
    expect(await runRoutineNowChecked(input("claude-haiku-5-5"))).toEqual({ ok: true });
    expect(await runRoutineNowChecked({ ...input("claude-opus-4-1"), models: null })).toEqual({ ok: true });
    expect(runCommand).toHaveBeenCalledTimes(2);
  });
});

describe("Run now on a Codex Bot's routine", () => {
  it("looks into the folder after the wait for the first connection, not before", async () => {
    const order: Array<string> = [];
    launcher.current = { codexFolderCheck: async () => (order.push("folder"), { ok: true, value: { names: [] } }) };
    vi.mocked(runCommand).mockImplementation((async (command: { label: string }) => (order.push(command.label), { ok: true, value: undefined })) as never);
    await runRoutineNowChecked({ environmentId: "env-1" as never, id: "task-1", model: { instanceId: "codex-bots", model: "gpt" }, slug: "chief" });
    expect(order).toEqual(["first-connection", "folder", "run-now"]);
    launcher.current = null;
  });
});

describe("Re-check", () => {
  it("looks for the person's own sign-in when the Bots have none, and only then", async () => {
    const calls: Array<string> = [];
    const info = { configPresent: true, sandbox: { available: true }, authFilePresent: false };
    launcher.current = { codexBots: async () => (calls.push("read"), { ok: true, value: { ...info } }), ensureCodexBots: async () => (calls.push("ensure"), { ok: true }) };
    await refreshCodexBots();
    await refreshCodexBots();
    expect(calls).toEqual(["read", "read"]);
    info.authFilePresent = true;
    await refreshCodexBots({ retrySandbox: true });
    await refreshCodexBots({ retrySandbox: true });
    expect(calls.slice(2)).toEqual(["ensure", "read", "read"]);
    launcher.current = null;
  });
});

const blocker = (checkId: string) => ({ checkId, title: "t", message: `${checkId} message`, action: null, since: null });

describe("codexSendRefusal (Fable round 2)", () => {
  it("refuses a Codex Bot's send while T3's codex-bots entry drifted or the sandbox is gone", () => {
    expect(codexSendRefusal(blocker("codex-bots-instance"))).toBe("Not sent: codex-bots-instance message");
    expect(codexSendRefusal(blocker("codex-sandbox"))).toBe("Not sent: codex-sandbox message");
    expect(codexSendRefusal({ ...blocker("codex-sandbox"), alone: "Codex can't start. See Settings." })).toBe("Not sent: Codex can't start. See Settings.");
  });
  it("leaves a missing login to T3, and sends with no blocker", () => {
    expect(codexSendRefusal(blocker("codex-bots-login"))).toBeNull();
    expect(codexSendRefusal(null)).toBeNull();
  });
});

describe("Codex Bots names and copy shared with bot-kit (FI-04, FI-10)", () => {
  it("uses the adapter's instance id", async () => {
    const { CODEX_BOTS_INSTANCE_ID: kitId } = await import("@open-bots/bot-kit/control");
    const { CODEX_BOTS_INSTANCE_ID: adapterId } = await import("@open-bots/t3-adapter");
    expect(kitId).toBe(adapterId);
  });
});
