import { describe, expect, it } from "vite-plus/test";

import { deriveWorkedFor } from "./feedRules.ts";
import { runStopCause, STOP_WHY_MAX, stopCause, stoppedChip, stoppedLabel } from "./stops.ts";

describe("who stopped a run (research 29 WP10, T3 #24299)", () => {
  it("reads a person's Stop as yours, in every spelling a server used", () => {
    for (const message of [null, "", "Stopped by user", "Run interrupted by user", "Interrupt requested"]) expect(stopCause(message), String(message)).toEqual({ by: "you", why: null });
    // The launcher stopping on the owner's word is the owner's stop too.
    for (const why of ["the owner stopped the handoff", "the owner stopped their Bots", "you stopped the room", "the owner paused handoffs", "the owner stopped the room message", "handoffs were paused"]) expect(stopCause(`OpenBots: ${why}`)).toEqual({ by: "you", why: null });
  });

  it("names an agent's stop and its reason, one plain capped line", () => {
    expect(stopCause("Stopped by an agent")).toEqual({ by: "agent", why: null });
    expect(stopCause("Stopped by an agent: the build\nis green")).toEqual({ by: "agent", why: "the build is green" });
    const long = stopCause(`Stopped by an agent: ${"too long ".repeat(40)}`).why!;
    expect(Array.from(long).length).toBe(STOP_WHY_MAX);
    expect(long.endsWith("…")).toBe(true);
    expect(stopCause("Stopped by an agent: a​b").why).toBe("ab");
  });

  it("says OpenBots stopped it, in plain words for its own reasons", () => {
    expect(stopCause("OpenBots: no answer in time")).toEqual({ by: "openbots", why: "no answer in time" });
    expect(stopCause("OpenBots: this handoff couldn't get a clean start")).toEqual({ by: "openbots", why: "it couldn't start cleanly" });
    expect(stopCause("OpenBots: a handoff reservation the launcher no longer holds")).toEqual({ by: "openbots", why: "it wasn't expecting this run" });
    expect(stopCause("OpenBots: it was shutting down")).toEqual({ by: "openbots", why: "it was shutting down" });
    expect(stopCause("OpenBots: something new")).toEqual({ by: "openbots", why: "something new" });
  });

  it("says the provider stopped it, and keeps any other reason as said", () => {
    expect(stopCause("Stopped by the provider")).toEqual({ by: "provider", why: null });
    expect(stopCause("Session restarted.")).toEqual({ by: "other", why: "Session restarted" });
  });

  it("reads the run's request first, else its result", () => {
    expect(runStopCause([{ kind: "interrupt_request", message: "Stopped by an agent: done" }, { kind: "interrupt_result", message: "Stopped by an agent: done" }])).toEqual({ by: "agent", why: "done" });
    expect(runStopCause([{ kind: "interrupt_result", message: "Stopped by the provider" }])).toEqual({ by: "provider", why: null });
    expect(runStopCause([])).toEqual({ by: "you", why: null });
  });

  it("labels the fold and the chip; plain words, no product name but ours", () => {
    expect(stoppedLabel({ by: "you", why: null }, "3s")).toBe("You stopped after 3s");
    expect(stoppedLabel({ by: "you", why: null }, null)).toBe("You stopped it");
    expect(stoppedLabel({ by: "openbots", why: "no answer in time" }, "3s")).toBe("OpenBots stopped this after 3s: no answer in time");
    expect(stoppedLabel({ by: "agent", why: null }, null)).toBe("An agent stopped this");
    expect(stoppedLabel({ by: "provider", why: null }, "1m 2s")).toBe("The provider stopped this after 1m 2s");
    expect(stoppedLabel({ by: "other", why: "Session restarted" }, null)).toBe("Stopped: Session restarted");
    expect(stoppedChip({ by: "you", why: null })).toBe("Stopped");
    expect(stoppedChip({ by: "agent", why: "done" })).toBe("Stopped by an agent: done");
    expect(stoppedChip({ by: "openbots", why: null })).toBe("Stopped by OpenBots");
  });

  it("is what an interrupted run's fold says", () => {
    const run = { status: "interrupted", startedAt: "2026-10-14T10:00:00Z", workStartedAt: "2026-10-14T10:00:00Z", completedAt: "2026-10-14T10:00:12Z" };
    const stop = (message: string) => [{ kind: "interrupt_request", message, startedAt: null, completedAt: null }] as never;
    expect(deriveWorkedFor(run, stop("Stopped by user"))?.label).toBe("You stopped after 12s");
    expect(deriveWorkedFor(run, stop("Stopped by an agent: tests passed"))?.label).toBe("An agent stopped this after 12s: tests passed");
    expect(deriveWorkedFor(run, stop("OpenBots: no answer in time"))?.label).toBe("OpenBots stopped this after 12s: no answer in time");
  });
});
