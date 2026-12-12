/**
 * The old "{Name} settings" links (shell design §4: the panel is the settings). `/bots/$slug/edit`
 * with `?section=`, `/bots/$slug/duplicate` and `/bots/$slug/delete` stay routes, so every link,
 * push and palette command into a Bot's settings keeps working: each asks the Bot panel for the
 * same editor (features/details/panelNav `placeOfSection`: Profile, Permissions, Apps, Computer,
 * Helpers, Pages, Skills, Notifications, Memory, Files, Chats; Routines is the Details tab; no
 * section the Advanced tab), or for Advanced with that dialog open, then closes over the Bot's chat
 * (app/shell/appModal: opened cold, the chat is the page behind it). The panel opens there
 * (features/details/BotPanel `PanelOpener`).
 */
import { useParams, useRouter, useSearch } from "@tanstack/react-router";
import { useLayoutEffect } from "react";

import { closeAppModal } from "../../app/shell/appModal";
import { placeOfSection, requestPanelPlace } from "../details/panelNav";
import type { EditIntent } from "./EditBotPage";

export function BotSettingsPage(props: { readonly intent?: EditIntent }) {
  const { slug } = useParams({ strict: false }) as { slug: string };
  const search = useSearch({ strict: false }) as { section?: string };
  const router = useRouter();
  const intent = props.intent ?? null;
  const section = search.section;
  useLayoutEffect(() => {
    requestPanelPlace(intent === null ? placeOfSection(slug, section) : { slug, tab: "advanced", page: null, dialog: intent });
    closeAppModal(router);
  }, [router, slug, section, intent]);
  return null;
}

/** `/bots/$slug/duplicate`: the panel's Advanced tab with Duplicate open. */
export const DuplicateBotPage = () => <BotSettingsPage intent="duplicate" />;
/** `/bots/$slug/delete`: the panel's Advanced tab with Delete open. */
export const DeleteBotPage = () => <BotSettingsPage intent="delete" />;
