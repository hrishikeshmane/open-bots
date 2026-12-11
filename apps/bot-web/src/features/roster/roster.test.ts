import { findTemplate, FIRST_RUN_COPY, FIRST_RUN_START, firstRunNoticed, type FirstRunFacts } from "@open-bots/bot-kit/bots";
import { toRosterRow } from "@open-bots/bot-kit/roster";
import type { ThreadSummary } from "@open-bots/t3-adapter";
import { describe, expect, it } from "vite-plus/test";

import type { Command } from "../../app/registry/types";
import { browserReserved, shortcutSheetGroups } from "../../app/shell/shortcutSheet";
import { rowKey, stopNotice, toRosterInput, unreadRows } from "./model";
import { avatarBadge } from "./rowView";

const command = (id: string, title: string, shortcut: string | undefined, group = "Navigation"): Command => ({ id, title, group, ...(shortcut ? { shortcut } : {}), run: () => {} });

describe("shortcut sheet", () => {
  it("groups by palette group, joins second keys and collapses numbered series", () => {
    const pinned = Array.from({ length: 9 }, (_, index) => command(`roster.pinned-${index + 1}`, `Open pinned Bot ${index + 1}`, `mod+${index + 1}`, "Bots"));
    const groups = shortcutSheetGroups([
      command("home.go", "Go home", "alt+h"),
      command("navigation.palette", "Open command palette", "mod+k"),
      command("roster.go-home", "Go home", "g h"),
      command("bots.new-blank", "New blank Bot", undefined, "Bots"),
      command("bots.new", "New Bot…", "mod+n", "Bots"),
      ...pinned,
    ]);
    expect(groups).toEqual([
      {
        title: "Navigation",
        rows: [
          { id: "home.go", title: "Go home", shortcuts: ["alt+h", "g h"], range: null, reserved: null },
          { id: "navigation.palette", title: "Open command palette", shortcuts: ["mod+k"], range: null, reserved: null },
        ],
      },
      {
        title: "Bots",
        rows: [
          { id: "bots.new", title: "New Bot…", shortcuts: ["mod+n"], range: null, reserved: "opens a browser window" },
          { id: "roster.pinned-1", title: "Open pinned Bot", shortcuts: ["mod+1", "mod+9"], range: "1–9", reserved: "switches browser tabs" },
        ],
      },
    ]);
  });

  it("does not collapse unrelated numbered titles", () => {
    const groups = shortcutSheetGroups([command("a", "Layout 1", "alt+1"), command("b", "Layout 3", "alt+3"), command("c", "Theme 4", "alt+4")]);
    expect(groups[0]?.rows.map((row) => [row.title, row.range])).toEqual([
      ["Layout 1", null],
      ["Layout 3", null],
      ["Theme 4", null],
    ]);
  });

  it("knows which chords a browser tab never delivers", () => {
    expect(browserReserved("mod+1")).toBe("switches browser tabs");
    expect(browserReserved("mod+t")).toBe("opens a browser tab");
    expect(browserReserved("mod+k")).toBeNull();
    expect(browserReserved("mod+\\")).toBeNull();
    expect(browserReserved("alt+arrowup")).toBeNull();
    expect(browserReserved("g h")).toBeNull();
    expect(browserReserved("mod+banana")).toBeNull();
  });
});

describe("roster records", () => {
  it("maps a directory record to the roster's plain input", () => {
    const input = toRosterInput({
      slug: "chief",
      project: null,
      homeThread: null,
      spec: { name: "Chief of Staff", avatar: { shape: "squircle", color: "#7c6cf2" } },
      state: { placement: { section: "Daily", pinned: true, hidden: false, label: "Primary" } },
    });
    expect(input).toEqual({
      slug: "chief",
      name: "Chief of Staff",
      label: "Primary",
      avatar: { shape: "squircle", color: "#7c6cf2", glyph: null },
      placement: { section: "Daily", pinned: true, hidden: false },
      thread: null,
      handoffs: null,
      primary: false,
    });
    expect(toRosterInput({ slug: "x", project: null, homeThread: null, spec: null, state: null })).toMatchObject({ name: "x", avatar: null, placement: { section: null, pinned: false, hidden: false } });
  });

  it("names a Bot whose bot.json isn't read yet as it last showed, never by its slug", () => {
    const record = { slug: "level-check", project: null, homeThread: null, state: null };
    toRosterInput({ ...record, spec: { name: "Level Check", avatar: { shape: null, color: null } } });
    expect(toRosterInput({ ...record, spec: null }).name).toBe("Level Check");
  });

  it("says a Codex run the launcher stopped for a refused model failed, not the last message (fix-codex-modelnotfound follow-up 5)", () => {
    const RUN = "run:thread:t1:ordinal:2";
    const message = "The model `gpt-6.1-sol` does not exist or you do not have access to it.";
    const homeThread = { id: "t1", updatedAt: "2026-10-29T04:06:06.000Z", status: "interrupted", latestRunId: RUN, lastError: null, latestRunCompletedAt: "2026-10-29T04:06:06.000Z", hasPendingApprovals: false, hasPendingUserInput: false } as unknown as ThreadSummary;
    const record = { slug: "honest-codex", project: null, homeThread, spec: null, state: null };
    const preview = { messageId: "m2", role: "user", text: "Say hello again.", at: null, fromUser: true, streaming: false, codexRunFailure: { runId: RUN, message } };
    const row = toRosterRow(toRosterInput(record, preview));
    expect([row.status, row.statusLine]).toEqual(["error", "Model not available"]);
    // A person's Stop (no failure), or a failure of an older run, keeps the shell's word.
    expect(toRosterRow(toRosterInput(record, { ...preview, codexRunFailure: null })).statusLine).toBe("You: Say hello again.");
    expect(toRosterRow(toRosterInput(record, { ...preview, codexRunFailure: { runId: "run:older", message } })).statusLine).toBe("You: Say hello again.");
  });

  it("previews OpenBot's first run as its last line, never \"No messages yet\" (its rows are ours, not T3's)", () => {
    const homeThread = { id: "t1", updatedAt: "2026-10-21T00:00:00.000Z", status: "idle", hasPendingApprovals: false, hasPendingUserInput: false } as unknown as ThreadSummary;
    const record = (firstRun: typeof FIRST_RUN_START | undefined) => ({
      slug: "openbot",
      project: null,
      homeThread,
      spec: null,
      state: { placement: { section: null, pinned: false, hidden: false }, firstRun },
    });
    const nothing: FirstRunFacts = { connected: [], connectable: [], appsHere: true, otherBots: 0 };
    const line = (firstRun: typeof FIRST_RUN_START | undefined, preview: Parameters<typeof toRosterInput>[1], facts: FirstRunFacts | null = nothing) =>
      toRosterRow(toRosterInput(record(firstRun), preview, null, false, facts)).statusLine;
    const cut = (shown: string, full: string) => shown === full || (shown.endsWith("…") && full.startsWith(shown.slice(0, -1)));
    // The card's question is the last thing the chat shows; while the facts are read, the hello.
    expect(line(FIRST_RUN_START, null)).toBe(FIRST_RUN_COPY.question);
    // A brand-new install's only Bot is calm: its card's question is no "waiting on you" ring.
    const firstRow = toRosterRow(toRosterInput(record(FIRST_RUN_START), null, null, true, nothing));
    expect(firstRow.waitingOnYou).toBe(false);
    expect(avatarBadge(firstRow)).toBe("primary");
    // Once the person has sent something the chat's own last message counts again, as for any Bot.
    expect(toRosterRow(toRosterInput(record(FIRST_RUN_START), { messageId: "m1", role: "assistant", text: "Which inbox should I look at first?", fromUser: false } as never, null, true, nothing)).waitingOnYou).toBe(true);
    expect(cut(line(FIRST_RUN_START, null, null), FIRST_RUN_COPY.hello("OpenBot"))).toBe(true);
    // An install half-way through the old script previews the new one.
    expect(line({ script: "openbot", step: "bot-name", ownerName: "Ada" }, null)).toBe(FIRST_RUN_COPY.question);
    // Done (the card gone): what it saw.
    expect(cut(line({ script: "openbot", step: "done", at: "2026-10-21T00:00:00.000Z", skipped: true }, null), firstRunNoticed(nothing))).toBe(true);
    // A real message is newer than the script; unknown stays blank; no first run is still empty.
    expect(line(FIRST_RUN_START, { messageId: "m1", role: "assistant", text: "Hello there", fromUser: false } as never)).toBe("Hello there");
    expect(line(FIRST_RUN_START, undefined)).toBe("");
    expect(line(undefined, null)).toBe("No messages yet");
  });

  it("previews a new template Bot's hello as its last line, and never as waiting on you: it asked nothing (Q-32)", () => {
    const triage = findTemplate("inbox-triage")!;
    const homeThread = { id: "t1", updatedAt: "2026-10-21T00:00:00.000Z", status: "idle", hasPendingApprovals: false, hasPendingUserInput: false } as unknown as ThreadSummary;
    const install = { specId: "inbox-triage", source: { kind: "template", uri: "template:inbox-triage" }, at: "2026-10-21T00:00:00.000Z" } as never;
    const record = (intro: { readonly status: "pending" | "sent" | "skipped" } | undefined) => ({
      slug: "inbox-triage",
      project: null,
      homeThread,
      spec: { name: "Inbox Triage", avatar: { shape: null, color: null } },
      state: { placement: { section: null, pinned: false, hidden: false }, intro, install },
    });
    const row = (intro: Parameters<typeof record>[0]) => toRosterRow(toRosterInput(record(intro), null));
    const pending = row({ status: "pending" });
    expect(pending.statusLine).toBe(triage.start);
    expect(JSON.stringify(pending)).not.toMatch(/Has a question/);
    // Not even the quiet "waiting on you" ring, though its line may read like a question.
    expect(pending.waitingOnYou).toBe(false);
    const asking = toRosterRow(toRosterInput({ ...record({ status: "pending" }), slug: "study-buddy", state: { ...record({ status: "pending" }).state, install: { ...(install as object), source: { kind: "template", uri: "template:study-buddy" } } as never } }, null));
    expect(asking.statusLine).toBe("What are you learning right now?");
    expect(asking.waitingOnYou).toBe(false);
    // Skipped, or an intro turn from before the hello: as any chat with no message.
    expect(row({ status: "skipped" }).statusLine).toBe("No messages yet");
    expect(row(undefined).statusLine).toBe("No messages yet");
  });

  it("says a Stop paused handoffs for all Bots, with Turn back on on a computer and where to on a phone (QA v0.2)", () => {
    const base = { stopped: ["Research Analyst"], failed: [], error: null, pauseProblem: null, phone: false };
    // A short title, the pause as its description (one long line wrapped to four at 390).
    const paused = "Handoffs are paused for all Bots until you turn them back on.";
    expect(stopNotice(base)).toEqual({ title: "Stopped Research Analyst", description: paused, tone: "info", turnBackOn: true });
    expect(stopNotice({ ...base, stopped: ["A", "B"] }).title).toBe("Stopped 2 Bots");
    expect(stopNotice({ ...base, phone: true })).toEqual({ title: "Stopped Research Analyst", description: "Handoffs are paused for all Bots until you turn them back on from your computer.", tone: "info", turnBackOn: false });
    expect(stopNotice({ ...base, pauseProblem: "the launcher didn't answer" })).toEqual({ title: "Stopped Research Analyst, but OpenBots couldn't pause handoffs (the launcher didn't answer).", description: null, tone: "error", turnBackOn: false });
    expect(stopNotice({ ...base, failed: ["Scout"], error: "it already stopped" })).toEqual({ title: "Couldn't stop Scout: it already stopped", description: paused, tone: "error", turnBackOn: false });
    // Stop all with no Bot working says the banner's pause line too (QA v0.5).
    expect(stopNotice({ ...base, stopped: [], rooms: true })).toEqual({ title: "Stopped your group chats", description: paused, tone: "info", turnBackOn: true });
    expect(stopNotice({ ...base, stopped: [] })).toEqual({ title: "Stopped the handoffs", description: paused, tone: "info", turnBackOn: true });
    expect(stopNotice({ ...base, stopped: [], rooms: true, pauseProblem: "boom" })).toEqual({ title: "Couldn't stop the handoffs: boom", description: null, tone: "error", turnBackOn: false });
  });

  it("carries the ledger's lines for the Bot (a tap the owner owes, an answer it waits for)", () => {
    const handoffs = { waiting: "Waits for you · Handoff to Inbox Concierge", awaiting: null };
    expect(toRosterInput({ slug: "x", project: null, homeThread: null, spec: null, state: null }, undefined, handoffs).handoffs).toBe(handoffs);
  });

  it("leaves Bots that wait on the user out of Mark all read (reading does not answer them)", () => {
    const row = (slug: string, status: "needs-you" | "unread" | "idle", unread: boolean) => ({ slug, status, unread, threadId: `${slug}-t` }) as never;
    expect(unreadRows([row("a", "needs-you", true), row("b", "unread", true), row("c", "idle", false)]).map((r: { slug: string }) => r.slug)).toEqual(["b"]);
  });
});

describe("keys inside a roster row (one tab stop per row, QA-032)", () => {
  const key = (name: string, mods: Partial<{ shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }> = {}) => ({
    key: name,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    ...mods,
  });
  it("moves between the link and its buttons with the arrows, and back with Esc", () => {
    expect(rowKey(key("ArrowRight"), 0, 3)).toEqual({ focus: 1 });
    expect(rowKey(key("ArrowRight"), 1, 3)).toEqual({ focus: 2 });
    expect(rowKey(key("ArrowRight"), 2, 3)).toBeNull();
    expect(rowKey(key("ArrowLeft"), 2, 3)).toEqual({ focus: 1 });
    expect(rowKey(key("ArrowLeft"), 0, 3)).toBeNull();
    expect(rowKey(key("Escape"), 2, 3)).toEqual({ focus: 0 });
    // Esc on the link is the page's (closing panes), not the row's.
    expect(rowKey(key("Escape"), 0, 3)).toBeNull();
  });
  it("opens the actions with Shift+F10 or the context-menu key, and leaves chords alone", () => {
    expect(rowKey(key("F10", { shiftKey: true }), 0, 3)).toEqual({ menu: true });
    expect(rowKey(key("ContextMenu"), 1, 3)).toEqual({ menu: true });
    expect(rowKey(key("F10"), 0, 3)).toBeNull();
    // ⌥↑ / ⌥↓ (previous / next Bot) and other chords stay global.
    expect(rowKey(key("ArrowRight", { altKey: true }), 0, 3)).toBeNull();
    expect(rowKey(key("ArrowDown", { altKey: true }), 0, 3)).toBeNull();
    expect(rowKey(key("Enter"), 0, 3)).toBeNull();
  });
});
