// @vitest-environment jsdom
/**
 * The status slot above the composer: an entry that goes leaves a copy out of reach while it
 * fades, then nothing; the slot is gone once nothing shows and nothing is leaving.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { StatusSlot, type StatusEntry } from "./StatusSlot";

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const entry = (id: string, text: string): StatusEntry => ({ id, node: createElement("p", { "data-testid": id }, text) });

describe("StatusSlot", () => {
  it("keeps what left as an inert, hidden copy for its exit, then removes it", async () => {
    vi.useFakeTimers();
    try {
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      await act(async () => root!.render(createElement(StatusSlot, { entries: [entry("edit-grant", "Edits allowed this session")] })));
      expect(host.querySelector("[data-status=edit-grant]")?.textContent).toBe("Edits allowed this session");

      await act(async () => root!.render(createElement(StatusSlot, { entries: [] })));
      const leaving = host.querySelector<HTMLElement>("[data-testid=status-slot-leaving]")!;
      expect(leaving.textContent).toBe("Edits allowed this session");
      expect(leaving.hasAttribute("inert")).toBe(true);
      expect(leaving.getAttribute("aria-hidden")).toBe("true");
      expect(host.querySelector("[data-status=edit-grant]")).toBeNull();

      await act(async () => vi.advanceTimersByTime(200));
      expect(host.querySelector("[data-testid=status-slot]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("an entry that replaces another shows at once while the old one leaves", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(createElement(StatusSlot, { entries: [entry("card-link", "That card was answered")] })));
    await act(async () => root!.render(createElement(StatusSlot, { entries: [entry("queue", "1 message waits")] })));
    expect(host.querySelector("[data-status=queue]")?.textContent).toBe("1 message waits");
    expect(host.querySelector("[data-testid=status-slot-leaving]")?.textContent).toBe("That card was answered");
  });
});
