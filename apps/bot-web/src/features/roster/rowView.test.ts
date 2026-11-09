/**
 * A roster row as a person reads it (grok-visual-gap §1.2): the state on the face's one badge, the
 * strongest first; the time only in the tooltip.
 */
import { toRosterRow, type RosterRow } from "@open-bots/bot-kit/roster";
import { describe, expect, it } from "vite-plus/test";

import { avatarBadge, rowLabel, rowTooltip, sameRow } from "./rowView";

const row = (overrides: Partial<RosterRow> = {}): RosterRow => ({
  ...toRosterRow({ slug: "ana", name: "Ana", label: null, avatar: null, placement: { section: null, pinned: false, hidden: false }, thread: null }),
  statusLine: "Booked the venue.",
  ...overrides,
});

describe("the face's badge", () => {
  it("shows a card, work or a failure over everything else", () => {
    for (const status of ["needs-you", "working", "error"] as const) {
      expect(avatarBadge(row({ status, primary: true, waitingOnYou: true }))).toBe(status);
    }
  });

  it("rings a reply that hands back before the primary's star", () => {
    expect(avatarBadge(row({ status: "idle", waitingOnYou: true, primary: true }))).toBe("waiting-on-you");
    expect(avatarBadge(row({ status: "unread", waitingOnYou: true }))).toBe("waiting-on-you");
  });

  it("stars the primary Bot at rest, and leaves any other face bare", () => {
    expect(avatarBadge(row({ status: "idle", primary: true }))).toBe("primary");
    expect(avatarBadge(row({ status: "unread", primary: true }))).toBe("primary");
    expect(avatarBadge(row({ status: "idle" }))).toBeNull();
    expect(avatarBadge(row({ status: "unread" }))).toBeNull();
  });
});

describe("what the row says", () => {
  it("names the Bot, its state in words and its last line for a screen reader", () => {
    expect(rowLabel(row({ status: "working", primary: true, statusLine: "Thinking…" }))).toBe("Ana, primary, working: Thinking…");
    expect(rowLabel(row({ status: "idle", waitingOnYou: true }))).toBe("Ana, waiting on you: Booked the venue.");
  });

  it("keeps the time for the tooltip", () => {
    expect(rowTooltip(row({ status: "needs-you", statusWord: "Approval", label: "Ops" }), "6:17 PM", "Can access: Gmail (read)")).toBe("Ana · Approval · Ops · 6:17 PM · Can access: Gmail (read)");
    expect(rowTooltip(row(), null)).toBe("Ana");
  });
});

describe("sameRow (a row draws again only when it reads differently)", () => {
  it("matches a rebuilt row with a new avatar object of the same look", () => {
    const a = row({ avatar: { shape: "blob", color: "#e2477a", glyph: null } });
    expect(sameRow(a, { ...a, avatar: { shape: "blob", color: "#e2477a", glyph: null } })).toBe(true);
  });

  it("tells apart a row whose line, state or face changed", () => {
    const a = row({ avatar: { shape: "blob", color: "#e2477a", glyph: null } });
    expect(sameRow(a, { ...a, statusLine: "Wants to run a command" })).toBe(false);
    expect(sameRow(a, { ...a, status: "working" })).toBe(false);
    expect(sameRow(a, { ...a, avatar: { shape: "blob", color: "#7c6cf2", glyph: null } })).toBe(false);
  });
});
