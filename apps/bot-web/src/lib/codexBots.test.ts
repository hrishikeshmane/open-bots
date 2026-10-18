import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../connection/control", () => ({ launcherControlClient: () => null }));
vi.mock("../connection/client", () => ({ t3: { routines: { runNow: { label: "run-now" } } } }));
vi.mock("./commands", () => ({ runCommand: vi.fn() }));

const { codexSendRefusal, runRoutineNowChecked } = await import("./codexBots");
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
  it("runs one on a model that works here (or when the host's models aren't known)", async () => {
    vi.mocked(runCommand).mockResolvedValue({ ok: true, value: undefined } as never);
    expect(await runRoutineNowChecked(input("claude-haiku-5-5"))).toEqual({ ok: true });
    expect(await runRoutineNowChecked({ ...input("claude-opus-4-1"), models: null })).toEqual({ ok: true });
    expect(runCommand).toHaveBeenCalledTimes(2);
  });
});

const blocker = (checkId: string) => ({ checkId, title: "t", message: `${checkId} message`, action: null, since: null });

describe("codexSendRefusal (Fable round 2)", () => {
  it("refuses a Codex Bot's send while T3's codex-bots entry drifted or the sandbox is gone", () => {
    expect(codexSendRefusal(blocker("codex-bots-instance"))).toBe("Not sent: codex-bots-instance message");
    expect(codexSendRefusal(blocker("codex-sandbox"))).toBe("Not sent: codex-sandbox message");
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
