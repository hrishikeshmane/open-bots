import type { ChatQuestion } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { approvalActions, approvalOutcomeLabel, approvalRequestView } from "./approvals.ts";
import { composerKeyAction, composerPlaceholder, draftChangedSince, PHONE_PLACEHOLDER_CHARS, REDIRECT_PHONE_HINT, REDIRECT_SEND_LABEL, redirectDeniesLine, redirectPlaceholder, resolveDispatch, shortBotName } from "./composer.ts";
import { classifyConnectorTool, connectorActionLabel, connectorTool, parseToolName } from "./connectors.ts";
import { displayRecipient, presentOutboundDraft } from "./drafts.ts";
import { clampMessage, dayCaption, dayKey, formatClock, formatDuration, formatWorkingTimer, isoAt, liveThoughtLine, MESSAGE_CLAMP_CHARS, previousDayKey } from "./format.ts";
import { answerPreview, buildAnswers, optionIndexForKey, optionLetter, questionTakesFocus, setCustomAnswer, toggleOption } from "./questions.ts";
import { describeSchedule } from "./schedule.ts";
import { stepFor } from "./steps.ts";

describe("tool names (fidelity gap 1, 2)", () => {
  it("parses Claude, ACP/Codex and bare spellings", () => {
    expect(parseToolName("mcp__connectors__gmail_send")).toEqual({ server: "connectors", tool: "gmail_send" });
    expect(parseToolName("connectors.gmail_send")).toEqual({ server: "connectors", tool: "gmail_send" });
    expect(parseToolName("t3-code.schedule_task")).toEqual({ server: "t3-code", tool: "schedule_task" });
    expect(parseToolName("Read")).toEqual({ server: null, tool: "Read" });
    expect(parseToolName("Summarize venues")).toEqual({ server: null, tool: "Summarize venues" });
  });

  it("takes the app from the <app>_ prefix, longest known first", () => {
    expect(connectorTool("connectors.gmail_users_messages_send")?.app.label).toBe("Gmail");
    expect(connectorTool("mcp__connectors__google_calendar_events_insert")).toMatchObject({ app: { slug: "google_calendar", label: "Calendar" }, action: "events_insert" });
    expect(connectorTool("connectors.acme_widgets_list")).toMatchObject({ app: { slug: "acme", label: "Acme", kind: "other" }, action: "widgets_list" });
    expect(connectorTool("connectors.connectors_status")).toBeNull();
    expect(connectorTool("t3-code.schedule_task")).toBeNull();
    expect(connectorTool("gmail_send")?.app.label).toBe("Gmail");
    expect(connectorTool("Summarize venues")).toBeNull();
  });

  it("mirrors connectors-mcp's outbound heuristics by name", () => {
    const cls = (name: string) => classifyConnectorTool(connectorTool(`connectors.${name}`)!);
    expect(cls("gmail_users_messages_send")).toBe("outbound");
    expect(cls("slack_chat_post_message")).toBe("outbound");
    expect(cls("gmail_users_messages_list")).toBe("read");
    expect(cls("calendar_freebusy_query")).toBe("read");
    expect(cls("gmail_users_drafts_create")).toBe("write");
    expect(cls("notion_pages_delete")).toBe("destructive");
    expect(cls("stripe_refunds_create")).toBe("financial");
    expect(cls("slack_reactions_add")).toBe("outbound");
  });

  it("labels connector actions", () => {
    const label = (name: string, tense?: "past") => connectorActionLabel(connectorTool(`connectors.${name}`)!, tense);
    expect(label("gmail_users_messages_list")).toBe("list messages");
    expect(label("gmail_users_messages_send")).toBe("send message");
    expect(label("gmail_users_messages_send", "past")).toBe("Sent message");
    expect(label("slack_chat_post_message")).toBe("post message");
    expect(label("calendar_freebusy_query", "past")).toBe("Checked freebusy");
  });
});

describe("drafts", () => {
  it("builds an email card from the tool input", () => {
    const draft = presentOutboundDraft("connectors.gmail_users_messages_send", {
      kind: "object",
      value: { userId: "me", to: "Lilet Park <lilet@northwind.example>", subject: "Re: Q4 renewal", body: "Hi Lilet" },
    });
    expect(draft).toMatchObject({ kind: "email", title: "New email", to: "Lilet Park <lilet@northwind.example>", subject: "Re: Q4 renewal", body: "Hi Lilet", sendLabel: "Send" });
    expect(displayRecipient(draft!.to!)).toBe("Lilet Park");
    expect(displayRecipient("a@b.c, \"Ana B\" <ana@b.c>")).toBe("a@b.c, Ana B");
  });

  it("builds a post card, and nothing for reads or other servers", () => {
    expect(presentOutboundDraft("mcp__connectors__slack_chat_post_message", { kind: "object", value: { channel: "#team-ops", text: "Shipped" } })).toMatchObject({
      kind: "message",
      title: "Post in #team-ops?",
      subtitle: "Nothing posts until you approve",
      sendLabel: "Post",
      body: "Shipped",
    });
    expect(presentOutboundDraft("connectors.gmail_users_messages_list", { kind: "object", value: {} })).toBeNull();
    expect(presentOutboundDraft("Bash", { kind: "object", value: { command: "rm -rf /" } })).toBeNull();
  });

  it("leaves the app's name to the card's chip: never in the title or the line under it", () => {
    const cases = [
      ["connectors.slack_chat_post_message", { channel: "#team-ops", text: "Shipped" }],
      ["connectors.github_issues_create_comment", { owner: "acme", repo: "web", issue_number: 42, body: "Fixed" }],
      ["connectors.gmail_users_messages_send", { to: "lilet@northwind.example", subject: "Q4", body: "Hi" }],
    ] as const;
    for (const [tool, value] of cases) {
      const draft = presentOutboundDraft(tool, { kind: "object", value })!;
      expect(`${draft.title} ${draft.subtitle}`).not.toContain(draft.app.label);
    }
    expect(presentOutboundDraft("connectors.github_issues_create_comment", { kind: "object", value: { body: "Fixed" } })).toMatchObject({ kind: "generic", title: "Send this?", subtitle: "Nothing leaves until you approve" });
  });

  it("still recognises a draft whose input was cut on the wire", () => {
    expect(presentOutboundDraft("connectors.gmail_users_messages_send", { kind: "truncated", preview: "{\"to\":…" })).toMatchObject({ kind: "email", body: null });
  });
});

describe("approvals", () => {
  it("offers Allow once, Allow this session and Deny; session only when the policy allows", () => {
    expect(approvalActions({ options: null, sessionAllowed: true }).map((action) => action.label)).toEqual(["Allow once", "Allow this session", "Deny"]);
    expect(approvalActions({ options: null, sessionAllowed: false }).map((action) => action.decision)).toEqual(["accept", "decline"]);
  });

  it("a Claude Bot's file change says what the session grant covers: Allow edits this session (RC3-08)", () => {
    expect(approvalActions({ options: null, sessionAllowed: true, editsForSession: true }).map((action) => action.label)).toEqual(["Allow once", "Allow edits this session", "Deny"]);
    expect(approvalActions({ options: [{ decision: "accept", label: "Yes", warning: null }, { decision: "acceptForSession", label: "Session", warning: null }, { decision: "decline", label: "No", warning: null }], sessionAllowed: true, editsForSession: true }).find((action) => action.decision === "acceptForSession")?.label).toBe("Allow edits this session");
    // Not offered at all when the policy refuses it.
    expect(approvalActions({ options: null, sessionAllowed: false, editsForSession: true }).map((action) => action.decision)).toEqual(["accept", "decline"]);
  });

  it("never offers acceptAlways or cancel, even when advertised", () => {
    const actions = approvalActions({
      options: [
        { decision: "accept", label: "Yes", warning: null },
        { decision: "acceptAlways", label: "Always", warning: null },
        { decision: "decline", label: "No", warning: "It stops" },
        { decision: "cancel", label: "Cancel", warning: null },
      ],
      sessionAllowed: true,
    });
    expect(actions.map((action) => [action.decision, action.label, action.warning])).toEqual([
      ["accept", "Allow once", null],
      ["decline", "Deny", "It stops"],
    ]);
  });

  it("names outcomes", () => {
    expect(approvalOutcomeLabel("accept", "resolved")).toBe("Allowed");
    expect(approvalOutcomeLabel("decline", "resolved")).toBe("Denied");
    expect(approvalOutcomeLabel(null, "expired")).toBe("Expired");
  });
});

const question = (overrides: Partial<ChatQuestion> = {}): ChatQuestion => ({
  id: "venue",
  header: "Venue",
  question: "Which?",
  options: [
    { label: "Lisbon", description: "", value: "lisbon" },
    { label: "Porto", description: "", value: "porto" },
  ],
  multiSelect: false,
  allowCustomAnswer: true,
  required: true,
  initialAnswer: null,
  ...overrides,
});

describe("questions", () => {
  it("letters options and maps keys back", () => {
    expect([0, 1, 25, 26].map(optionLetter)).toEqual(["A", "B", "Z", "AA"]);
    expect(optionIndexForKey("b", 3)).toBe(1);
    expect(optionIndexForKey("d", 3)).toBe(-1);
  });

  it("answers with option values; custom text wins; multi-select toggles", () => {
    const single = question();
    let draft = toggleOption(single, undefined, "porto");
    expect(buildAnswers([single], { venue: draft })).toEqual({ venue: "porto" });
    draft = setCustomAnswer(single, draft, "Remote");
    expect(buildAnswers([single], { venue: draft })).toEqual({ venue: "Remote" });
    const multi = question({ multiSelect: true });
    const both = toggleOption(multi, toggleOption(multi, undefined, "lisbon"), "porto");
    expect(buildAnswers([multi], { venue: both })).toEqual({ venue: ["lisbon", "porto"] });
    expect(buildAnswers([multi], { venue: toggleOption(multi, both, "lisbon") })).toEqual({ venue: ["porto"] });
  });

  it("waits for required answers; ignores custom text when the provider disallows it", () => {
    expect(buildAnswers([question()], {})).toBeNull();
    expect(buildAnswers([question({ required: false })], {})).toEqual({ venue: "" });
    const strict = question({ allowCustomAnswer: false });
    expect(buildAnswers([strict], { venue: { selected: [], custom: "anything" } })).toBeNull();
  });

  it("previews answers with option labels", () => {
    expect(answerPreview([question()], { venue: "porto" })).toBe("Porto");
    expect(answerPreview([question(), question({ id: "n", header: "Notes" })], { venue: "lisbon", n: "Vegan" })).toBe("Venue: Lisbon · Notes: Vegan");
  });
});

describe("composer keys", () => {
  const key = (k: string, extra: Partial<{ shiftKey: boolean; mod: boolean; altKey: boolean; isComposing: boolean; repeat: boolean }> = {}) => ({
    key: k,
    shiftKey: false,
    altKey: false,
    mod: false,
    isComposing: false,
    ...extra,
  });
  const idle = { empty: false, running: false, caretAtStart: false };

  it("maps the keyboard map", () => {
    expect(composerKeyAction(key("Enter"), idle)).toBe("send");
    expect(composerKeyAction(key("Enter", { shiftKey: true }), idle)).toBe("newline");
    expect(composerKeyAction(key("Enter", { mod: true }), idle)).toBe("send-alternate");
    expect(composerKeyAction(key("Enter", { isComposing: true }), idle)).toBeNull();
    expect(composerKeyAction(key(".", { mod: true }), { ...idle, running: true })).toBe("stop");
    expect(composerKeyAction(key(".", { mod: true }), idle)).toBeNull();
    expect(composerKeyAction(key("Escape"), idle)).toBe("blur");
    expect(composerKeyAction(key("ArrowUp"), { empty: true, running: false, caretAtStart: true })).toBe("recall");
    expect(composerKeyAction(key("ArrowUp"), { empty: false, running: false, caretAtStart: true })).toBeNull();
  });

  it("keeps Return for a new line while the on-screen keyboard is up (T3 #21763)", () => {
    const keyboard = { ...idle, softKeyboardOpen: true };
    expect(composerKeyAction(key("Enter"), keyboard)).toBe("newline");
    expect(composerKeyAction(key("Enter"), { ...keyboard, running: true })).toBe("newline");
    expect(composerKeyAction(key("Enter", { shiftKey: true }), keyboard)).toBe("newline");
    // A paired keyboard's ⌘/Ctrl+Enter still sends (the other way while a run is active).
    expect(composerKeyAction(key("Enter", { mod: true }), keyboard)).toBe("send-alternate");
    expect(composerKeyAction(key("Enter", { isComposing: true }), keyboard)).toBeNull();
    // Closed (a narrow desktop window, a hardware keyboard): Enter sends as before.
    expect(composerKeyAction(key("Enter"), { ...idle, softKeyboardOpen: false })).toBe("send");
  });

  it("never sends on the Enter that commits IME text (Safari: keyCode 229 with isComposing false)", () => {
    expect(composerKeyAction({ ...key("Enter"), keyCode: 229 }, idle)).toBeNull();
    expect(composerKeyAction({ ...key("Enter", { mod: true }), keyCode: 229 }, idle)).toBeNull();
    expect(composerKeyAction({ ...key("Enter"), keyCode: 13 }, idle)).toBe("send");
  });

  it("never sends again on a held key's auto-repeat", () => {
    expect(composerKeyAction(key("Enter", { repeat: true }), idle)).toBeNull();
    expect(composerKeyAction(key("Enter", { mod: true, repeat: true }), idle)).toBeNull();
  });

  it("steers or queues while a run is active", () => {
    expect(resolveDispatch({ running: false, alternate: true, canSteer: true })).toBe("start");
    expect(resolveDispatch({ running: true, alternate: false, canSteer: true })).toBe("steer");
    expect(resolveDispatch({ running: true, alternate: true, canSteer: true })).toBe("queue");
    expect(resolveDispatch({ running: true, alternate: false, canSteer: false })).toBe("queue");
  });
});

describe("format", () => {
  it("formats durations like T3", () => {
    expect(formatDuration(4_200)).toBe("4.2s");
    expect(formatDuration(48_000)).toBe("48s");
    expect(formatDuration(72_000)).toBe("1m 12s");
    expect(formatWorkingTimer(12_400)).toBe("12s");
    expect(formatWorkingTimer(72_400)).toBe("1m 12s");
  });

  it("takes the first sentence of a thought", () => {
    expect(liveThoughtLine("Checking your calendar. Then the inbox.")).toBe("Checking your calendar.");
    expect(liveThoughtLine("**Comparing venues**\nLisbon vs Porto")).toBe("Comparing venues");
  });

  it("captions days", () => {
    const now = Date.parse("2026-10-14T12:00:00Z");
    expect(dayCaption(Date.parse("2026-10-14T08:00:00Z"), now, "en-US", "UTC")).toBe("Today");
    expect(dayCaption(Date.parse("2026-10-13T08:00:00Z"), now, "en-US", "UTC")).toBe("Yesterday");
    expect(dayCaption(Date.parse("2026-10-10T08:00:00Z"), now, "en-US", "UTC")).toBe("Saturday");
    expect(dayCaption(Date.parse("2026-09-01T08:00:00Z"), now, "en-US", "UTC")).toBe("Sep 1");
  });

  it("says Yesterday by the calendar, also just after the midnight that ends a 23-hour day", () => {
    // New York: DST starts 2026-03-08 (a 23-hour day). 00:30 on the 9th is 23.5 hours after 00:15 on the 8th.
    const now = Date.parse("2026-03-09T04:30:00Z");
    expect(dayCaption(Date.parse("2026-03-08T05:15:00Z"), now, "en-US", "America/New_York")).toBe("Yesterday");
    expect(dayCaption(Date.parse("2026-03-08T04:45:00Z"), now, "en-US", "America/New_York")).toBe("Saturday");
    // And after the 25-hour day that ends it (2026-11-01).
    const after = Date.parse("2026-11-02T23:30:00Z");
    expect(dayCaption(Date.parse("2026-11-01T04:30:00Z"), after, "en-US", "America/New_York")).toBe("Yesterday");
    expect(previousDayKey("2026-03-01")).toBe("2026-02-28");
    expect(previousDayKey("2028-03-01")).toBe("2028-02-29");
    expect(previousDayKey("2027-01-01")).toBe("2026-12-31");
  });

  it("gives the same clocks and days from its cache as from Intl, across midnights and DST", () => {
    const zones = ["UTC", "America/Los_Angeles", "Asia/Kolkata", "Australia/Lord_Howe", "Asia/Kathmandu"];
    // Around a DST change in each hemisphere and a local midnight, every 7 minutes (and twice).
    const starts = [Date.parse("2026-11-01T06:00:00Z"), Date.parse("2026-04-04T13:00:00Z"), Date.parse("2026-10-14T18:00:00Z")];
    for (const zone of zones) {
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
      const clock = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" });
      for (const start of starts) {
        for (let epoch = start; epoch < start + 8 * 3_600_000; epoch += 7 * 60_000 + 13_000) {
          for (let pass = 0; pass < 2; pass += 1) {
            expect(dayKey(epoch, zone)).toBe(day.format(epoch));
            expect(formatClock(isoAt(epoch), "en-US", zone)).toBe(clock.format(epoch));
          }
        }
      }
    }
    expect(formatClock(null)).toBeNull();
    expect(formatClock("not a date")).toBeNull();
  });

  it("describes routine schedules", () => {
    expect(describeSchedule({ type: "fixed_time", timeOfDay: "17:00", weekdays: [5] }, "en-US")).toBe("Fridays at 5:00 PM");
    expect(describeSchedule({ type: "fixed_time", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] }, "en-US")).toBe("Weekdays at 7:30 AM");
    expect(describeSchedule({ type: "daily", timeOfDay: "09:00", weekdays: null }, "en-US")).toBe("Every day at 9:00 AM");
    expect(describeSchedule({ type: "interval", everyMs: 7_200_000 })).toBe("Every 2 hours");
    expect(describeSchedule({ type: "cron" })).toBeNull();
  });
});

describe("steps for Claude built-ins (fidelity gap 7)", () => {
  const tool = (toolName: string, value: Record<string, unknown>, title: string | null = "Tool") =>
    ({
      id: `i-${toolName}`,
      kind: "tool",
      type: "dynamic_tool",
      status: "completed",
      title,
      toolName,
      t3Tool: null,
      t3ToolLabel: null,
      toolSource: null,
      input: { kind: "object", value },
      outputFailed: false,
      outputOmitted: false,
      outputIds: {},
      htmlRender: null,
    }) as never;

  it("labels Read, Grep, Glob and LS even when titled 'Tool'", () => {
    const line = (item: never) => {
      const step = stepFor(item)!;
      return [step.label, step.mono].filter(Boolean).join(" ");
    };
    expect(line(tool("Read", { file_path: "/w/notes/venues.csv" }))).toBe("Read venues.csv");
    expect(line(tool("Grep", { pattern: "TODO", path: "/w" }))).toBe("Searched for TODO");
    expect(line(tool("Glob", { pattern: "**/*.md" }))).toBe("Searched for **/*.md");
    expect(line(tool("LS", { path: "/w/offsite" }))).toBe("Listed offsite");
    expect(line(tool("Summarize", { rows: 2 }, null))).toBe("Summarize");
    expect(line(tool("mcp__connectors__gmail_users_messages_list", {}))).toBe("Listed messages");
    expect(stepFor(tool("mcp__connectors__gmail_users_messages_list", {}))!.app?.label).toBe("Gmail");
  });
});

describe("question card focus (QA-008)", () => {
  it("takes focus from nothing or an empty composer, never from typing or another control", () => {
    expect(questionTakesFocus({ kind: "body" })).toBe(true);
    expect(questionTakesFocus({ kind: "text-field", empty: true })).toBe(true);
    expect(questionTakesFocus({ kind: "text-field", empty: false })).toBe(false);
    expect(questionTakesFocus({ kind: "other" })).toBe(false);
  });
});

describe("approval full request (QA-001)", () => {
  const approval = { requestKind: "command", prompt: "connectors.notes_notes_create" };
  const toolLink = (input: unknown) => ({ how: "native", tool: { kind: "tool", toolName: "connectors.notes_notes_create", title: "notes notes create", input } }) as never;

  it("shows the tool and every argument, not just its name", () => {
    const view = approvalRequestView(approval, toolLink({ kind: "object", value: { title: "Vendor sync, Oct 14", body: "Northwind renewal agreed." } }));
    expect(view).toMatchObject({ tool: "connectors.notes_notes_create", kind: "command", prompt: null, inputLabel: "Arguments", inputTruncated: false });
    expect(JSON.parse(view.input!)).toEqual({ title: "Vendor sync, Oct 14", body: "Northwind renewal agreed." });
  });

  it("marks a trimmed input (over 16 KB) as a preview to fetch", () => {
    expect(approvalRequestView(approval, toolLink({ kind: "truncated", preview: "{\"body\": \"aaaa" }))).toMatchObject({ input: "{\"body\": \"aaaa", inputTruncated: true });
  });

  it("covers commands, file changes, and a prompt that says more", () => {
    const command = { how: "native", tool: { kind: "command", command: "rm -rf ./tmp/exports" } } as never;
    expect(approvalRequestView({ requestKind: "command", prompt: "Run `rm -rf ./tmp/exports`?" }, command)).toMatchObject({ tool: null, inputLabel: "Command", input: "rm -rf ./tmp/exports", prompt: "Run `rm -rf ./tmp/exports`?" });
    const edit = { how: "native", tool: { kind: "file_change", paths: ["a.md", "b/c.md"] } } as never;
    expect(approvalRequestView({ requestKind: "file-change", prompt: null }, edit)).toMatchObject({ inputLabel: "Files", input: "a.md\nb/c.md" });
    expect(approvalRequestView({ requestKind: "mcp-elicitation", prompt: "Allow Acme to read contacts?" }, null)).toMatchObject({ tool: null, input: null, inputLabel: null, prompt: "Allow Acme to read contacts?" });
  });
});

describe("long user messages (QA-033)", () => {
  it("shows short ones in full and clamps by lines or characters", () => {
    expect(clampMessage("hello\nthere")).toBeNull();
    const lines = Array.from({ length: 200 }, (_, index) => `line ${index + 1}`).join("\n");
    expect(clampMessage(lines)).toBe(Array.from({ length: 14 }, (_, index) => `line ${index + 1}`).join("\n"));
    const long = "word ".repeat(2_000);
    const cut = clampMessage(long)!;
    expect(cut.length).toBeLessThanOrEqual(MESSAGE_CLAMP_CHARS);
    expect(cut.endsWith(" ")).toBe(false);
  });

  it("never cuts a surrogate pair, and prefers a nearby line end", () => {
    const emoji = `${"a".repeat(9)}\u{1F600}rest`;
    expect(clampMessage(emoji, { chars: 10 })).toBe("a".repeat(9));
    const text = `${"x".repeat(80)}\n${"y".repeat(40)}`;
    expect(clampMessage(text, { chars: 100 })).toBe("x".repeat(80));
  });
});

describe("composer hint with a long Bot name (QA-040)", () => {
  const long = "qa1-Aleksandra Wiśniewska-Kowalczyk Christopher Alexander Montgomery III";
  it("cuts the name on whole code points, so a phone hint stays on one line", () => {
    expect(composerPlaceholder(long, "start", 12)).toBe("Message qa1-Aleksan…");
    expect(composerPlaceholder("Chief of Staff", "steer", 16)).toBe("Steer Chief of Staff…");
    expect(shortBotName("ab😀cdefgh", 4)).toBe("ab😀…");
    expect(shortBotName("Ana, Bot", 5)).toBe("Ana…");
    expect(composerPlaceholder(long, "start")).toBe(`Message ${shortBotName(long, 48)}`);
  });

  it("keeps a phone's whole line within PHONE_PLACEHOLDER_CHARS: a long lead-in gives the name less room, or none", () => {
    const phone = (line: string) => Array.from(line).length <= PHONE_PLACEHOLDER_CHARS;
    // 390 measured 239px of "Deny and redirect Research Sc…" in a 234px field (redirect-e2e).
    expect(redirectPlaceholder("Research Scout", 12, undefined, PHONE_PLACEHOLDER_CHARS)).toBe("Deny and redirect Research…");
    expect(redirectPlaceholder("Chief of Staff", 12, undefined, PHONE_PLACEHOLDER_CHARS)).toBe("Deny and redirect Chief of…");
    expect(redirectPlaceholder("Ana", 12, undefined, PHONE_PLACEHOLDER_CHARS)).toBe("Deny and redirect Ana…");
    expect(redirectPlaceholder("Research Scout", 12, { denies: ["Run a command"], leaves: 1 }, PHONE_PLACEHOLDER_CHARS)).toBe("Deny 1 of 2 and redirect…");
    expect(composerPlaceholder("Research Scout", "queue", 12, PHONE_PLACEHOLDER_CHARS)).toBe("Queue a follow-up for…");
    expect(composerPlaceholder("Research Scout", "start", 12, PHONE_PLACEHOLDER_CHARS)).toBe("Message Research Sc…");
    expect(composerPlaceholder("Research Scout", "steer", 12, PHONE_PLACEHOLDER_CHARS)).toBe("Steer Research Sc…");
    for (const name of ["Research Scout", long, "Ana", "Chief of Staff"]) {
      expect(phone(redirectPlaceholder(name, 12, undefined, PHONE_PLACEHOLDER_CHARS))).toBe(true);
      expect(phone(redirectPlaceholder(name, 12, { denies: ["a"], leaves: 1 }, PHONE_PLACEHOLDER_CHARS))).toBe(true);
      for (const dispatch of ["start", "steer", "queue"] as const) expect(phone(composerPlaceholder(name, dispatch, 12, PHONE_PLACEHOLDER_CHARS))).toBe(true);
    }
    // A desktop line is as before.
    expect(redirectPlaceholder("Research Scout")).toBe("Deny and redirect Research Scout…");
    expect(redirectPlaceholder("Chief of Staff", 48, { denies: ["a"], leaves: 1 })).toBe("Deny 1 of 2 and redirect Chief of Staff…");
  });
});

describe("Deny and send while approvals wait (research 29 WP7)", () => {
  it("never says thread or uses a dash", () => {
    expect(REDIRECT_SEND_LABEL).toBe("Deny and send");
    expect(REDIRECT_PHONE_HINT).not.toMatch(/thread|T3|—|–/u);
  });

  it("says what a send denies: all of them, or which of them when another card stays (review WP4 r1)", () => {
    // The one waiting request.
    expect(redirectDeniesLine({ denies: ["Change files"], leaves: 0 })).toBe("Sending denies the waiting request");
    expect(redirectDeniesLine()).toBe("Sending denies the waiting request");
    // Several, nothing else waiting.
    expect(redirectDeniesLine({ denies: ["Change files", "Run a command"], leaves: 0 })).toBe("Sending denies all 2 waiting requests");
    // A handoff in front stays: the line names what is denied.
    expect(redirectDeniesLine({ denies: ["Run a command"], leaves: 1 })).toBe("Sending denies Run a command");
    expect(redirectDeniesLine({ denies: ["Run a command", "Change files"], leaves: 1 })).toBe("Sending denies Run a command and 1 more");
    expect(redirectDeniesLine({ denies: ["Run a command"], leaves: 1 })).not.toMatch(/thread|T3|—|–/u);
  });

  it("the draft changed only when the field holds something but the sent text (equality, never a substring)", () => {
    expect(draftChangedSince("", "Stop that and list them")).toBe(false);
    expect(draftChangedSince("  Stop that and list them ", "Stop that and list them")).toBe(false);
    expect(draftChangedSince("and", "Stop that and list them")).toBe(true);
    expect(draftChangedSince("Actually, wait", "Stop that")).toBe(true);
  });
});
