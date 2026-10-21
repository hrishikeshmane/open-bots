/**
 * Settings' seven sections (simplify-v04 change 9; Providers after T3's, 2026-10-20): General ·
 * Providers · Notifications · Phone · Safety · Advanced · About. The URL's #hash picks one: a section's own id, or any anchor inside it (the
 * links that predate the sections, #handoffs, #this-device, #devices…, still land).
 */
export const SETTINGS_SECTIONS = [
  { id: "general", title: "General" },
  { id: "providers", title: "Providers" },
  { id: "notifications", title: "Notifications" },
  { id: "phone", title: "Phone" },
  { id: "safety", title: "Safety" },
  { id: "advanced", title: "Advanced" },
  { id: "about", title: "About" },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

/** Anchors inside a section → that section. */
const ANCHORS: Readonly<Record<string, SettingsSectionId>> = {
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
