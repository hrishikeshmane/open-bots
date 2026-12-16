import type { PanelPageId } from "./panelNav";

/** Each panel sub-page's title (the header's, beside Back): here, light, for the shell's header row. */
export const PANEL_PAGE_TITLES: Readonly<Record<PanelPageId, string>> = {
  profile: "Profile",
  instructions: "Instructions",
  memory: "Memory",
  skills: "Skills",
  helpers: "Helpers",
  pages: "Pages",
  permissions: "Permissions",
  rules: "Saved rules",
  folder: "Its folder",
  computer: "Computer",
  notifications: "Notifications",
  voice: "Read replies aloud",
  sidebar: "In the sidebar",
  apps: "Apps",
  chats: "Chats",
  files: "Files",
  routines: "Routines",
};
