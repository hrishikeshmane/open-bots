/**
 * The pure parts of "{Name} settings" (BotSettingsPage.tsx), apart so register.tsx and the panel can
 * import them without the page (which reads the registry).
 */
import { createContext, useContext } from "react";

import type { BotSettingsPage } from "../../app/registry/types";
import type { EditIntent } from "./EditBotPage";

/** The section a `?section=` names: a registered page, else the first (Profile). */
export function botSettingsSectionOf(pages: ReadonlyArray<Pick<BotSettingsPage, "id">>, section: unknown): string {
  return typeof section === "string" && pages.some((page) => page.id === section) ? section : (pages[0]?.id ?? "profile");
}

/** The route's search: only `section`, a string (the page falls back to Profile for an unknown one). */
export const validateBotSettingsSearch = (search: Record<string, unknown>): { section?: string } => (typeof search.section === "string" && search.section !== "" ? { section: search.section } : {});

/** Duplicate or Delete open over Profile (`/bots/$slug/duplicate`, `/bots/$slug/delete`), else null. */
export const BotSettingsIntent = createContext<EditIntent>(null);
export const useBotSettingsIntent = (): EditIntent => useContext(BotSettingsIntent);
