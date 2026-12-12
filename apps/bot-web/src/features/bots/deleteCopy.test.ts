import { describe, expect, it } from "vite-plus/test";

import { channelDeleteLines, deleteKeptLines, deleteLeftoversNotice, formatBytes, slackDeleteLines, transcriptsLine } from "./deleteCopy";

const info = (overrides = {}) => ({ sessions: 2, files: 6, providerLogs: 3, bytes: 872_000, kept: [] as ReadonlyArray<string>, ...overrides });

describe("the delete dialog's account of the conversation (RC-09)", () => {
  it("names the transcripts and the server's logs that go, with their size", () => {
    expect(transcriptsLine(info())).toBe("Claude's transcripts of its 2 sessions and the server's logs of its chat (872 KB), outside the folder");
    expect(transcriptsLine(info({ sessions: 1, providerLogs: 0, bytes: 1_400_000 }))).toBe("Claude's transcript of its session (1.4 MB), outside the folder");
    expect(transcriptsLine(info({ sessions: 0, files: 1, providerLogs: 0, bytes: 2_000 }))).toBe("Claude's transcripts of its sessions (2 KB), outside the folder");
    expect(transcriptsLine(info({ sessions: 0, files: 0, bytes: 900 }))).toBe("The server's logs of its chat (900 B), outside the folder");
    expect(transcriptsLine(info({ sessions: 0, files: 0, providerLogs: 0, bytes: 0 }))).toBeNull();
    expect(transcriptsLine(null)).toBeNull();
    expect(transcriptsLine(undefined)).toBeNull();
  });

  it("names a Codex Bot's session logs that go, and says its databases keep a copy (FI-05)", () => {
    expect(transcriptsLine(info({ sessions: 0, files: 0, providerLogs: 1, codexSessions: 1, bytes: 66_100 }))).toBe("Codex's log of its session and the server's logs of its chat (66 KB), outside the folder");
    expect(transcriptsLine(info({ codexSessions: 3 }))).toBe("Claude's transcripts of its 2 sessions, Codex's logs of its 3 sessions and the server's logs of its chat (872 KB), outside the folder");
    expect(transcriptsLine(info({ sessions: 0, files: 0, providerLogs: 0, codexSessions: 2, bytes: 1_000 }))).toBe("Codex's logs of its 2 sessions (1 KB), outside the folder");
    const codexKept = "Its chats' copy in Codex's own databases (chat list and history, in the codex-bots home): Codex can't erase a chat, and OpenBots doesn't edit them";
    expect(deleteKeptLines({ managed: true, transcripts: info({ codexSessions: 1 }) })).toContain(codexKept);
    // A Codex Bot whose logs are already gone still has its databases' copy.
    expect(deleteKeptLines({ managed: true, transcripts: info(), codex: true })).toContain(codexKept);
    expect(deleteKeptLines({ managed: true, transcripts: info() })).not.toContain(codexKept);
    expect(deleteKeptLines({ managed: false, transcripts: info(), codex: true })[0]).toBe("Claude's transcripts and Codex's session logs of its chats, filed under that folder");
  });

  it("says what stays: the server's note of the chat and the app-tool record always, the transcripts when they can't go", () => {
    // Server 0.1.15 purges a deleted chat's messages, runs and title (its thread-content.purge
    // effect): only the chat's ids and times stay, so the dialog never says its copy is kept.
    const always = ["A note in the server's database that the chat existed (its ids and times): the server erases a deleted chat's messages", "The record of which app tools it used (names and times, no contents), if it had apps"];
    expect(deleteKeptLines({ managed: true, transcripts: info() })).toEqual(always);
    expect(deleteKeptLines({ managed: false, transcripts: info() })).toEqual(["Claude's transcripts of its chats, filed under that folder", ...always]);
    expect(deleteKeptLines({ managed: true, transcripts: undefined })[0]).toMatch(/too old to remove them/);
    expect(deleteKeptLines({ managed: true, transcripts: null })[0]).toMatch(/couldn't list them/);
    expect(deleteKeptLines({ managed: true, transcripts: info({ kept: ["/s/claude-bots/projects/-x is a symlink"] }) })[0]).toBe("Part of its transcripts: /s/claude-bots/projects/-x is a symlink");
    expect(deleteKeptLines({ managed: true, transcripts: info({ kept: ["a", "b"] }) })[0]).toMatch(/^Part of its transcripts: 2 entries/);
  });

  it("tells after the delete what the launcher couldn't remove", () => {
    expect(deleteLeftoversNotice(null)).toBeNull();
    expect(deleteLeftoversNotice({ sessions: 1, removed: 3, providerLogs: 1, bytes: 10, kept: [] })).toBeNull();
    expect(deleteLeftoversNotice({ sessions: 1, removed: 3, providerLogs: 1, bytes: 10, kept: ["x is a symlink", "y: EACCES"] })).toBe("Deleted, but 2 parts of its transcripts stayed: x is a symlink …");
  });

  it("names the Slack chat that goes and what stays in Slack (QA design note, P3-4)", () => {
    expect(slackDeleteLines({ bound: false, hasChat: false })).toEqual({ goes: null, kept: null });
    expect(slackDeleteLines({ bound: true, hasChat: true })).toEqual({
      goes: "Its Slack chat, and this computer's copy of what you sent it from Slack",
      kept: "Your DM in Slack (Slack keeps its copy) and the Slack connection: it waits until you pick another Bot in Settings › Channels",
    });
    expect(slackDeleteLines({ bound: false, hasChat: true }).kept).toBe("Your DM in Slack: Slack keeps its copy");
    // Telegram's the same way (M2).
    expect(channelDeleteLines("telegram", { bound: true, hasChat: true })).toEqual({
      goes: "Its Telegram chat, and this computer's copy of what you sent it from Telegram",
      kept: "Your chat in Telegram (Telegram keeps its copy) and the Telegram connection: it waits until you pick another Bot in Settings › Channels",
    });
    expect(channelDeleteLines("telegram", { bound: false, hasChat: false })).toEqual({ goes: null, kept: null });
  });

  it("formats sizes like a file manager", () => {
    expect([formatBytes(0), formatBytes(999), formatBytes(1000), formatBytes(604_123), formatBytes(9_950_000), formatBytes(12_300_000_000)]).toEqual(["0 B", "999 B", "1 KB", "604 KB", "10 MB", "12 GB"]);
  });
});
