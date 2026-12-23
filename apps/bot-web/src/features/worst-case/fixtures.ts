/**
 * The datasets behind `/dev/worst-case` (break-ui): one per toggle position, each shaped exactly
 * like the data the real surfaces read (bot-kit `RosterBotInput`, T3's `ThreadChatView`, bot-kit
 * `FileEntry`, the devices list), so every value enters through the same boundary real data does.
 * Values are realistic or the schema's limit, never random filler.
 */
import type { FileEntry } from "@open-bots/bot-kit/files";
import { buildRosterView, PHONE_PIN_LIMIT, type RosterBotInput, type RosterThread } from "@open-bots/bot-kit/roster";
import { heldEditText, type ChatAttachmentView, type ChatItem, type ChatPendingApproval, type ChatPendingQuestion, type HeldEdit, type ThreadChatView } from "@open-bots/t3-adapter";

import { NO_HELD, type HeldCards } from "../chat/heldCards";
import type { Roster } from "../roster/useRoster";

export const DATA_MODES = ["demo", "worst", "empty", "one", "huge"] as const;
export type DataMode = (typeof DATA_MODES)[number];
export const MODE_LABELS: Readonly<Record<DataMode, string>> = { demo: "Demo data", worst: "Worst case", empty: "Empty", one: "One", huge: "Huge" };

export const parseMode = (value: string | null): DataMode => (DATA_MODES as ReadonlyArray<string>).find((mode) => mode === value) as DataMode | undefined ?? "worst";

/** 60 characters, no spaces: the kind of name a pasted project code or a CamelCase habit produces. */
export const LONG_NAME = "QuarterlyInvestorRelationsBoardPrepAndFollowUpsAssistant2026";
const LONG_URL = (() => {
  const base =
    "https://docs.example.com/workspaces/northwind-industries-holdings/projects/q3-launch/board-deck/revisions/9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f?tab=comments&filter=unresolved&assignee=bartholomew.fitzgerald%40northwind-industries-holdings.example.com&sort=newest&utm_source=";
  return base + "x".repeat(300 - base.length);
})();
const SENTENCES = [
  "So the vendor called back and said the renewal price only holds if we sign before the end of the quarter, which means legal has to finish the redlines by Thursday.",
  "Bartholomew wants the board deck to lead with retention instead of revenue because the churn numbers finally moved in the right direction after the onboarding change.",
  "I also need you to check whether the Kyoto offsite budget includes the train passes or whether those come out of the travel line, because finance keeps asking.",
  "Aleksandra said she can present the hiring plan but only if someone else covers the infrastructure costs slide, and nobody has volunteered for that yet.",
  "Remind me to follow up with the auditors next week, and draft a short note to the team about the new expense policy that takes effect on the first.",
];
/** A pasted transcript: 2,000 words, no line breaks. */
const WALL = (() => {
  const words: Array<string> = [];
  for (let index = 0; words.length < 2_000; index += 1) words.push(...SENTENCES[index % SENTENCES.length]!.split(" "));
  return words.slice(0, 2_000).join(" ");
})();
const CODE = [
  "```json",
  "{",
  ...Array.from({ length: 220 }, (_, index) => `  "row_${String(index).padStart(3, "0")}": { "account": "northwind-industries-holdings", "amount": ${(index * 137.25).toFixed(2)}, "currency": "EUR", "memo": "Q3 accrual ${index}" },`),
  `  "note": "${"Reconciled against the bank feed; the difference is the FX revaluation on the intercompany loan. ".repeat(5).trim()}"`,
  "}",
  "```",
].join("\n");

const T_NOW = "2027-01-01T08:00:00.000Z";
/** The chats' "now": New Year's morning, so a reply from the night before sits across a year boundary. */
export const CHAT_NOW = Date.parse(T_NOW);

// ---- roster ---------------------------------------------------------------------------------

const thread = (slug: string, overrides: Partial<RosterThread> = {}): RosterThread => ({
  id: `${slug}-home`,
  status: "idle",
  pendingRuntimeRequest: null,
  lastError: null,
  latestRunCompletedAt: null,
  lastVisitedAt: null,
  activityRunStatus: null,
  updatedAt: "2026-12-31T23:58:00.000Z",
  activeRunId: null,
  lastMessage: null,
  ...overrides,
});
const said = (text: string, role = "assistant") => ({ lastMessage: { role, text } });
const unread = { latestRunCompletedAt: "2026-12-31T23:58:00.000Z", lastVisitedAt: "2026-12-31T20:00:00.000Z" };
const needsYou = { pendingRuntimeRequest: { id: "req-1", kind: "command", createdAt: "2026-12-31T23:50:00.000Z" } };
const working = { status: "running", activeRunId: "run-1", activityRunStatus: "running" };
const failed = { status: "error", lastError: "The provider stopped answering (529 overloaded).", ...unread };

const COLORS = ["#e2477a", "#3fb68b", "#7c6cf2", "#f59e0b", "#0ea5e9", "#ef4444", "#14b8a6", "#a855f7"];
const SHAPES = ["triangle", "drop", "circle", "square", "star", "flower", "hex", "blob"];
let botIndex = 0;
function bot(slug: string, name: string, more: { readonly thread?: Partial<RosterThread> | null; readonly section?: string; readonly pinned?: boolean; readonly label?: string; readonly primary?: boolean } = {}): RosterBotInput {
  botIndex += 1;
  return {
    slug,
    name,
    label: more.label ?? null,
    avatar: { shape: SHAPES[botIndex % SHAPES.length]!, color: COLORS[botIndex % COLORS.length]! },
    placement: { section: more.section ?? null, pinned: more.pinned ?? false, hidden: false },
    thread: more.thread === null ? null : thread(slug, more.thread),
    ...(more.primary ? { primary: true } : {}),
  };
}

const DEMO_BOTS = (): ReadonlyArray<RosterBotInput> => [
  bot("coach", "Coach", { thread: said("Set. I'll read your numbers each night."), primary: true }),
  bot("research-analyst", "Research Analyst", { thread: { ...needsYou, ...said("Three questions before I start.") } }),
  bot("inbox-triage", "Inbox Triage", { thread: { ...unread, ...said("Two replies need you; the rest are filed.") } }),
  bot("trading-bot", "Trading Bot", { thread: { ...working, ...said("Up 2.4% this week.") } }),
  bot("chief-of-staff", "Chief of Staff", { thread: said("Your Thursday is clear after 3 PM.") }),
];

const WORST_BOTS = (): ReadonlyArray<RosterBotInput> => [
  bot("j", "J", { thread: { ...unread, ...said("👍") }, pinned: true }),
  bot("long-name", LONG_NAME, { thread: { ...needsYou, ...said(LONG_URL) }, section: "Paramètres de confidentialité et sécurité", label: "customer-feedback-enterp" }),
  bot("emoji", "🧾💸📈", { thread: { ...working, ...said("🎉") } }),
  bot("arabic", "مساعد الضرائب العائلية", { thread: { ...unread, ...said("مرحبًا! راجعتُ العقد (v3) قبل اجتماع Legal غدًا، وهناك بندان يحتاجان موافقتك.") }, section: "مشاريع" }),
  bot("hebrew", "יועץ ההשקעות של משפחת כהן", { thread: said("הדוח הרבעוני מוכן. התשואה עלתה ב־2.4% מאז אוקטובר.") }),
  bot("cjk", "王秀英的日程助理", { thread: { ...unread, ...said("请把下周三的会议改到下午三点，并通知所有参会者。会议室要能容纳十二个人。") } }),
  bot("japanese", "経費精算アシスタント", { thread: { ...failed, ...said("領収書を3枚読み取れませんでした。") } }),
  bot("aleksandra", "Aleksandra Wiśniewska-Kowalczyk", { thread: said(WALL), section: "Paramètres de confidentialité et sécurité", pinned: true }),
  bot("vietnamese", "Đặng Thị Ngọc Hân", { thread: said("Đã gửi báo cáo cho khách hàng.") }),
  bot("german", "Benachrichtigungseinstellungen", { thread: { ...needsYou, ...said("Darf ich die Rechnung an bartholomew.fitzgerald@northwind-industries-holdings.example.com senden?") } }),
  bot("no-thread", "Christopher Alexander Montgomery III", { thread: null }),
  bot("dana", "dana", { thread: { ...unread, ...said("<script>alert(1)</script> &amp; **bold**") } }),
];

const FIRST = ["Aleksandra", "Jo", "Priya", "Konstantin", "Ólafur", "Seán", "María José", "Wang", "Nour", "Dana", "Bartholomew", "Đặng", "Yuki", "Hân", "Sam"];
const ROLES = ["Inbox Triage", "Research Analyst", "Expense Manager", "Chief of Staff", "Travel Planner", "Recruiting Coordinator", "Board Prep", "Legal Redlines", "Sales Outbound", "Customer Feedback"];
const HUGE_BOTS = (): ReadonlyArray<RosterBotInput> =>
  Array.from({ length: 60 }, (_, index) => {
    const name = `${FIRST[index % FIRST.length]}'s ${ROLES[index % ROLES.length]}`;
    const states = [unread, {}, needsYou, {}, working, {}, {}, failed];
    return bot(`bulk-${index}`, name, { thread: { ...states[index % states.length], ...said(SENTENCES[index % SENTENCES.length]!) }, ...(index % 9 === 0 ? { pinned: true } : {}), ...(index % 4 === 0 ? { section: ["Work", "Home", "Kyoto offsite"][index % 3]! } : {}) });
  });

export function rosterBots(mode: DataMode): ReadonlyArray<RosterBotInput> {
  botIndex = 0;
  switch (mode) {
    case "demo":
      return DEMO_BOTS();
    case "worst":
      return WORST_BOTS();
    case "empty":
      return [];
    case "one":
      return [bot("only", "Coach", { thread: { ...unread, ...said("1 reply") } })];
    case "huge":
      return HUGE_BOTS();
  }
}

/** The roster these fixtures make, as `useRoster` hands it to the sidebar. */
export function fixtureRoster(mode: DataMode): Roster {
  return { status: "ready", error: null, environmentId: null, view: buildRosterView(rosterBots(mode), { phonePinLimit: PHONE_PIN_LIMIT }) };
}

// ---- chat -----------------------------------------------------------------------------------

let position = 0;
function item(kind: ChatItem["kind"], at: string, fields: Record<string, unknown>): ChatItem {
  position += 1;
  return { id: `wc-${position}`, type: kind, kind, status: "completed", title: null, runId: "r1", providerTurnId: "pt1", nativeId: null, parentItemId: null, position, visibility: "local", startedAt: at, completedAt: at, updatedAt: at, ...fields } as unknown as ChatItem;
}
const user = (at: string, text: string, attachments: ReadonlyArray<ChatAttachmentView> = []) =>
  item("user", at, { messageId: `m-${position}`, text, attachments, inputIntent: "turn_start", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null });
const reply = (at: string, text: string) => item("assistant", at, { messageId: `a-${position}`, text, streaming: false, attachments: [] });

function view(items: ReadonlyArray<ChatItem>, pending: Partial<ThreadChatView["pending"]> = {}): ThreadChatView {
  const waiting = (pending.approvals?.length ?? 0) + (pending.questions?.length ?? 0) > 0;
  return {
    threadId: "worst-case" as never,
    projectId: "worst-case" as never,
    title: "Worst case",
    model: { instanceId: "claude-bots", model: "claude" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    sync: { status: "live", error: null },
    history: { hasMore: false, loading: false, error: null },
    runs: [{ id: "r1", ordinal: 1, status: waiting ? "waiting" : "completed", userMessageId: "m", requestedAt: T_NOW, startedAt: T_NOW, completedAt: waiting ? null : T_NOW, workStartedAt: T_NOW, queueHeld: false }],
    activity: waiting
      ? { working: true, workStartedAt: T_NOW, runStatus: "waiting", activeRunId: "r1", interruptibleRunId: "r1", lastError: null }
      : { working: false, workStartedAt: null, runStatus: "completed", activeRunId: null, interruptibleRunId: null, lastError: null },
    items,
    pending: { approvals: [], questions: [], ...pending },
    requests: [],
    queue: { messages: [], held: false, canPromoteToSteer: false },
    capabilities: { steer: true, queue: true },
  } as unknown as ThreadChatView;
}

const ATTACHMENTS: ReadonlyArray<ChatAttachmentView> = Array.from({ length: 40 }, (_, index) =>
  index % 4 === 3
    ? { id: `att-${index}`, type: "file", name: index % 8 === 3 ? "Q3 Board Deck — FINAL (revised) v12 [approved by legal].pdf" : `Northwind-Industries-Holdings-Intercompany-Loan-Reconciliation-2026-Q${(index % 4) + 1}-v${index}.xlsx`, mimeType: "application/pdf", sizeBytes: 1_284_000 + index * 9_731 }
    : { id: `att-${index}`, type: "image", name: `IMG_20261231_2359${String(index).padStart(2, "0")}_HDR_portrait_edited_edited.HEIC`, mimeType: "image/heic", sizeBytes: 4_812_345 },
);

/** A 200-character option (cut at a word, as a provider would write it). */
const LONG_OPTION = (subject: string) => {
  const text = `${subject}: move the board prep to the Thursday slot, tell Bartholomew and the auditors, keep the Kyoto offsite budget as it is, and send the revised deck to legal before the end of the quarter so the redlines land in time`;
  return text.slice(0, text.lastIndexOf(" ", 200));
};

const question = (index: number): ChatPendingQuestion["questions"][number] => ({
  id: `q${index}`,
  header: index === 1 ? "Benachrichtigungseinstellungen" : `Question ${index}`,
  question: index === 2 ? "هل أرسل العقد إلى قسم Legal اليوم؟" : index === 3 ? "要把会议改到下午三点吗？" : `Which of these should I do first for the ${ROLES[index % ROLES.length]} work (${index} of 25)?`,
  options: [
    { label: LONG_OPTION("Option A"), description: "", value: "a" },
    { label: LONG_OPTION("Option B"), description: "", value: "b" },
    { label: "Skip", description: "", value: "skip" },
  ],
  multiSelect: index % 5 === 0,
  allowCustomAnswer: true,
  required: index % 2 === 0,
  initialAnswer: null,
});

export const QUESTION_REQUEST_ID = "q-worst";

function approval(prompt: string): ChatPendingApproval {
  return { requestId: "req-worst", requestKind: "command", createdAt: "2026-12-31T23:50:00.000Z", prompt, appName: null, options: null, nativeId: "call-cmd", providerTurnId: "pt1", runId: "r1", live: true };
}

/** A path with one folder name no line can break at, and a folder deep in both. */
const LONG_PATH = (file: string) => `/Users/aleksandra/Library/Mobile Documents/com~apple~CloudDocs/Northwind-Industries-Holdings/${LONG_NAME}-${LONG_NAME}/Board-Prep/2026-Q4/revisions/${file}`;
const COMMAND = `rsync -av --delete --exclude='*.tmp' /Users/aleksandra/Library/Mobile\\ Documents/com~apple~CloudDocs/Northwind-Industries-Holdings/Board-Prep/2026-Q4/ ops@sub.department.region.example.co.uk:/srv/exports/${LONG_NAME}/`;

/** Two edits a person allowed: one waits for that command to end, one didn't go through (a link leads its path elsewhere). Each in a run of its own, so each is a card. */
export const HELD_EDITS = ["waiting", "moved"] as const;
const editOf = (state: (typeof HELD_EDITS)[number]) => ({ requestId: `req-${state}`, nativeId: `call-${state}`, runId: `r-${state}`, path: LONG_PATH(`${state}-minutes-of-the-extraordinary-general-meeting-final-v12.md`) });
const heldEdit = (requestId: string): HeldEdit | null =>
  requestId === "req-waiting" ? { kind: "waiting", command: COMMAND, threadId: "worst-case" } : requestId === "req-moved" ? { kind: "moved", place: LONG_PATH("shared/minutes-of-the-extraordinary-general-meeting-final-v12.md") } : null;
export const held: HeldCards = {
  of: (requestId) => {
    const note = heldEdit(requestId);
    if (note === null) return null;
    return note.kind === "waiting" ? { note, text: heldEditText(note), takeBack: () => {}, stop: async () => null } : { note, text: heldEditText(note) };
  },
  place: (requestId, said) => {
    const note = heldEdit(requestId);
    return note?.kind === "moved" ? note.place : NO_HELD.place(requestId, said);
  },
  waits: (requestId) => heldEdit(requestId)?.kind === "waiting",
};

export function chatView(mode: DataMode): ThreadChatView {
  position = 0;
  switch (mode) {
    case "demo":
      return view([
        user("2027-01-01T07:40:00.000Z", "Can you move the board prep to Thursday?"),
        reply("2027-01-01T07:40:20.000Z", "Done. **Thursday 3 PM**, and I told Bartholomew."),
        user("2027-01-01T07:41:00.000Z", "Thanks!", ATTACHMENTS.slice(0, 2)),
      ]);
    case "empty":
      return view([]);
    case "one":
      return view([user("2027-01-01T07:59:30.000Z", "Hi")]);
    case "huge":
      return view(
        Array.from({ length: 200 }, (_, index) =>
          index % 2 === 0 ? user(`2026-12-${String(1 + Math.floor(index / 7)).padStart(2, "0")}T09:${String(index % 60).padStart(2, "0")}:00.000Z`, SENTENCES[index % SENTENCES.length]!) : reply(`2026-12-${String(1 + Math.floor(index / 7)).padStart(2, "0")}T09:${String(index % 60).padStart(2, "0")}:30.000Z`, SENTENCES[(index + 2) % SENTENCES.length]!),
        ),
      );
    case "worst": {
      const items = [
        user("2025-12-31T23:59:00.000Z", "Last one of the year: send me the summary tomorrow."),
        reply("2026-01-01T00:01:00.000Z", "Happy New Year! I'll send it at 9."),
        user("2026-12-31T23:58:00.000Z", "مرحبًا! هل يمكنك مراجعة العقد (v3) قبل اجتماع Legal غدًا؟"),
        reply("2026-12-31T23:59:00.000Z", "نعم. راجعتُ العقد (v3)، وهناك بندان يحتاجان موافقتك قبل اجتماع Legal."),
        user("2027-01-01T00:02:00.000Z", "请把下周三的会议改到下午三点，并通知所有参会者。会议室要能容纳十二个人。"),
        reply("2027-01-01T00:02:30.000Z", "שלום! הדוח הרבעוני מוכן. התשואה עלתה ב־2.4% מאז אוקטובר."),
        user("2027-01-01T07:00:00.000Z", "🎉🎉🎉"),
        reply("2027-01-01T07:00:05.000Z", "👍"),
        user("2027-01-01T07:10:00.000Z", LONG_URL),
        user("2027-01-01T07:20:00.000Z", WALL),
        reply("2027-01-01T07:30:00.000Z", CODE),
        user("2027-01-01T07:40:00.000Z", "Here are the receipts and the deck.", ATTACHMENTS),
        item("command", "2027-01-01T07:50:00.000Z", { title: "Ran command", command: COMMAND, program: "rsync", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false, status: "running", nativeId: "call-cmd" }),
        ...HELD_EDITS.map(editOf).map((edit, index) => item("file_change", `2027-01-01T07:5${index + 1}:00.000Z`, { title: "Edit", fileName: edit.path, paths: [edit.path], additions: 1, deletions: 0, status: "running", nativeId: edit.nativeId, runId: edit.runId })),
      ];
      return view(items, {
        approvals: [approval(COMMAND), ...HELD_EDITS.map(editOf).map((edit) => ({ ...approval(edit.path), requestId: edit.requestId, requestKind: "file-change" as const, createdAt: "2026-12-31T23:57:00.000Z", nativeId: edit.nativeId, runId: edit.runId }))],
        questions: [{ requestId: QUESTION_REQUEST_ID, createdAt: "2026-12-31T23:55:00.000Z", questions: Array.from({ length: 25 }, (_, index) => question(index + 1)), dismissible: true, nativeId: "toolu-ask", runId: "r1", live: true }],
      });
    }
  }
}

// ---- header, settings, files ----------------------------------------------------------------

export function headerBots(mode: DataMode): ReadonlyArray<{ readonly name: string; readonly color: string; readonly shape: string }> {
  const one = (name: string, index: number) => ({ name, color: COLORS[index % COLORS.length]!, shape: SHAPES[index % SHAPES.length]! });
  if (mode === "worst") return ["J", LONG_NAME, "🧾💸📈", "مساعد الضرائب العائلية", "王秀英的日程助理", "Aleksandra Wiśniewska-Kowalczyk"].map(one);
  if (mode === "empty") return [];
  return [one(mode === "huge" ? "Bartholomew's Recruiting Coordinator" : "Coach", 0)];
}

/** 80 characters: the device-name limit people actually hit with "Name's MacBook Pro (…)". */
export const LONG_DEVICE = "Aleksandra's MacBook Pro (16-inch, 2024) - Studio Desk, Northwind Industries, HQ";

export interface DeviceFixture {
  readonly key: string;
  readonly name: string;
  readonly kind: "desktop" | "mobile" | "tablet" | "unknown";
  readonly current: boolean;
  readonly connected: boolean;
  readonly lastSeenAt: string | null;
  readonly signedInAt: string | null;
  readonly described: string | null;
  readonly ipAddress: string | null;
  readonly sessionIds: ReadonlyArray<string>;
  readonly phone: null;
  readonly browser: null;
  readonly deviceId: null;
  readonly browserId: null;
}
const device = (key: string, name: string, kind: DeviceFixture["kind"], current = false, connected = false): DeviceFixture => ({ key, name, kind, current, connected, lastSeenAt: "2026-12-31T23:58:00.000Z", signedInAt: "2025-12-31T23:59:00.000Z", described: "Chrome on macOS", ipAddress: "192.168.1.20", sessionIds: [key], phone: null, browser: null, deviceId: null, browserId: null });

export function devices(mode: DataMode): ReadonlyArray<DeviceFixture> {
  switch (mode) {
    case "demo":
      return [device("d1", "MacBook Pro", "desktop", true), device("d2", "iPhone", "mobile", false, true)];
    case "worst":
      return [device("d1", LONG_DEVICE, "desktop", true), device("d2", "جهاز آيفون الخاص بنور الهدى عبد الرحمن", "mobile"), device("d3", "王秀英的iPad Pro（12.9英寸，第六代）", "tablet"), device("d4", "J", "unknown")];
    case "empty":
      return [];
    case "one":
      return [device("d1", "MacBook Pro", "desktop", true)];
    case "huge":
      return Array.from({ length: 40 }, (_, index) => device(`d${index}`, `${FIRST[index % FIRST.length]}'s iPhone ${index}`, "mobile", index === 0));
  }
}

export interface SettingsRowFixture {
  readonly title: string;
  readonly description: string;
}
export function settingsRows(mode: DataMode): ReadonlyArray<SettingsRowFixture> {
  if (mode === "worst")
    return [
      { title: "Benachrichtigungseinstellungen", description: "Paramètres de confidentialité et de sécurité pour tous les appareils de l'espace de travail Northwind Industries Holdings." },
      { title: "الإشعارات على هذا الجهاز", description: "تصلك الإشعارات عندما يحتاجك أحد الـ Bots." },
      { title: LONG_DEVICE, description: LONG_URL },
    ];
  if (mode === "empty") return [];
  return [{ title: "Notifications", description: "When a Bot needs you." }];
}

const MIMES = ["application/pdf", "image/png", "text/csv", "text/markdown", "application/zip", "video/mp4"];
export function files(mode: DataMode): ReadonlyArray<FileEntry> {
  const file = (index: number, name: string, area: "inbox" | "out" = "out"): FileEntry => ({
    name,
    path: area === "inbox" ? `inbox/${name}` : `out/${index % 3 === 0 ? "reports/2026/q4/" : ""}${name}`,
    size: index === 0 ? 0 : index === 1 ? 1 : 1_284 * (index + 1) ** 3,
    modifiedAt: `2026-12-${String(31 - (index % 30)).padStart(2, "0")}T23:${String(59 - (index % 60)).padStart(2, "0")}:00.000Z`,
    mime: MIMES[index % MIMES.length]!,
  });
  switch (mode) {
    case "demo":
      return [file(2, "board-deck.pdf"), file(3, "expenses.csv")];
    case "worst":
      return [
        file(0, "Q3 Board Deck — FINAL (revised) v12 [approved by legal].pdf"),
        file(1, "IMG_20261231_235959_HDR_portrait_edited_edited.HEIC", "inbox"),
        file(2, `${LONG_NAME}-${LONG_NAME}.xlsx`),
        file(3, "تقرير الربع الرابع ٢٠٢٦.pdf"),
        file(4, "会议纪要（2026年12月31日）.md"),
        file(5, "a.txt", "inbox"),
      ];
    case "empty":
      return [];
    case "one":
      return [file(2, "board-deck.pdf")];
    case "huge":
      return Array.from({ length: 1_000 }, (_, index) => file(index + 2, `export-${String(index).padStart(4, "0")}-${ROLES[index % ROLES.length]!.toLowerCase().replace(/ /g, "-")}.csv`));
  }
}
