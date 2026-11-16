import { describe, expect, it } from "vite-plus/test";

import { abilityLine, abilityState, BOT_ABILITIES } from "./abilities.ts";

const claude = { claude: true, guard: "ok", level: "important" } as const;

describe("what a Bot was given (Bot settings › Routines, Helpers, Pages, Skills)", () => {
  it("opens routines, helpers and Pages only to a Claude Bot while the guard is ready; skills to none", () => {
    expect(BOT_ABILITIES.map((ability) => abilityState(ability, claude).kind)).toEqual(["on", "on", "on", "off"]);
    expect(abilityState("helpers", { ...claude, claude: false })).toEqual({ kind: "off", why: "provider" });
    expect(abilityState("helpers", { ...claude, guard: "missing" })).toEqual({ kind: "off", why: "guard" });
    expect(abilityState("skills", claude)).toEqual({ kind: "off", why: "never" });
    expect(abilityState("pages", { ...claude, claude: null })).toEqual({ kind: "unknown" });
    expect(abilityState("pages", { ...claude, guard: null })).toEqual({ kind: "unknown" });
  });

  it("follows the Bot's level: a helper or a routine asks first at Asks every time, runs at the others; a Page runs at every level", () => {
    const verdict = (ability: "routines" | "helpers" | "pages", level: "ask" | "important" | "everything") => abilityState(ability, { ...claude, level });
    expect(verdict("helpers", "ask")).toEqual({ kind: "on", verdict: "ask" });
    expect(verdict("helpers", "important")).toEqual({ kind: "on", verdict: "run" });
    expect(verdict("routines", "ask")).toEqual({ kind: "on", verdict: "ask" });
    expect(verdict("routines", "everything")).toEqual({ kind: "on", verdict: "run" });
    expect(verdict("pages", "ask")).toEqual({ kind: "on", verdict: "run" });
    expect(abilityState("helpers", { ...claude, level: null })).toEqual({ kind: "on", verdict: null });
  });

  it("says what decides it, and points at the level only when the level does", () => {
    expect(abilityLine("helpers", { kind: "on", verdict: "ask" }, "ask")).toEqual({ status: "Asks first", detail: "Starting a helper asks you on a card first at its level, Asks every time.", levelDecides: true });
    expect(abilityLine("helpers", { kind: "on", verdict: "run" }, "important")).toEqual({ status: "Without asking", detail: "Starting a helper runs without asking at its level, Asks for important things.", levelDecides: true });
    expect(abilityLine("pages", { kind: "on", verdict: "run" }, "ask")).toMatchObject({ status: "Without asking", levelDecides: false });
    expect(abilityLine("routines", { kind: "on", verdict: null }, null)).toMatchObject({ status: "On", levelDecides: true });
    expect(abilityLine("helpers", { kind: "off", why: "provider" }, "important")).toEqual({ status: "Off", detail: "Only Claude Bots can start helpers.", levelDecides: false });
    expect(abilityLine("pages", { kind: "off", why: "guard" }, "important")).toMatchObject({ status: "Off", levelDecides: false });
    expect(abilityLine("skills", { kind: "off", why: "never" }, "important")).toEqual({ status: "Off", detail: null, levelDecides: false });
    expect(abilityLine("helpers", { kind: "unknown" }, "important")).toEqual({ status: null, detail: null, levelDecides: false });
  });
});
