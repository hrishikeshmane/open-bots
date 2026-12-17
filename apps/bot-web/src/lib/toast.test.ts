import { NOT_CONNECTED_ERROR } from "@open-bots/t3-adapter";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const added = vi.hoisted(() => [] as Array<{ title?: unknown; description?: unknown }>);
vi.mock("@open-bots/bot-ui/components/toast", () => ({ toastManager: { add: (options: { title?: unknown; description?: unknown }) => (added.push(options), "id"), close: () => {} } }));

const { toast } = await import("./toast");
const { publishReachCause } = await import("./reach");

afterEach(() => {
  added.length = 0;
  publishReachCause(null);
});

describe("a toast for a command tried while OpenBots can't be reached", () => {
  it("says the cause the page's notice says, in its title or its second line", () => {
    publishReachCause("OpenBots isn't running on this computer");
    toast({ type: "error", title: "Couldn't hide it", description: NOT_CONNECTED_ERROR });
    toast({ type: "error", title: `Couldn't send it now: ${NOT_CONNECTED_ERROR}` });
    expect(added.map(({ title, description }) => [title, description])).toEqual([
      ["Couldn't hide it", "OpenBots isn't running on this computer."],
      ["Couldn't send it now: OpenBots isn't running on this computer.", undefined],
    ]);
  });

  it("keeps the words as they are while the page reaches OpenBots", () => {
    toast({ type: "error", title: "Couldn't hide it", description: NOT_CONNECTED_ERROR });
    expect(added[0]).toMatchObject({ title: "Couldn't hide it", description: NOT_CONNECTED_ERROR });
  });
});
