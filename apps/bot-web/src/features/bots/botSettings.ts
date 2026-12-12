/** The pure part of the old "{Name} settings" route (BotSettingsPage.tsx), apart so register.tsx can import it without the page. */

/** The route's search: only `section`, a string (the panel opens Advanced for an unknown one: features/details/panelNav). */
export const validateBotSettingsSearch = (search: Record<string, unknown>): { section?: string } => (typeof search.section === "string" && search.section !== "" ? { section: search.section } : {});
