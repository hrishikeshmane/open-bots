/**
 * Settings' eight sections (simplify-v04 change 9; Providers after T3's, 2026-10-20; Channels
 * beside Notifications, docs/hld/channels.md §5.1): General · Providers · Notifications · Channels ·
 * Phone · Safety · Advanced · About. The URL's #hash picks one: a section's own id, or any anchor inside it (the
 * links that predate the sections, #handoffs, #this-device, #devices…, still land).
 */
export const SETTINGS_SECTIONS = [
  { id: "general", title: "General" },
  { id: "providers", title: "Providers" },
  { id: "notifications", title: "Notifications" },
  { id: "channels", title: "Channels" },
  { id: "phone", title: "Phone" },
  { id: "safety", title: "Safety" },
  { id: "advanced", title: "Advanced" },
  { id: "about", title: "About" },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

/** Anchors inside a section → that section. */
const ANCHORS: Readonly<Record<string, SettingsSectionId>> = {
  "your-name": "general",
  "new-bots": "general",
  routines: "general",
  appearance: "general",
  claude: "providers",
  codex: "providers",
  "settings-file": "providers",
  "builtin-providers": "providers",
  "this-device": "notifications",
  "push-events": "notifications",
  "push-bots": "notifications",
  "push-ntfy": "notifications",
  "push-limits": "notifications",
  slack: "channels",
  telegram: "channels",
  "telegram-messages": "channels",
  "telegram-pairing": "channels",
  "slack-messages": "channels",
  "slack-pairing": "channels",
  devices: "phone",
  rules: "safety",
  handoffs: "safety",
  "handoff-limits": "safety",
  sidebar: "advanced",
  "bots-runtime": "advanced",
  sandbox: "advanced",
  mcp: "advanced",
  apps: "advanced",
  servers: "advanced",
  diagnostics: "advanced",
  "apps-runtime": "advanced",
  "sign-in-keys": "advanced",
};

export function settingsSectionOf(hash: string | null | undefined): SettingsSectionId {
  const id = (hash ?? "").replace(/^#/, "");
  if (SETTINGS_SECTIONS.some((section) => section.id === id)) return id as SettingsSectionId;
  return ANCHORS[id] ?? "general";
}
