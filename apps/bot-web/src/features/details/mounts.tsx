/**
 * What the Bot panel mounts from three other shell units (docs/design/shell/README.md §9):
 *
 *   BotModelPicker     S4, features/bots/BotModelPicker.tsx (the model picker, §5)
 *   ComputerTab        S6, ./ComputerTab (the Computer tab, §4.1)
 *   PanelShare         S2, features/chat/ChatHeader `ChatShareMenu`, in the panel's top bar (§3)
 *
 * No Fallback row until `SHOW_FALLBACK_ROW`: the switch isn't built yet, and a row that does nothing is clutter.
 */
import { MenuItem } from "@open-bots/bot-ui/components/menu";
import type { ModelRef } from "@open-bots/t3-adapter";
import { CopyIcon } from "lucide-react";
import type { ComponentType } from "react";

import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { lastBotRecord, modelOf, switchBotModel, useBotRecord } from "../../lib/bots";
import { toast } from "../../lib/toast";
import { useShell } from "../../app/shell/ShellContext";
import { botChatOfPath } from "../../lib/presence";
import { BotModelPicker as RealBotModelPicker } from "../bots/BotModelPicker";
import { ChatShareMenu } from "../chat/ChatHeader";
import { useBotProviderChoices } from "../bots/providers";
import { setPanelPlace } from "./panelNav";
import type { DetailsBot } from "./useDetailsBot";

/**
 * The Details › Model row's picker (S4's BotModelPicker, §5): This Bot writes the Bot's model through
 * the chat's own model switch (`switchBotModel`: bot.json and BotState, as the edit form's Save);
 * Every Bot is the picker's own.
 */
function PanelModelPicker(props: { readonly bot: DetailsBot; readonly role?: "model" | "fallback" }) {
  const { bot } = props;
  const { record } = useBotRecord(bot.slug);
  const providers = useBotProviderChoices(bot.environmentId);
  const phone = useIsPhoneCredential();
  const onChange = (model: ModelRef) => {
    const control = launcherControlClient();
    const current = lastBotRecord(bot.slug)?.record ?? record;
    if (current === null || control === null) return;
    void switchBotModel({ environmentId: bot.environmentId, control, record: current, model, driver: providers.driverOf(model.instanceId) }).then((result) => {
      if (!result.ok) toast({ type: "error", title: "Couldn't change its model", description: result.error });
    });
  };
  return <RealBotModelPicker botName={bot.name} disabled={phone} role={props.role ?? "model"} environmentId={bot.environmentId} onChange={onChange} slug={bot.slug} value={record === null ? bot.model : (modelOf(record) ?? bot.model)} />;
}

export const BotModelPicker: ComponentType<{ readonly bot: DetailsBot; readonly role?: "model" | "fallback" }> = PanelModelPicker;
export { SHOW_FALLBACK_ROW } from "../bots/BotModelPicker";

export { ComputerTab } from "./ComputerTab";

/**
 * Share in the panel's top bar (S2's `ChatShareMenu`: Copy link to this chat, Export chat, Export
 * {Name}…), with Duplicate after them. The chat is the one on screen: a side chat its path names,
 * else the Bot's home chat.
 */
function PanelShareMenu(props: { readonly slug: string; readonly name: string; readonly className?: string }) {
  const { record } = useBotRecord(props.slug);
  const shown = botChatOfPath(useShell().pathname, props.slug);
  const threadId = shown?.threadId ?? record?.homeThread?.id ?? null;
  const duplicate = (
    <MenuItem data-testid="panel-share-duplicate" onClick={() => setPanelPlace({ slug: props.slug, tab: "advanced", page: null, dialog: "duplicate" })}>
      <CopyIcon />
      Duplicate…
    </MenuItem>
  );
  if (threadId === null) return null;
  return <ChatShareMenu {...(props.className === undefined ? {} : { className: props.className })} extra={duplicate} name={props.name} slug={props.slug} threadId={threadId} />;
}

export const PanelShare: ComponentType<{ readonly slug: string; readonly name: string; readonly className?: string }> = PanelShareMenu;
