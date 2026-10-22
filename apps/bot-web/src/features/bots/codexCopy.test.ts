/** CP-07: Codex Bots can't use apps yet, so the copy around them never offers or mentions apps. */
import { findTemplate } from "@open-bots/bot-kit/bots";
import { describe, expect, it } from "vite-plus/test";

import { freshStartCopy } from "../chat/freshStartCopy";
import { deleteKeptLines, hasAppSettings, localStateLine } from "./deleteCopy";
import { templateStartsLine } from "./templateCopy";

const transcripts = { sessions: 0, files: 0, providerLogs: 1, codexSessions: 5, bytes: 1_500_000, kept: [] as ReadonlyArray<string> };

describe("copy for a Bot on Codex (CP-07)", () => {
  it("the template line suggests apps only where a Bot can use them (shot 07)", () => {
    const analyst = findTemplate("research-analyst")!;
    expect(analyst.requiredConnectors.length).toBeGreaterThan(0);
    expect(templateStartsLine(analyst, { apps: true })).toMatch(/^Starts with \d routines?, paused · works best with .+; nothing is connected now\.$/);
    expect(templateStartsLine(analyst, { apps: false })).toMatch(/^Starts with \d routines?, paused\.$/);
    expect(templateStartsLine({ starterRoutines: [], requiredConnectors: [] }, { apps: true })).toBe("Starts with 0 routines, paused.");
  });

  it("Start fresh keeps who they are, memory and routines, and names apps only for Claude (shot 31)", () => {
    expect(freshStartCopy({ name: "Ana", earlier: "Before 22 Oct", apps: true })).toBe("Ana gets a new, empty chat. Who they are, their memory, routines and apps all stay. This chat moves to Chats as “Before 22 Oct”. Nothing is deleted.");
    expect(freshStartCopy({ name: "Ana", earlier: "Before 22 Oct", apps: false })).toBe("Ana gets a new, empty chat. Who they are, their memory and routines all stay. This chat moves to Chats as “Before 22 Oct”. Nothing is deleted.");
  });

  it("delete names connector settings only for a Bot that has or had apps (shot 67, review R4)", () => {
    expect(localStateLine({ apps: true })).toBe("Its local state: placement, tag, connector settings");
    expect(localStateLine({ apps: false })).toBe("Its local state: placement and tag");
    expect(hasAppSettings({ onCodex: false, grants: 0 })).toBe(true);
    expect(hasAppSettings({ onCodex: true, grants: 0 })).toBe(false);
    // Moved from Claude with its grants: they go with the delete, so the dialog names them.
    expect(hasAppSettings({ onCodex: true, grants: 2 })).toBe(true);
    // The app-tool record stays for every Bot: "if it had apps" is true of each one.
    expect(deleteKeptLines({ managed: true, transcripts, codex: true }).at(-1)).toBe("The record of which app tools it used (names and times, no contents), if it had apps");
  });
});
