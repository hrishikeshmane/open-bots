import { describe, expect, it } from "vite-plus/test";

import { HOME_OFFERS, offerHeldBy, type HomeOffer, type OfferState } from "./offerQueue";

const STATES: ReadonlyArray<OfferState> = ["none", "reading", "waiting", "answered"];

describe("one offer at a time (D142.1)", () => {
  it("the bring-in offer and the brief: the brief waits until bring-in is answered or dismissed", () => {
    expect(offerHeldBy({ "bring-in": "waiting" }, "primary")).toBe("bring-in");
    expect(offerHeldBy({ "bring-in": "reading" }, "primary")).toBe("bring-in");
    expect(offerHeldBy({ "bring-in": "answered" }, "primary")).toBeNull();
    expect(offerHeldBy({ "bring-in": "none" }, "primary")).toBeNull();
  });

  it("the bring-in offer and a starter routine: the starter waits", () => {
    expect(offerHeldBy({ "bring-in": "waiting" }, "starter")).toBe("bring-in");
    expect(offerHeldBy({ "bring-in": "answered", starter: "waiting" }, "starter")).toBeNull();
  });

  it("a starter routine and the primary Bot's offer: Look ahead waits until the starter is turned on or put off", () => {
    expect(offerHeldBy({ starter: "waiting" }, "primary")).toBe("starter");
    expect(offerHeldBy({ starter: "reading" }, "primary")).toBe("starter");
    expect(offerHeldBy({ starter: "answered" }, "primary")).toBeNull();
  });

  it("an earlier offer is never held by a later one, whatever the later one's state", () => {
    for (const [index, offer] of HOME_OFFERS.entries())
      for (const state of STATES) {
        const later = Object.fromEntries(HOME_OFFERS.slice(index + 1).map((name) => [name, state])) as Partial<Record<HomeOffer, OfferState>>;
        expect(offerHeldBy(later, offer)).toBeNull();
      }
  });

  it("the first of several waiting offers is the one named", () => {
    expect(offerHeldBy({ "bring-in": "waiting", starter: "waiting" }, "primary")).toBe("bring-in");
    expect(offerHeldBy({ "bring-in": "answered", starter: "waiting" }, "primary")).toBe("starter");
  });
});
