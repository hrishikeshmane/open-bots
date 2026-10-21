import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { RoutineSpec } from "../domain/routines.ts";
import { parseHandoffBlock } from "../handoffs/block.ts";
import { checkDraft } from "../routines/drafts.ts";
import { parseProposal } from "../routines/proposal.ts";
import { gaugeLines, summarisedLine } from "./contextGauge.ts";
import { handoffTaskProblem, isMaintenanceCommand, isTidyUpMessage, maintenancePromptProblem, TIDY_UP_COMMAND } from "./maintenance.ts";

describe("T3's maintenance commands", () => {
  it("matches T3's isNativeMaintenanceCommand: exactly /compact or /logout, trimmed, any case", () => {
    expect(isMaintenanceCommand("/compact")).toBe(true);
    expect(isMaintenanceCommand("  /COMPACT \n")).toBe(true);
    expect(isMaintenanceCommand("/logout")).toBe(true);
    expect(isMaintenanceCommand("/compact now")).toBe(false);
    expect(isMaintenanceCommand("please /compact")).toBe(false);
    expect(TIDY_UP_COMMAND).toBe("/compact");
    expect(isTidyUpMessage("/compact")).toBe(true);
    expect(isTidyUpMessage("/compact", 1)).toBe(false);
    expect(isTidyUpMessage("/logout")).toBe(false);
  });
});

describe("guards: /compact never runs by itself", () => {
  const options = { timeZone: "UTC", nowMs: Date.parse("2026-10-21T08:00:00Z") };
  it("a routine typed into the form", () => {
    const draft = { title: "Tidy", prompt: "/compact", enabled: true, cadence: "daily", time: "07:30", weekdays: [], every: 1, everyUnit: "hours", at: "" } as never;
    const check = checkDraft(draft, options);
    expect(check.ok).toBe(false);
    expect(check.ok ? null : check.errors.prompt).toBe(maintenancePromptProblem("/compact"));
  });

  it("a routine proposal", () => {
    const parsed = parseProposal(JSON.stringify({ title: "Tidy daily", prompt: " /Compact ", schedule: { type: "daily", time: "07:30" } }), options);
    expect(parsed).toEqual({ ok: false, reason: "A routine can't tidy up the chat. Use Tidy up in the chat when you want it." });
    expect(parseProposal(JSON.stringify({ title: "Brief", prompt: "Compact my notes into a summary.", schedule: { type: "daily", time: "07:30" } }), options)).toMatchObject({ ok: true });
  });

  it("a routine in a shared Bot's file (RoutineSpec)", () => {
    const decode = Schema.decodeUnknownSync(RoutineSpec);
    const spec = { id: "tidy", title: "Tidy", prompt: "/compact", schedule: { type: "interval", everyMs: 3_600_000 } };
    expect(() => decode(spec)).toThrow();
    expect(decode({ ...spec, prompt: "Brief me." }).prompt).toBe("Brief me.");
  });

  it("a handoff's task", () => {
    const bots = [{ botId: "a", name: "A" }, { botId: "b", name: "B" }];
    const parse = (task: string) => parseHandoffBlock(JSON.stringify({ to: "b", task }), { index: 0, from: "a", bots });
    expect(parse("/compact")).toMatchObject({ ok: false, code: "task" });
    expect(parse("/LOGOUT")).toMatchObject({ ok: false, code: "task" });
    // Other slash text is a task like any (QA hands fake-agent commands on).
    expect(parse("/script demo")).toMatchObject({ ok: true });
    expect(parse("Draft the brief.")).toMatchObject({ ok: true });
    expect(handoffTaskProblem(" /compact")).not.toBeNull();
  });
});

describe("the ring's popover lines", () => {
  it("lists who they are, memory and the chat, with ~ on estimates", () => {
    expect(gaugeLines({ personaBytes: 8_000, memoryBytes: 24_000 })).toEqual([
      { key: "persona", label: "Who they are", value: "~2k" },
      { key: "memory", label: "Memory", value: "~6k" },
      { key: "chat", label: "This chat and tools", value: "the rest" },
    ]);
    expect(gaugeLines({ personaBytes: null, memoryBytes: 0 }).map((line) => line.key)).toEqual(["chat"]);
  });

  it("says how often the chat was summarised", () => {
    expect(summarisedLine(0, null)).toBeNull();
    expect(summarisedLine(1, "2026-10-19T08:00:00Z", { timeZone: "UTC" })).toBe("Summarised once, last 19 Oct. Details from before then are summaries now.");
    expect(summarisedLine(2, "2026-10-19T08:00:00Z", { timeZone: "UTC" })).toBe("Summarised 2 times, last 19 Oct. Details from before then are summaries now.");
  });
});
