/**
 * Where everything in Settings lives (docs/design/shell/README.md §7, settings-plus.md §1): one
 * dialog, its pages in three groups (You, Your Bots, This app), and every row, group and fold a
 * link can point at, each on one page.
 *
 * An address is `/settings#<page>`, or a row: `/settings?row=<row>#<page>`, or the older
 * `/settings#<row>` every link before the pages used (#handoffs, #this-device, #devices…).
 * `settingsTarget` reads all three; `settingsLink` writes the first two.
 * Rows with a title are the palette's "Settings › …" entries and Settings' own search.
 *
 * A row whose behaviour another unit is still building (settings-plus §5) is defined here with the
 * unit it waits for (`until`) and stays out of everything (search, palette, links) until that unit
 * lands: flip its entry in `LANDED`.
 */
import { fuzzyScore } from "@open-bots/bot-kit/search";

export const SETTINGS_SECTIONS = [
  { id: "general", title: "General", group: "you", keywords: ["account", "your name", "starting model", "default model", "new bots", "time zone", "appearance", "theme", "chat width", "motion", "accent", "spelling", "import", "bring in"] },
  { id: "notifications", title: "Notifications", group: "you", keywords: ["alerts", "push", "this device", "ntfy", "quiet hours", "morning brief", "check-ins"] },
  { id: "voice", title: "Voice", group: "you", keywords: ["read aloud", "speech", "dictation", "microphone", "voices"] },
  { id: "usage", title: "Models and usage", group: "bots", keywords: ["plan", "usage", "quota", "limits", "claude", "codex", "sign in", "login", "providers", "models"] },
  { id: "permissions", title: "Permissions", group: "bots", keywords: ["safety", "rules", "approvals", "handoffs", "always allow", "ask first"] },
  { id: "channels", title: "Channels", group: "bots", keywords: ["slack", "telegram", "messages", "dm"] },
  { id: "computer", title: "Computer", group: "bots", keywords: ["devices", "phone", "pair", "remote access", "sandbox", "mcp", "bot's computer"] },
  { id: "updates", title: "Updates", group: "app", keywords: ["about", "version", "update", "keyboard"] },
  { id: "advanced", title: "Advanced", group: "app", keywords: ["sidebar", "diagnostics", "apps runtime", "sign-in keys", "servers", "other chats"] },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

/** The side list's three groups, in order (README §7). */
export const SETTINGS_GROUPS = [
  { id: "you", title: "You" },
  { id: "bots", title: "Your Bots" },
  { id: "app", title: "This app" },
] as const;

export type SettingsGroupId = (typeof SETTINGS_GROUPS)[number]["id"];

/** A page's one line under its title when it has nothing live to say (settings-plus #13). */
export const SECTION_SUBTITLES: Readonly<Record<SettingsSectionId, string>> = {
  general: "You, how the app looks, and how new Bots start.",
  notifications: "What reaches you, and when.",
  voice: "How your Bots read aloud, and how you dictate.",
  usage: "Where your Bots' models come from, and how much they use.",
  permissions: "What your Bots may do without asking.",
  channels: "Talk to your Bots from Slack and Telegram.",
  computer: "This computer, your devices, and where Bots work.",
  updates: "Versions, and newer builds of this app.",
  advanced: "Diagnostics, connections, and power-user switches.",
};

/** The units a pending row waits for (settings-plus §5, and `proactive`). */
export type PendingUnit = "appearance" | "voice" | "usage" | "desktop" | "proactive";

/** Which of them have landed: a row whose unit is here is live. Each unit flips its own entry. */
export const LANDED: Readonly<Record<PendingUnit, boolean>> = {
  appearance: true,
  voice: true,
  usage: true,
  desktop: true,
  proactive: true,
};

export interface SettingsRowEntry {
  readonly id: string;
  readonly section: SettingsSectionId;
  /** Listed in the palette and Settings' search as its title; untitled rows are only addressable. */
  readonly title?: string;
  readonly keywords?: ReadonlyArray<string>;
  /** Waits for this unit's behaviour: hidden everywhere until `LANDED[until]`. */
  readonly until?: PendingUnit;
  /** Only where it applies: "desktop" rows exist only inside the desktop app (absent from a browser's search, palette and links). */
  readonly only?: "desktop";
}

const row = (section: SettingsSectionId, id: string, title?: string, keywords?: ReadonlyArray<string>, until?: PendingUnit, only?: "desktop"): SettingsRowEntry => ({
  id,
  section,
  ...(title === undefined ? {} : { title }),
  ...(keywords === undefined ? {} : { keywords }),
  ...(until === undefined ? {} : { until }),
  ...(only === undefined ? {} : { only }),
});

/** Every row, live or waiting, in page order. */
export const ALL_SETTINGS_ROWS: ReadonlyArray<SettingsRowEntry> = [
  row("general", "bring-in", "Bring in from Claude Code and Codex", ["import", "agents", "memory", "instructions", "skills", "codex", "claude code"]),
  row("general", "account", "Your name", ["name", "owner", "account", "add a computer"]),
  row("general", "appearance"),
  row("general", "theme", "Theme", ["dark", "light", "black", "warm", "system", "appearance", "mode"]),
  row("general", "chat-width", "Chat width", ["narrow", "wide", "messages", "column"], "appearance"),
  row("general", "motion", "Motion", ["animation", "reduced motion", "reduce"], "appearance"),
  row("general", "accent", "Your messages", ["accent", "color", "colour", "bubbles", "bot color", "gray", "neutral"]),
  row("general", "spellcheck", "Check spelling", ["spelling", "spell check", "typing"]),
  row("general", "new-bots"),
  row("general", "default-model", "Starting model", ["default model", "model", "new bots", "sonnet", "opus"]),
  row("general", "new-bot-intro", "Intro chat", ["new bots", "first chat", "questions"]),
  row("general", "routines", "Time zone", ["routines", "schedule", "zone"]),
  row("general", "desktop-app", undefined, undefined, "desktop", "desktop"),
  row("general", "open-at-login", "Open at login", ["desktop app", "startup", "login item", "autostart"], "desktop", "desktop"),
  row("general", "quick-ask", "Quick ask", ["desktop app", "shortcut", "global", "hotkey"], "desktop", "desktop"),
  row("notifications", "quiet-hours", "Quiet hours", ["night", "do not disturb", "hold", "overnight"]),
  row("notifications", "morning-brief", "Morning brief", ["brief", "morning", "primary bot", "quiet hours end", "proactive"], "proactive"),
  row("notifications", "check-ins", "Check-ins", ["daytime", "urgent", "primary bot", "every hour", "proactive"], "proactive"),
  row("notifications", "this-device", "Push to this device", ["web push", "browser", "allow notifications"]),
  row("notifications", "push"),
  row("notifications", "push-events", "What gets pushed", ["events", "approvals", "replies"]),
  row("notifications", "push-bots", "Pushes per Bot", ["mute"]),
  row("notifications", "push-ntfy", "Your own ntfy server", ["ntfy", "topic"]),
  row("notifications", "push-limits", "Push limits and links", ["per hour"]),
  row("voice", "reading-aloud"),
  row("voice", "voice-default", "Reading voice", ["voice", "read aloud", "speech", "tts"], "voice"),
  row("voice", "voice-speed", "Reading speed", ["rate", "faster", "slower"], "voice"),
  row("voice", "voice-all", "Every voice on this browser", ["voices", "online voices"], "voice"),
  row("voice", "bot-voices", "Each Bot's voice", ["read replies aloud", "per bot", "voice"]),
  row("voice", "dictation"),
  row("voice", "dictation-language", "Dictation language", ["language", "speech language"], "voice"),
  row("voice", "microphone", "Microphone", ["mic", "input", "test"], "voice"),
  row("voice", "dictation-key", "Dictation key", ["shortcut", "hold to talk", "dictate"]),
  row("voice", "release-send", "Send when you let go", ["send", "hold", "release"], "voice"),
  row("usage", "plan-usage", "Plan usage", ["plan", "quota", "limits", "resets", "this week"]),
  row("usage", "plan-limits", "Limits", ["session", "week", "resets", "rings"], "usage"),
  row("usage", "providers", "Providers", ["claude", "codex", "sign in", "plan"]),
  row("usage", "claude", "Claude", ["anthropic", "sign in", "plan", "bedrock"]),
  row("usage", "codex", "Codex", ["openai", "chatgpt", "sign in"]),
  row("usage", "builtin-providers"),
  row("permissions", "default-permissions"),
  row("permissions", "bot-permissions", "Each Bot's permissions", ["per bot", "level"]),
  row("permissions", "rules", "Allow without asking", ["rules", "always allow"]),
  row("permissions", "handoffs", "Handoffs", ["pause", "between bots"]),
  row("permissions", "handoff-limits", "Handoff limits", ["caps", "a day"]),
  row("channels", "slack", "Slack", ["dm", "workspace"]),
  row("channels", "slack-messages"),
  row("channels", "slack-pairing"),
  row("channels", "telegram", "Telegram", ["bot", "chat"]),
  row("channels", "telegram-messages"),
  row("channels", "telegram-pairing"),
  row("computer", "this-computer"),
  row("computer", "remote-access", "Remote access", ["tailscale", "tailnet", "url", "away"]),
  row("computer", "always-on", "Keeps running after a restart", ["always on", "service", "reboot", "startup", "launchd", "systemd"]),
  row("computer", "devices", "Manage devices", ["phone", "pair", "qr", "mobile", "sign out", "browsers"]),
  row("computer", "bots-runtime"),
  row("computer", "sandbox", "Sandbox", ["safety", "isolation", "bot's computer", "execution", "run", "tasks"]),
  row("computer", "mcp", "Tool servers", ["tools", "servers", "mcp"]),
  row("computer", "launcher"),
  row("updates", "check-updates", "Check for updates", ["update", "new version", "reload"]),
  row("updates", "about", "Versions", ["about", "version", "build"]),
  row("updates", "keyboard", "Keyboard", ["shortcuts", "keys"]),
  row("advanced", "sidebar", "Show other chats", ["sidebar", "projects", "threads"]),
  row("advanced", "sidebar-order", "Sidebar order", ["recent", "yours", "sort", "roster", "order"]),
  row("advanced", "diagnostics", "Diagnostics", ["readiness", "checks", "doctor"]),
  row("advanced", "apps-runtime", "Apps runtime", ["executor", "apps", "log"]),
  row("advanced", "sign-in-keys", "Sign-in keys", ["google", "microsoft", "oauth"]),
  row("advanced", "servers", "Servers", ["connections", "add a server"]),
];

const live = (entry: SettingsRowEntry) => entry.until === undefined || LANDED[entry.until];

/** Inside the desktop app's window with its Settings bridge (apps/desktop preload; `~/lib/desktop`). */
export function inDesktopApp(scope: unknown = typeof window === "undefined" ? undefined : window): boolean {
  const bridge = (scope as { readonly openbotsDesktop?: { readonly role?: string; readonly getQuickAsk?: unknown } } | undefined)?.openbotsDesktop;
  return bridge?.role === "main" && typeof bridge.getQuickAsk === "function";
}

/** The rows that apply on this device: a desktop-app row only inside the app. */
export const rowsHere = (rows: ReadonlyArray<SettingsRowEntry>, desktopApp: boolean): ReadonlyArray<SettingsRowEntry> => rows.filter((entry) => entry.only !== "desktop" || desktopApp);

/** The rows on screen today, on this device: every link, the palette and the search use these. */
export const SETTINGS_ROWS: ReadonlyArray<SettingsRowEntry> = rowsHere(ALL_SETTINGS_ROWS.filter(live), inDesktopApp());
/** The rows still waiting for their unit (hidden). */
export const PENDING_ROWS: ReadonlyArray<SettingsRowEntry> = ALL_SETTINGS_ROWS.filter((entry) => !live(entry));
/** Live rows that don't apply on this device (the desktop app's, in a browser). */
export const ELSEWHERE_ROWS: ReadonlyArray<SettingsRowEntry> = ALL_SETTINGS_ROWS.filter((entry) => live(entry) && !SETTINGS_ROWS.includes(entry));

/** Is this row on screen today (its unit landed, or it never waited)? */
export function rowIsLive(id: string): boolean {
  return SETTINGS_ROWS.some((entry) => entry.id === id);
}

/** Names from before this layout: a page that moved into another, or a row that was renamed. */
const OLD_NAMES: Readonly<Record<string, string>> = {
  safety: "permissions",
  phone: "devices",
  "your-name": "account",
  apps: "apps-runtime",
  "settings-file": "claude",
  execution: "sandbox",
  // proactive's first rows were one "Morning brief" group (#brief).
  brief: "morning-brief",
};

const ROWS = new Map(SETTINGS_ROWS.map((entry) => [entry.id, entry]));
const isSection = (id: string): id is SettingsSectionId => SETTINGS_SECTIONS.some((section) => section.id === id);

export interface SettingsTarget {
  readonly section: SettingsSectionId;
  /** The row to bring into view (and open, for a fold), or null for the page's top. */
  readonly row: string | null;
}

function rowTarget(id: string): SettingsTarget | null {
  const entry = ROWS.get(OLD_NAMES[id] ?? id);
  if (entry !== undefined) return { section: entry.section, row: entry.id };
  // A row still waiting for its unit: its page, at the top.
  const pending = PENDING_ROWS.find((candidate) => candidate.id === id);
  return pending === undefined ? null : { section: pending.section, row: null };
}

/** `?row=` wins; else the #hash, a page or a row; else General. */
export function settingsTarget(hash: string | null | undefined, rowParam?: string | null): SettingsTarget {
  const fromRow = rowParam ? rowTarget(rowParam) : null;
  if (fromRow !== null) return fromRow;
  const id = (hash ?? "").replace(/^#/, "");
  const section = OLD_NAMES[id] ?? id;
  if (isSection(section)) return { section, row: null };
  return rowTarget(id) ?? { section: "general", row: null };
}

/** A Settings page or row as a router link (`<Link {...settingsLink("theme")} />`). */
export function settingsLink(id: SettingsSectionId | string): { readonly to: "/settings"; readonly hash: string; readonly search: { readonly row?: string } } {
  const target = settingsTarget(id);
  return { to: "/settings", hash: target.section, search: target.row === null ? {} : { row: target.row } };
}

/** The route's search: only `row` is ours. */
export function settingsSearch(search: Record<string, unknown>): { row?: string } {
  return typeof search.row === "string" && search.row !== "" ? { row: search.row } : {};
}

export const sectionTitle = (id: SettingsSectionId): string => SETTINGS_SECTIONS.find((section) => section.id === id)?.title ?? id;

/** One search result: a titled row (with its page), or a page itself. */
export interface SettingsResult {
  readonly id: string;
  readonly title: string;
  readonly section: SettingsSectionId;
  readonly kind: "row" | "page";
}

/**
 * Settings' own search (settings-plus §1.1): every titled live row and every shown page, ranked by
 * bot-kit `fuzzyScore` on the title, then its keywords, then its page's title, as the palette
 * ranks. `sections` limits it to the pages this device shows. Empty query: nothing.
 */
export function searchSettings(query: string, sections: ReadonlyArray<SettingsSectionId> = SETTINGS_SECTIONS.map((section) => section.id)): ReadonlyArray<SettingsResult> {
  if (query.trim() === "") return [];
  const shown = new Set(sections);
  const candidates: Array<SettingsResult & { readonly fields: ReadonlyArray<string> }> = [
    ...SETTINGS_ROWS.flatMap((entry) =>
      entry.title === undefined || !shown.has(entry.section)
        ? []
        : [{ id: entry.id, title: entry.title, section: entry.section, kind: "row" as const, fields: [entry.title, (entry.keywords ?? []).join(" "), sectionTitle(entry.section)] }],
    ),
    ...SETTINGS_SECTIONS.filter((section) => shown.has(section.id)).map((section) => ({ id: section.id, title: section.title, section: section.id, kind: "page" as const, fields: [section.title, section.keywords.join(" ")] })),
  ];
  return candidates
    .flatMap((candidate, position) => {
      const score = fuzzyScore(query, candidate.fields);
      return score === null ? [] : [{ candidate, score, position }];
    })
    .toSorted((a, b) => b.score - a.score || a.position - b.position)
    .map(({ candidate: { fields: _fields, ...result } }) => result);
}
