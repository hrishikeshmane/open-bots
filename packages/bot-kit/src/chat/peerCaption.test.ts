import { describe, expect, it } from "vite-plus/test";

import { peerCaptionParts, peerCaptionText, roomCaptionRuns } from "./peerCaption.ts";

describe("\"Messages from …\" words (DESIGN §7)", () => {
  it("names one, two and three senders, and counts past two from four", () => {
    expect(peerCaptionText(["Account Manager"])).toBe("Messages from Account Manager");
    expect(peerCaptionText(["Account Manager", "Chief"])).toBe("Messages from Account Manager and Chief");
    expect(peerCaptionText(["Account Manager", "Chief", "Ops"])).toBe("Messages from Account Manager, Chief and Ops");
    expect(peerCaptionText(["Account Manager", "Chief", "Ops", "Legal"])).toBe("Messages from Account Manager, Chief and 2 others");
    expect(peerCaptionParts(["a", "b", "c", "d", "e"])).toEqual({ named: ["a", "b"], others: 3 });
  });
});

describe("a room's captions", () => {
  const lines = [null, "ana", "ben", "ana", null, "ana", null, "ana", "ben", "cy", "dee"];
  it("a run of two or more Bots between your messages gets one, before its first line; one Bot answering you gets none", () => {
    expect([...roomCaptionRuns(lines, (line) => line)]).toEqual([
      [1, ["ana", "ben"]],
      [7, ["ana", "ben", "cy", "dee"]],
    ]);
  });
  it("with minSenders 1 every run of Bots gets one", () => {
    expect([...roomCaptionRuns(lines, (line) => line, 1).keys()]).toEqual([1, 5, 7]);
  });
});
