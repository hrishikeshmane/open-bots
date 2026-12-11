/**
 * What the Bot panel mounts from three other shell units (docs/design/shell/README.md §9), each
 * behind the name that unit exports. Until a unit lands, its name here holds today's control, so
 * the panel works on its own; when it lands, its line below becomes a re-export:
 *
 *   BotModelPicker     S4, features/bots/BotModelPicker.tsx (the model picker, §5): mounted
 *   ComputerTab        S6, the Computer tab (§4.1)
 *
 * No Fallback row until `SHOW_FALLBACK_ROW`: the switch isn't built yet, and a row that does nothing is clutter.
 *   PanelShare         S2, the chat header's Share menu, moved into the panel's top bar (§3)
 */
import { MenuItem, MenuPopup, Menu, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useNavigate } from "@tanstack/react-router";
import type { ModelRef } from "@open-bots/t3-adapter";
import { CopyIcon, Share2Icon, UploadIcon } from "lucide-react";
import type { ComponentType } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { useComputerAvailable } from "../../connection/launcherComputer";
import { lastBotRecord, modelOf, switchBotModel, useBotRecord } from "../../lib/bots";
import { toast } from "../../lib/toast";
import { BotModelPicker as RealBotModelPicker } from "../bots/BotModelPicker";
import { useBotProviderChoices } from "../bots/providers";
import { setPanelPlace } from "./panelNav";
import { ScreenSection } from "./ScreenPreview";
import { BotComputerPage } from "./settingsPages";
import type { DetailsBot } from "./useDetailsBot";
import { useSelectedBot } from "./useSelectedBot";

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

/** Stand-in for S6's tab: today's Computer pieces (the live preview, then its switch and Open screen), or why there is none. */
function ComputerTabStub(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  const slug = state.status === "ready" ? state.bot.slug : null;
  const available = useComputerAvailable(slug ?? "");
  if (slug === null) return null;
  if (available === false) {
    return (
      <p className="px-4 pt-2 text-center text-[13px] text-muted-foreground" data-testid="computer-unavailable">
        There's no browser for Bots on this computer yet.
      </p>
    );
  }
  return (
    <div className="grid gap-6">
      <ScreenSection selection={props.selection} variant="panel" />
      <BotComputerPage selection={props.selection} />
    </div>
  );
}

export const ComputerTab: ComponentType<DetailsSectionProps> = ComputerTabStub;

/** Stand-in for S2's Share menu: what of it the panel can do on its own (Export, Duplicate). */
function PanelShareStub(props: { readonly slug: string; readonly name: string; readonly className?: string }) {
  const navigate = useNavigate();
  return (
    <Menu>
      <MenuTrigger
        render={<button aria-label={`Share ${props.name}`} className={cn("press grid size-9 place-items-center rounded-full bg-pill text-foreground outline-none hover:bg-pill-hover focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-pill-hover", props.className)} data-testid="panel-share" title="Share" type="button" />}
      >
        <Share2Icon aria-hidden="true" className="size-4" />
      </MenuTrigger>
      <MenuPopup align="end" className="w-60">
        <MenuItem data-testid="panel-share-export" onClick={() => void navigate({ to: "/bots/$slug/export", params: { slug: props.slug } })}>
          <UploadIcon />
          Export {props.name}…
        </MenuItem>
        <MenuItem data-testid="panel-share-duplicate" onClick={() => setPanelPlace({ slug: props.slug, tab: "advanced", page: null, dialog: "duplicate" })}>
          <CopyIcon />
          Duplicate…
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

export const PanelShare: ComponentType<{ readonly slug: string; readonly name: string; readonly className?: string }> = PanelShareStub;
