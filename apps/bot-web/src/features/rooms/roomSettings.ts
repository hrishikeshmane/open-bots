/** "{Room} settings"' pages (./RoomSettingsPage): `?section=usage` opens Usage, anything else General. */
export type RoomSettingsPageId = "general" | "usage";

export const roomSettingsPageOf = (section: unknown): RoomSettingsPageId => (section === "usage" ? "usage" : "general");

/** The route's search: only a page it has (a stale or hand-typed one drops). */
export const validateRoomSettingsSearch = (search: Record<string, unknown>): { section?: RoomSettingsPageId } => (search.section === "usage" ? { section: "usage" } : {});
