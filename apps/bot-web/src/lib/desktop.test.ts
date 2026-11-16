import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../connection/client", () => ({ t3: {} }));

import { claudeSignIn, desktopNotices, providerSignIn, type DesktopBridge } from "./desktop";

type Row = Parameters<typeof desktopNotices>[1][number];
const row = (slug: string, status: Row["status"], extra: Partial<Row> = {}): Row => ({ slug, name: slug[0]!.toUpperCase() + slug.slice(1), status, pendingRequestId: null, handoffWaiting: false, ...extra });

describe("desktopNotices", () => {
  it("announces nothing on the first look", () => {
    expect(desktopNotices(null, [row("ana", "needs-you"), row("ben", "working")], null).notices).toEqual([]);
  });

  it("a Bot that finishes is done; one that asks needs you; one that breaks failed", () => {
    const before = desktopNotices(null, [row("ana", "working"), row("ben", "working"), row("cleo", "idle")], null).memory;
    const { notices } = desktopNotices(before, [row("ana", "unread"), row("ben", "needs-you", { pendingRequestId: "r1" }), row("cleo", "error")], null);
    expect(notices.map((notice) => [notice.slug, notice.kind, notice.title])).toEqual([
      ["ana", "done", "Ana is done"],
      ["ben", "needs-you", "Ben needs you"],
      ["cleo", "failed", "Cleo failed"],
    ]);
  });

  it("the Bot you are looking at gets no notice", () => {
    const before = desktopNotices(null, [row("ana", "working")], "ana").memory;
    expect(desktopNotices(before, [row("ana", "idle")], "ana").notices).toEqual([]);
    expect(desktopNotices(before, [row("ana", "idle")], null).notices.map((notice) => notice.title)).toEqual(["Ana is done"]);
  });

  it("a second card is news even while the Bot already needed you", () => {
    const before = desktopNotices(null, [row("ana", "needs-you", { pendingRequestId: "r1" })], null).memory;
    expect(desktopNotices(before, [row("ana", "needs-you", { pendingRequestId: "r1" })], null).notices).toEqual([]);
    expect(desktopNotices(before, [row("ana", "needs-you", { pendingRequestId: "r2" })], null).notices.map((notice) => notice.kind)).toEqual(["needs-you"]);
  });
});

describe("claudeSignIn", () => {
  const bridge = (extra: Partial<DesktopBridge> = {}): DesktopBridge => ({ version: 1, platform: "darwin", role: "main", report: () => undefined, notify: () => undefined, popOut: () => undefined, onNavigate: () => () => undefined, onSend: () => () => undefined, ...extra });

  it("the desktop app opens Terminal for the sign-in", () => {
    const signInToClaude = vi.fn();
    const way = claudeSignIn(bridge({ signInToClaude }));
    expect(way.kind).toBe("terminal");
    if (way.kind === "terminal") way.open();
    expect(signInToClaude).toHaveBeenCalledTimes(1);
  });

  it("a browser, or a desktop build from before, shows the command to copy", () => {
    expect(claudeSignIn(null).kind).toBe("copy");
    expect(claudeSignIn(bridge()).kind).toBe("copy");
  });

  it("Codex Bots get their own: Terminal for codex login, never Claude's", () => {
    const signInToClaude = vi.fn();
    const signInToCodex = vi.fn();
    const way = providerSignIn("codex", bridge({ signInToClaude, signInToCodex }));
    if (way.kind === "terminal") way.open();
    expect([signInToCodex.mock.calls.length, signInToClaude.mock.calls.length]).toEqual([1, 0]);
    expect(providerSignIn("codex", bridge({ signInToClaude })).kind).toBe("copy");
  });
});
