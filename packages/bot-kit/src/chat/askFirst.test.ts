import { describe, expect, it } from "vite-plus/test";

import { botAccess } from "../connectors/access.ts";
import { ASKS_FIRST, chatSafetyLine } from "./askFirst.ts";

const noApps = botAccess({ allowlist: null });
const bot = (fields: Partial<Parameters<typeof chatSafetyLine>[0]> = {}) => chatSafetyLine({ runtimeMode: "approval-required", bot: true, access: noApps, ...fields });

describe("chatSafetyLine (simplify-v04 change 3)", () => {
  it("says 'Asks first · No apps' for a Bot with no apps and no rules, and opens its apps", () => {
    const line = bot();
    expect(line.label).toBe("Asks first · No apps");
    expect(line.asksFirst).toBe(true);
    expect(line.tone).toBe("default");
    expect(line.opens).toBe("apps");
    expect(line.description).toBe("Asks before it changes or sends anything. No apps.");
    // Under the label (Bot settings › Rules) "No apps" is said once (QA alpha.13, shot 37).
    expect(line.detail).toBe("Asks before it changes or sends anything.");
  });

  it("names the apps, and their scope in the description", () => {
    const access = botAccess({ allowlist: { version: 1, apps: [{ slug: "gmail", classes: ["read", "outbound"] }] } as never, installed: true, policy: { nonReadAllowed: true } });
    const line = bot({ access });
    expect(line.label).toBe(`Asks first · ${access.compact}`);
    expect(line.label.startsWith(ASKS_FIRST)).toBe(true);
    expect(line.description).toContain(access.line);
    expect(line.detail).toBe(line.description);
  });

  it("keeps 'Asks first' while the apps are unknown, and while they are paused", () => {
    expect(bot({ access: null }).label).toBe("Asks first");
    const paused = bot({ access: { state: "paused", compact: "Apps paused", line: "Apps paused: sandbox off" } });
    expect(paused.label).toBe("Asks first · Apps paused");
    expect(paused.tone).toBe("paused");
  });

  it("never claims more than is true: saved rules are counted, said, and a tap opens them (design review)", () => {
    const two = bot({ rules: 2 });
    expect(two.label).toBe("Asks first · 2 rules · No apps");
    expect(two.description).toBe("Asks before it changes or sends anything, except what 2 saved rules allow. No apps.");
    expect(two.opens).toBe("rules");
    const one = bot({ rules: 1, access: null });
    expect(one.label).toBe("Asks first · 1 rule");
    expect(one.description).toBe("Asks before it changes or sends anything, except what 1 saved rule allows.");
  });

  it("says when edits are allowed for this session, alone or with rules", () => {
    const edits = bot({ editsThisSession: true });
    expect(edits.label).toBe("Asks first · edits allowed this session · No apps");
    expect(edits.description).toBe("Asks before it changes or sends anything, except the edits you allowed this session. No apps.");
    expect(edits.opens).toBe("apps");
    expect(bot({ rules: 3, editsThisSession: true }).description).toBe("Asks before it changes or sends anything, except what 3 saved rules allow and the edits you allowed this session. No apps.");
  });

  it("never says it asks before reading: only changes and sends", () => {
    expect(bot().description).not.toMatch(/commands|read/i);
  });

  it("never claims to ask when the chat's mode doesn't (a raw chat, or a Bot's chat before it is held again)", () => {
    for (const [mode, label] of [
      ["full-access", "Full access"],
      ["auto-accept-edits", "Auto-accept edits"],
      ["auto", "Auto"],
    ] as const) {
      for (const isBot of [false, true]) {
        const line = chatSafetyLine({ runtimeMode: mode, bot: isBot, access: isBot ? noApps : null, rules: 2, editsThisSession: true });
        expect(line.label.startsWith(label)).toBe(true);
        expect(line.label).not.toMatch(/rules|edits allowed/);
        expect(line.asksFirst).toBe(false);
        expect(line.tone).toBe("warning");
      }
    }
  });

  it("states a raw chat's mode in T3's words, with nothing to open", () => {
    const raw = chatSafetyLine({ runtimeMode: "approval-required", bot: false, access: null, rules: 4 });
    expect(raw.label).toBe("Asks first");
    expect(raw.description).toBe("Asks before commands and file changes.");
    expect(raw.opens).toBeNull();
  });

  it("never says Supervised", () => {
    for (const mode of ["approval-required", "auto-accept-edits", "auto", "full-access"]) {
      const line = chatSafetyLine({ runtimeMode: mode, bot: true, access: null, rules: 1, editsThisSession: true });
      expect(`${line.label} ${line.description}`).not.toMatch(/Supervised/);
    }
  });
});
