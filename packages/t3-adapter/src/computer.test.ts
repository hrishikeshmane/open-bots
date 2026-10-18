import { describe, expect, it } from "vite-plus/test";

import { toComputerTab } from "./computer.ts";

describe("computer tabs (T3 preview sessions)", () => {
  const base = { threadId: "t1", tabId: "tab-1", canGoBack: false, canGoForward: false, updatedAt: "2026-10-14T14:41:00.000Z" };

  it("maps a server tab an agent opened and is loading", () => {
    const tab = toComputerTab({ ...base, navStatus: { _tag: "Loading", url: "https://portal.northwind.co/", title: "Northwind" }, runtime: "server", automationOwner: "session-1", reveal: true } as never);
    expect(tab).toEqual({
      tabId: "tab-1",
      url: "https://portal.northwind.co/",
      title: "Northwind",
      state: "loading",
      failure: null,
      runtime: "server",
      agentOwned: true,
      revealed: true,
      updatedAt: "2026-10-14T14:41:00.000Z",
    });
  });

  it("maps idle, loaded and failed tabs; a missing runtime is a desktop tab", () => {
    expect(toComputerTab({ ...base, navStatus: { _tag: "Idle" } } as never)).toMatchObject({ state: "idle", url: null, title: null, runtime: "desktop", agentOwned: false });
    expect(toComputerTab({ ...base, navStatus: { _tag: "Success", url: "https://a.test/", title: " " } } as never)).toMatchObject({ state: "loaded", title: null });
    expect(toComputerTab({ ...base, navStatus: { _tag: "LoadFailed", url: "https://a.test/", title: "", code: -105, description: "Name not resolved" } } as never)).toMatchObject({
      state: "failed",
      failure: "Name not resolved",
    });
  });
});
