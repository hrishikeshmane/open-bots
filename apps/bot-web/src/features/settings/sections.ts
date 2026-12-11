/**
 * Where everything in Settings lives (docs/design/grok-visual-gap.md §8, Grok's Settings): seven
 * sections, and every row, group and fold a link can point at, each in one section.
 *
 * An address is `/settings#<section>`, or a row: `/settings?row=<row>#<section>` (Grok's rows), or
 * the older `/settings#<row>` every link before the sections used (#handoffs, #this-device,
 * #devices…). `settingsTarget` reads all three; `settingsLink` writes the first two.
 * Rows with a title are also the palette's "Settings › …" entries.
 */
export const SETTINGS_SECTIONS = [
  { id: "general", title: "General", keywords: ["account", "your name", "default model", "new bots", "time zone", "appearance", "theme", "accent", "spelling"] },
  { id: "computer", title: "Computer", keywords: ["devices", "phone", "pair", "remote access", "sandbox", "mcp", "bot's computer"] },
  { id: "permissions", title: "Permissions", keywords: ["safety", "rules", "approvals", "handoffs", "always allow", "ask first"] },
  { id: "notifications", title: "Notifications", keywords: ["alerts", "push", "this device", "ntfy", "channels", "slack", "telegram", "morning brief", "check-ins"] },
  { id: "usage", title: "Usage & providers", keywords: ["plan", "usage", "quota", "limits", "claude", "codex", "sign in", "login", "providers"] },
  { id: "updates", title: "Updates", keywords: ["about", "version", "update", "keyboard"] },
  { id: "advanced", title: "Advanced", keywords: ["sidebar", "diagnostics", "apps runtime", "sign-in keys", "servers", "other chats"] },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

export interface SettingsRowEntry {
  readonly id: string;
  readonly section: SettingsSectionId;
  /** Listed in the palette as "Settings › <title>"; untitled rows are only addressable. */
  readonly title?: string;
  readonly keywords?: ReadonlyArray<string>;
}

const row = (section: SettingsSectionId, id: string, title?: string, keywords?: ReadonlyArray<string>): SettingsRowEntry => ({
  id,
  section,
  ...(title === undefined ? {} : { title }),
  ...(keywords === undefined ? {} : { keywords }),
});

export const SETTINGS_ROWS: ReadonlyArray<SettingsRowEntry> = [
  row("general", "account", "Your name", ["name", "owner", "account", "add a computer"]),
  row("general", "bring-in", "Bring in from Claude Code and Codex", ["import", "agents", "memory", "instructions", "skills", "codex", "claude code"]),
  row("general", "new-bots"),
  row("general", "default-model", "Default model", ["model", "new bots", "sonnet", "opus"]),
  row("general", "new-bot-intro", "Intro chat", ["new bots", "first chat", "questions"]),
  row("general", "routines", "Time zone", ["routines", "schedule", "zone"]),
  row("general", "appearance"),
  row("general", "theme", "Theme", ["dark", "light", "system", "appearance", "mode"]),
  row("general", "accent", "Accent", ["color", "colour", "bubbles", "bot color", "neutral"]),
  row("general", "spellcheck", "Check spelling", ["spelling", "spell check", "typing"]),
  row("computer", "this-computer"),
  row("computer", "remote-access", "Remote access", ["tailscale", "tailnet", "url", "away"]),
  row("computer", "devices", "Manage devices", ["phone", "pair", "qr", "mobile", "sign out", "browsers"]),
  row("computer", "bots-runtime"),
  row("computer", "sandbox", "Sandbox", ["safety", "isolation", "bot's computer", "execution", "run", "tasks"]),
  row("computer", "mcp", "Tool servers", ["tools", "servers", "mcp"]),
  row("computer", "launcher"),
  row("permissions", "default-permissions"),
  row("permissions", "bot-permissions", "Each Bot's permissions", ["per bot", "level"]),
  row("permissions", "rules", "Allow without asking", ["rules", "always allow"]),
  row("permissions", "handoffs", "Handoffs", ["pause", "between bots"]),
  row("permissions", "handoff-limits", "Handoff limits", ["caps", "a day"]),
  row("notifications", "push"),
  row("notifications", "this-device", "Push to this device", ["web push", "browser"]),
  row("notifications", "push-events", "What gets pushed", ["events", "approvals", "replies"]),
  row("notifications", "push-bots", "Pushes per Bot", ["mute"]),
  row("notifications", "push-ntfy", "Your own ntfy server", ["ntfy", "topic"]),
  row("notifications", "push-limits", "Push limits and links", ["per hour"]),
  row("notifications", "brief", "Morning brief", ["check-ins", "brief", "proactive", "quiet hours"]),
  row("notifications", "channels", "Channels", ["slack", "telegram", "whatsapp", "messages"]),
  row("notifications", "slack", "Slack", ["dm", "workspace"]),
  row("notifications", "slack-messages"),
  row("notifications", "slack-pairing"),
  row("notifications", "telegram", "Telegram", ["bot", "chat"]),
  row("notifications", "telegram-messages"),
  row("notifications", "telegram-pairing"),
  row("usage", "plan-usage", "Plan usage", ["plan", "quota", "limits", "resets"]),
  row("usage", "providers", "Providers", ["claude", "codex", "sign in", "plan"]),
  row("usage", "claude", "Claude", ["anthropic", "sign in", "plan", "bedrock"]),
  row("usage", "codex", "Codex", ["openai", "chatgpt", "sign in"]),
  row("usage", "builtin-providers"),
  row("updates", "check-updates", "Check for updates", ["update", "new version", "reload"]),
  row("updates", "about", "Versions", ["about", "version", "build"]),
  row("updates", "keyboard", "Keyboard", ["shortcuts", "keys"]),
  row("advanced", "sidebar", "Show other chats", ["sidebar", "projects", "threads"]),
  row("advanced", "diagnostics", "Diagnostics", ["readiness", "checks", "doctor"]),
  row("advanced", "apps-runtime", "Apps runtime", ["executor", "apps", "log"]),
  row("advanced", "sign-in-keys", "Sign-in keys", ["google", "microsoft", "oauth"]),
  row("advanced", "servers", "Servers", ["connections", "add a server"]),
];

/** Names from before this layout: a section that moved into another, or a row that was renamed. */
const OLD_NAMES: Readonly<Record<string, string>> = {
  safety: "permissions",
  phone: "devices",
  "your-name": "account",
  apps: "apps-runtime",
  "settings-file": "claude",
  execution: "sandbox",
};

const ROWS = new Map(SETTINGS_ROWS.map((entry) => [entry.id, entry]));
const isSection = (id: string): id is SettingsSectionId => SETTINGS_SECTIONS.some((section) => section.id === id);

export interface SettingsTarget {
  readonly section: SettingsSectionId;
  /** The row to bring into view (and open, for a fold), or null for the section's top. */
  readonly row: string | null;
}

function rowTarget(id: string): SettingsTarget | null {
  const entry = ROWS.get(OLD_NAMES[id] ?? id);
  return entry === undefined ? null : { section: entry.section, row: entry.id };
}

/** `?row=` wins; else the #hash, a section or a row; else General. */
export function settingsTarget(hash: string | null | undefined, rowParam?: string | null): SettingsTarget {
  const fromRow = rowParam ? rowTarget(rowParam) : null;
  if (fromRow !== null) return fromRow;
  const id = (hash ?? "").replace(/^#/, "");
  const section = OLD_NAMES[id] ?? id;
  if (isSection(section)) return { section, row: null };
  return rowTarget(id) ?? { section: "general", row: null };
}

/** A Settings section or row as a router link (`<Link {...settingsLink("theme")} />`). */
export function settingsLink(id: SettingsSectionId | string): { readonly to: "/settings"; readonly hash: string; readonly search: { readonly row?: string } } {
  const target = settingsTarget(id);
  return { to: "/settings", hash: target.section, search: target.row === null ? {} : { row: target.row } };
}

/** The route's search: only `row` is ours. */
export function settingsSearch(search: Record<string, unknown>): { row?: string } {
  return typeof search.row === "string" && search.row !== "" ? { row: search.row } : {};
}
