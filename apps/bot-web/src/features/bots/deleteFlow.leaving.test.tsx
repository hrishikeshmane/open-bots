// @vitest-environment jsdom
/** While a Bot's delete runs, the pages that land somewhere already count it gone; a failed delete brings it back. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vite-plus/test";

import type { ActionResult, DeleteReport } from "../../lib/bots";
import { finishDelete, useLeavingBots } from "./deleteFlow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Bots being deleted", () => {
  it("count as leaving until the delete ends, done or failed", async () => {
    const seen: Array<string> = [];
    const Reader = () => {
      seen.push([...useLeavingBots()].join(","));
      return null;
    };
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Reader />));
    let finish!: (result: ActionResult<DeleteReport>) => void;
    let running!: Promise<void>;
    await act(async () => {
      running = finishDelete({ name: "Ana", slug: "ana", remove: () => new Promise((resolve) => (finish = resolve)), notify: () => {} });
    });
    expect(seen.at(-1)).toBe("ana");
    await act(async () => {
      finish({ ok: false, error: "the server said no" });
      await running;
    });
    expect(seen.at(-1)).toBe("");
    act(() => root.unmount());
  });
});
