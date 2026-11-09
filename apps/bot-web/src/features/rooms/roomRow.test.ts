/**
 * A group chat's sidebar row (grok-visual-gap §10): the state on the faces' one badge, a line that
 * says who works or what happened, the time only in the tooltip.
 */
import { describe, expect, it } from "vite-plus/test";

import { roomRowView } from "./roomRow";

const room = (overrides: Partial<Parameters<typeof roomRowView>[0]> = {}): Parameters<typeof roomRowView>[0] => ({
  name: "Offsite crew",
  members: [{ slug: "chief" }, { slug: "writer" }, { slug: "editor" }] as never,
  working: null,
  state: "active",
  pausedReason: null,
  problem: null,
  ...overrides,
});
const nameOf = (slug: string) => ({ chief: "Chief", writer: "Writer", editor: "Editor" })[slug] ?? slug;

describe("a group chat's row", () => {
  it("badges the faces amber while a card waits on you, and says so", () => {
    const view = roomRowView(room({ working: { slug: "chief", round: 1, since: null, needsYou: true } }), nameOf, "4:40 PM");
    expect(view).toEqual({ badge: "needs-you", line: "Needs you", label: "Offsite crew, Needs you", tooltip: "Offsite crew · Needs you · 4:40 PM" });
  });

  it("badges the faces green while a member works, naming it", () => {
    const view = roomRowView(room({ working: { slug: "writer", round: 1, since: null, needsYou: false } }), nameOf, null);
    expect(view.badge).toBe("working");
    expect(view.line).toBe("Writer is working");
  });

  it("lists who is in it at rest, with no badge", () => {
    const view = roomRowView(room(), nameOf, null);
    expect(view.badge).toBeNull();
    expect(view.line).toBe("Chief, Writer, Editor");
  });

  it("says why it paused, and never badges a room it can't read", () => {
    expect(roomRowView(room({ state: "paused", pausedReason: "budget" }), nameOf, null).line).toBe("Paused for today");
    const broken = roomRowView(room({ problem: "bad json", working: { slug: "chief", round: 1, since: null, needsYou: true } }), nameOf, null);
    expect(broken).toMatchObject({ badge: null, line: "Can't be read right now" });
  });
});
