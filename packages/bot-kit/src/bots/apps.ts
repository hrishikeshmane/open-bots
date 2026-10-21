/** Display names for Executor app slugs (what the UI shows instead of "google-calendar"). */
const NAMES: Readonly<Record<string, string>> = {
  gmail: "Gmail",
  "google-calendar": "Google Calendar",
  "google-drive": "Google Drive",
  "google-docs": "Google Docs",
  "google-sheets": "Google Sheets",
  "google-chat": "Google Chat",
  slack: "Slack",
  github: "GitHub",
  gitlab: "GitLab",
  notion: "Notion",
  linear: "Linear",
  jira: "Jira",
  outlook: "Outlook",
  stripe: "Stripe",
  hubspot: "HubSpot",
};

/** The app slugs OpenBots knows by name: the only apps a template or a described Bot may ask for. */
export const KNOWN_APP_SLUGS: ReadonlyArray<string> = Object.keys(NAMES);

/** "google-calendar" → "Google Calendar"; unknown slugs are title-cased word by word. */
export function appName(slug: string): string {
  return NAMES[slug] ?? slug.split(/[-_]+/).filter(Boolean).map((word) => word[0]!.toUpperCase() + word.slice(1)).join(" ");
}
