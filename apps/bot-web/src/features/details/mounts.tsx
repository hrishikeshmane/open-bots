/**
 * What the Bot panel mounts from three other shell units (docs/design/shell/README.md §9), each
 * behind the name that unit exports. Until a unit lands, its name here holds today's control, so
 * the panel works on its own; when it lands, its line below becomes a re-export:
 *
 *   BotModelPicker     S4, features/bots/BotModelPicker.tsx (the model picker, §5)
 *   BotFallbackPicker  S4, the same file (the fallback model, §5.1); null hides the Fallback rows
 *   ComputerTab        S6, the Computer tab (§4.1)
 *   PanelShare         S2, the chat header's Share menu, moved into the panel's top bar (§3)
 */
import { MenuItem, MenuPopup, Menu, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, CopyIcon, Share2Icon, UploadIcon } from "lucide-react";
import type { ComponentType } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { useServerInfo } from "../../connection/hooks";
import { useComputerAvailable } from "../../connection/launcherComputer";
import { setPanelPlace } from "./panelNav";
import { ScreenSection } from "./ScreenPreview";
import { BotComputerPage } from "./settingsPages";
import { modelLabel, type DetailsBot } from "./useDetailsBot";
import { useSelectedBot } from "./useSelectedBot";

/** A row's value as a pill that opens something (the Model row's). */
export const VALUE_PILL =
  "press inline-flex h-7 min-w-0 max-w-full items-center gap-1 rounded-full bg-pill px-2.5 text-[13px] text-foreground outline-none transition-colors duration-(--duration-color) hover:bg-pill-hover focus-visible:ring-2 focus-visible:ring-ring max-md:h-9";

/** Stand-in for S4's picker: the model's name as a pill; it opens today's Provider and Model selects (the Model sub-page). */
function ModelPillStub(props: { readonly bot: DetailsBot }) {
  const info = useServerInfo(props.bot.environmentId);
  const label = modelLabel(info, props.bot.model) ?? "Choose a model";
  return (
    <button
      className={VALUE_PILL}
      data-testid="panel-model"
      onClick={() => setPanelPlace({ slug: props.bot.slug, tab: "details", page: "model", dialog: null })}
      title={label}
      type="button"
    >
      <span className="truncate">{label}</span>
      <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 text-faint" />
    </button>
  );
}

export const BotModelPicker: ComponentType<{ readonly bot: DetailsBot }> = ModelPillStub;
export const BotFallbackPicker: ComponentType<{ readonly bot: DetailsBot; readonly scope: "chat" | "bot" }> | null = null;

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
