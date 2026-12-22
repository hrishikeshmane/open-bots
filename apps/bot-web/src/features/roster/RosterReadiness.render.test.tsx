// @vitest-environment jsdom
/**
 * Whether Bots can run here, atop the roster: with any Bot a computer's "/" opens
 * its chat, so Home's own row reached no one and a red sandbox showed nowhere at rest. The sidebar
 * says it now, as the phone home does; nothing while all is well.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const readiness = vi.hoisted(() => ({ current: { environment: { environmentId: "env-1" } as unknown, health: { state: "connected" }, report: { ready: false, blocked: [{ status: "error" }] } as unknown, probe: { state: "ok" } as { state: string } } }));
vi.mock("../onboarding/useReadiness", () => ({ useReadiness: () => readiness.current }));
const row = vi.hoisted(() => ({ current: { lead: "Finish setting up", next: "Next: Your Bots' commands can't run safely yet" } }));
vi.mock("../onboarding/readinessText", () => ({ setupRowWords: () => row.current }));
vi.mock("@tanstack/react-router", () => ({ Link: (props: { readonly to: string; readonly className?: string; readonly children?: unknown; readonly [key: string]: unknown }) => <a className={props.className} data-testid={props["data-testid"] as string} data-variant={props["data-variant"] as string} href={props.to}>{props.children as never}</a> }));

const { DOUBT_HOLD_MS, RosterReadiness } = await import("./RosterReadiness");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => void vi.useRealTimers());

describe("RosterReadiness", () => {
  it("names a red sandbox atop the computer's sidebar and the phone home, opening setup", () => {
    for (const phone of [false, true]) {
      const html = renderToStaticMarkup(<RosterReadiness phone={phone} />);
      expect(html).toContain('data-testid="roster-readiness"');
      expect(html).toContain(`data-variant="${phone ? "phone" : "sidebar"}"`);
      expect(html).toContain('href="/welcome"');
      expect(html).toContain("Finish setting up");
      expect(html).toContain("Your Bots&#x27; commands can&#x27;t run safely yet");
    }
  });

  it("is 44px tall under a finger in the sidebar too (a phone on its side, a touch tablet), as on the phone", () => {
    expect(renderToStaticMarkup(<RosterReadiness />)).toMatch(/class="[^"]*\btouch:min-h-11\b/);
    expect(renderToStaticMarkup(<RosterReadiness phone />)).toMatch(/class="[^"]*\bmin-h-11\b/);
  });

  it("shows nothing while all is well, or before the server is connected", () => {
    readiness.current = { ...readiness.current, report: { ready: true, blocked: [] } };
    expect(renderToStaticMarkup(<RosterReadiness />)).toBe("");
    readiness.current = { ...readiness.current, report: { ready: false, blocked: [] }, health: { state: "connecting" } };
    expect(renderToStaticMarkup(<RosterReadiness />)).toBe("");
  });

  it("names the lock-down by its own words while every Bot is locked down, opening the same screen", () => {
    readiness.current = { ...readiness.current, report: { ready: false, blocked: [{ status: "error" }] }, health: { state: "connected" } };
    row.current = { lead: "Too many Bots", next: "Delete one" };
    const html = renderToStaticMarkup(<RosterReadiness />);
    expect(html).toContain("Too many Bots");
    expect(html).toContain("Delete one");
    expect(html).not.toContain("Finish setting up");
    expect(html).toContain('href="/welcome"');
  });

  it("says nothing of a computer it may only not have read again yet, until that lasts; a real answer shows at once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    row.current = { lead: "Finish setting up", next: "Next: Connect this browser to your computer" };
    const connected = { environment: { environmentId: "env-1" }, health: { state: "connected" } };
    const silent = { ...connected, report: { ready: false, blocked: [{ id: "control", status: "error" }] }, probe: { state: "unreachable" } };
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const show = async (next: typeof readiness.current) => {
      readiness.current = next;
      await act(async () => root.render(<RosterReadiness />));
      return host.textContent;
    };
    // A stop and a start: the chats are back a moment before the launcher is read again.
    expect(await show(silent)).toBe("");
    await act(async () => vi.advanceTimersByTimeAsync(DOUBT_HOLD_MS - 100));
    expect(host.textContent).toBe("");
    expect(await show({ ...connected, report: { ready: true, blocked: [] }, probe: { state: "ok" } })).toBe("");
    // It never answers: said, by itself, once that has lasted (the wait starts over).
    expect(await show(silent)).toBe("");
    await act(async () => vi.advanceTimersByTimeAsync(DOUBT_HOLD_MS + 10));
    expect(host.textContent).toContain("Connect this browser to your computer");
    // Only still being read: the same wait. A refused key, or anything that failed: at once.
    await show({ ...connected, report: { ready: true, blocked: [] }, probe: { state: "ok" } });
    expect(await show({ ...connected, report: { ready: false, blocked: [] }, probe: { state: "checking" } })).toBe("");
    expect(await show({ ...silent, probe: { state: "unauthorized" } })).toContain("Finish setting up");
    expect(await show({ ...connected, report: { ready: false, blocked: [{ id: "sandbox", status: "error" }] }, probe: { state: "ok" } })).toContain("Finish setting up");
    await act(async () => root.unmount());
    host.remove();
  });
});
