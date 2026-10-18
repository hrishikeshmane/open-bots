import { describe, expect, it } from "vite-plus/test";

import { phoneHeaderFit } from "./headerFit";

// At 390: 358px inside the header's padding, less the back and status buttons and two gaps (20).
const ROOM = 390 - 32 - 44 - 44 - 20;
// Avatar, paddings, divider and the access icon (bot-pill and chat-access in ChatView).
const FIXED = 91;

describe("the phone chat header (QA v0.2: \"Research An…\", \"No a…\" at 390)", () => {
  it("keeps the access chip's words while everything fits", () => {
    expect(phoneHeaderFit({ room: ROOM, fixed: FIXED, name: 50, title: null, access: 56 })).toEqual({ accessText: true, title: false });
    expect(phoneHeaderFit({ room: ROOM, fixed: FIXED, name: 60, title: 70, access: 56 })).toEqual({ accessText: true, title: true });
  });

  it("gives the Bot's name priority: the access chip drops to its icon first", () => {
    // "Research Analyst" at 15px semibold, "No apps" at 13px.
    expect(phoneHeaderFit({ room: ROOM, fixed: FIXED, name: 128, title: null, access: 56 })).toEqual({ accessText: false, title: false });
  });

  it("puts a side chat's title second: its whole line before the access words, cut to the room left after that", () => {
    const fit = phoneHeaderFit({ room: ROOM, fixed: FIXED, name: 90, title: 200, access: 56 });
    expect(fit).toEqual({ accessText: false, title: true });
  });

  it("drops the title on a width where even the name must be cut", () => {
    expect(phoneHeaderFit({ room: ROOM, fixed: FIXED, name: 220, title: 80, access: 56 })).toEqual({ accessText: false, title: false });
    expect(phoneHeaderFit({ room: 140, fixed: FIXED, name: 60, title: 40, access: 56 })).toEqual({ accessText: false, title: false });
  });

  it("without an access chip only the name and title count", () => {
    expect(phoneHeaderFit({ room: ROOM, fixed: 56, name: 150, title: 120, access: null })).toEqual({ accessText: false, title: true });
  });

  it("lets a text that fits to the half pixel fit", () => {
    expect(phoneHeaderFit({ room: 200, fixed: 91, name: 53.3, title: null, access: 56 }).accessText).toBe(true);
    expect(phoneHeaderFit({ room: 200, fixed: 91, name: 54, title: null, access: 56 }).accessText).toBe(false);
  });
});
