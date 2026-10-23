// @vitest-environment jsdom
/** `useSessionState` (QA M2 P3-6, review r2): one opening's state; a late write from an earlier opening leaves the current one alone. */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../connection/control", () => ({ launcherControlClient: () => null, useLauncherControl: () => null }));
vi.mock("../../lib/bots", () => ({ useBotDirectory: () => ({ records: [] }), primarySlugOf: () => null }));

const { useSessionState } = await import("./ConnectShell");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

describe("useSessionState", () => {
  it("keeps a value through one opening, starts the next fresh, and ignores a late write from the earlier one", () => {
    const seen: { value: string; set: ((next: string) => void) | null } = { value: "", set: null };
    function Probe(props: { readonly session: number }) {
      const [value, set] = useSessionState(props.session, "fresh");
      seen.value = value;
      seen.set = set;
      return null;
    }
    const host = document.createElement("div");
    root = createRoot(host);
    act(() => root!.render(createElement(Probe, { session: 1 })));
    const first = seen.set!;
    act(() => first("typed in the first"));
    expect(seen.value).toBe("typed in the first");
    act(() => root!.render(createElement(Probe, { session: 2 })));
    expect(seen.value).toBe("fresh");
    act(() => seen.set!("typed in the second"));
    // The first opening's answer comes in late.
    act(() => first("late"));
    expect(seen.value).toBe("typed in the second");
  });
});
