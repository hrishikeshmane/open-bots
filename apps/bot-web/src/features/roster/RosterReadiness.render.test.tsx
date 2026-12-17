/**
 * Whether Bots can run here, atop the roster: with any Bot a computer's "/" opens
 * its chat, so Home's own row reached no one and a red sandbox showed nowhere at rest. The sidebar
 * says it now, as the phone home does; nothing while all is well.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

const readiness = vi.hoisted(() => ({ current: { environment: { environmentId: "env-1" } as unknown, health: { state: "connected" }, report: { ready: false, blocked: [{ status: "error" }] } as unknown } }));
vi.mock("../onboarding/useReadiness", () => ({ useReadiness: () => readiness.current }));
const row = vi.hoisted(() => ({ current: { lead: "Finish setting up", next: "Next: Your Bots' commands can't run safely yet" } }));
vi.mock("../onboarding/readinessText", () => ({ setupRowWords: () => row.current }));
vi.mock("@tanstack/react-router", () => ({ Link: (props: { readonly to: string; readonly className?: string; readonly children?: unknown; readonly [key: string]: unknown }) => <a className={props.className} data-testid={props["data-testid"] as string} data-variant={props["data-variant"] as string} href={props.to}>{props.children as never}</a> }));

const { RosterReadiness } = await import("./RosterReadiness");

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
    row.current = { lead: "Too many Bots to keep apart", next: "Delete one you don't use" };
    const html = renderToStaticMarkup(<RosterReadiness />);
    expect(html).toContain("Too many Bots to keep apart");
    expect(html).toContain("Delete one you don&#x27;t use");
    expect(html).not.toContain("Finish setting up");
    expect(html).toContain('href="/welcome"');
  });
});
