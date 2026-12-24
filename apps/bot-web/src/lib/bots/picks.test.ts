/** The panel's saves: over the Bot as it is known when the save begins, on its own computer, read again after. */
import type { BotRecord } from "@open-bots/bot-kit/bots";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const world = vi.hoisted(() => ({
  known: null as { environmentId: string; record: { stateRevision: string } } | null,
  write: vi.fn(async (): Promise<{ ok: true; value: undefined }> => ({ ok: true, value: undefined })),
  refresh: vi.fn(async () => undefined),
}));
vi.mock("./directory", () => ({ lastBotRecord: () => world.known, refreshBotDirectory: world.refresh }));
vi.mock("./lifecycle", () => ({ modelOf: () => null, switchBotModel: world.write, setFallbackBySlug: world.write }));

const { pickModel } = await import("./picks");
const { forgetPicks } = await import("./pickHolds");
const { NOT_ON_COMPUTER } = await import("./lifecycleCore");
const known = (stateRevision: string, environmentId = "env") => ({ environmentId, record: { slug: "ana", stateRevision, state: null, project: null } as unknown as BotRecord as never });
const pick = () => pickModel({ environmentId: "env" as never, control: {} as never, slug: "ana", model: { instanceId: "one", model: "new" }, driver: null });

beforeEach(() => {
  world.write.mockClear();
  world.refresh.mockClear();
  world.known = known("r1");
});
afterEach(forgetPicks);

describe("a pick's save", () => {
  it("writes nothing on another computer's Bot of the same name", async () => {
    world.known = known("r1", "env-2");
    expect(await pick()).toEqual({ ok: false, error: NOT_ON_COMPUTER });
    expect(world.write).not.toHaveBeenCalled();
  });

  it("reads the Bot again when the last listing was older than the save, and only then", async () => {
    await pick();
    expect(world.refresh).toHaveBeenCalledTimes(1);
    world.refresh.mockClear();
    world.write.mockImplementationOnce(async () => ((world.known = known("r2")), { ok: true, value: undefined }));
    await pick();
    expect(world.refresh).not.toHaveBeenCalled();
  });
});
