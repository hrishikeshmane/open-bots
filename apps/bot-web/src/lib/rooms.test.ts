import type { RoomView } from "@open-bots/bot-kit/control";
import { describe, expect, it } from "vite-plus/test";

import { roomsListDelay } from "./rooms";

const room = (working: RoomView["working"]) => ({ working }) as RoomView;
const busy = room({ slug: "writer", round: 1, since: null, needsYou: false });

describe("the rooms list's pace", () => {
  it("reads every 1.5 s while a member works, else every 15 s", () => {
    expect(roomsListDelay({ rooms: [busy], problem: null })).toBe(1_500);
    expect(roomsListDelay({ rooms: [room(null)], problem: null })).toBe(15_000);
    expect(roomsListDelay({ rooms: [room({ slug: "writer", round: 1, since: null, needsYou: true })], problem: null })).toBe(15_000);
  });

  it("reads at the slow pace while the read fails, whatever the old rows say (review)", () => {
    expect(roomsListDelay({ rooms: [busy], problem: "the launcher didn't answer" })).toBe(15_000);
  });
});
