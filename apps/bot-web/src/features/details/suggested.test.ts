/**
 * What the Bot panel's Suggested card offers: a step only while it is known to be undone, two at
 * most, in the order apps, routine, channel; nothing on a phone's token, nothing while unknown.
 */
import { describe, expect, it } from "vite-plus/test";

import { suggestedSteps, type Readiness } from "./suggested";

const fresh: Readiness = { onComputer: true, apps: 0, routines: 0, channels: { bound: false, connected: [] } };
const ids = (readiness: Readiness) => suggestedSteps(readiness).map((step) => step.title);

describe("Suggested", () => {
  it("offers a Bot with nothing set up its first two steps: apps, then a routine", () => {
    expect(ids(fresh)).toEqual(["Connect apps", "Create a routine"]);
  });

  it("drops a step once it is done, and the next one moves up", () => {
    expect(ids({ ...fresh, apps: 2 })).toEqual(["Create a routine", "Add to Slack"]);
    expect(ids({ ...fresh, apps: 1, routines: 3 })).toEqual(["Add to Slack"]);
  });

  it("is empty for a Bot that has apps, routines and a channel", () => {
    expect(ids({ onComputer: true, apps: 1, routines: 1, channels: { bound: true, connected: ["slack"] } })).toEqual([]);
  });

  it("suggests the channel already set up on this install, else Slack", () => {
    expect(ids({ ...fresh, apps: 1, routines: 1, channels: { bound: false, connected: ["telegram"] } })).toEqual(["Add to Telegram"]);
    expect(ids({ ...fresh, apps: 1, routines: 1, channels: { bound: false, connected: [] } })).toEqual(["Add to Slack"]);
  });

  it("never suggests what it can't yet tell is undone", () => {
    expect(ids({ onComputer: true, apps: null, routines: null, channels: null })).toEqual([]);
    expect(ids({ ...fresh, apps: null })).toEqual(["Create a routine", "Add to Slack"]);
    expect(ids({ ...fresh, routines: null, channels: null })).toEqual(["Connect apps"]);
  });

  it("offers nothing to a phone, where a Bot isn't set up", () => {
    expect(ids({ ...fresh, onComputer: false })).toEqual([]);
  });
});
