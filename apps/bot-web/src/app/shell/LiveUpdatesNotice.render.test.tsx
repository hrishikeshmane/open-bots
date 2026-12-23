// @vitest-environment jsdom
/** The one line a tab says when it isn't live, and the mark that keeps what may be old from being drawn. */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state: { catchingUp: "now" | "late" | null; trouble: "tabs" | "stuck" | null } = { catchingUp: null, trouble: null };
vi.mock("../../connection/launcherEvents", () => ({ useCatchingUp: () => state.catchingUp, useStreamTrouble: () => state.trouble }));
let cause: string | null = null;
vi.mock("../../lib/reach", () => ({ useReachCause: () => cause }));
const { CatchingUpMark, LiveUpdatesNotice } = await import("./LiveUpdatesNotice");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const draw = (next: Partial<typeof state>) => {
  Object.assign(state, next);
  act(() => root.render(createElement("div", {}, createElement(CatchingUpMark), createElement(LiveUpdatesNotice))));
};
const line = () => document.querySelector("[data-testid=live-updates-notice]");
beforeEach(() => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  draw({ catchingUp: null, trouble: null });
});
afterEach(() => act(() => root.unmount()));

describe("the live updates notice", () => {
  it("says nothing while all is well, and what to do when this tab has no place or can't get through", () => {
    expect(line()).toBeNull();
    draw({ trouble: "tabs" });
    expect(line()?.textContent).toBe("Some updates come late in this tab: too many OpenBots tabs are in view. Close or hide one, and this one catches up by itself.");
    expect(line()?.getAttribute("role")).toBe("status");
    draw({ trouble: "stuck" });
    expect(line()?.textContent).toBe("Some updates can't reach this tab. OpenBots tabs that were open before the last update may be in the way: close or reload them.");
    draw({ trouble: null });
    expect(line()).toBeNull();
  });

  it("leaves the word to the page's own notice when the page reaches less than that", () => {
    cause = "This page can't reach all of OpenBots";
    draw({ trouble: "stuck" });
    expect(line()).toBeNull();
    cause = null;
  });
});

describe("the catching up mark", () => {
  it("is on the page's root while the tab catches up, and goes with it", () => {
    const mark = () => document.documentElement.getAttribute("data-catching-up");
    expect(mark()).toBeNull();
    draw({ catchingUp: "now" });
    expect(mark()).toBe("now");
    draw({ catchingUp: "late" });
    expect(mark()).toBe("late");
    draw({ catchingUp: null });
    expect(mark()).toBeNull();
  });

  it("the stylesheet draws nothing the launcher fed while it is \"now\", and lets nothing there be pressed", () => {
    const css = readFileSync(path.join(import.meta.dirname, "../../styles/index.css"), "utf8");
    const rule = /:root\[data-catching-up="now"\] \[data-launcher-fed\] \{([^}]*)\}/u.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/opacity: 0 !important/u);
    expect(rule).toMatch(/pointer-events: none !important/u);
  });
});
