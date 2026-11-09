/**
 * Phone home bar, left: your avatar, opening the account sheet. The sheet is who you are and the
 * account menu's own rows (AccountMenu.tsx `AccountSheetRows`), so the phone and the computer show
 * one account surface. Desktop and tablet use the owner row (AccountEntry.tsx) instead.
 */
import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { XIcon } from "lucide-react";
import { useState } from "react";

import type { ToolbarItemProps } from "../../app/registry/types";
import { ownerDisplayName, useOwnerName } from "../../lib/owner";
import { toast } from "~/lib/toast";
import { shortHostLabel, useActiveServer } from "../connection/health";
import { ForgetServerDialog } from "../connection/ServerList";
import { useRegistry } from "../settings/useRegistry";
import { AccountSheetRows } from "./AccountMenu";
import { HostAvatar } from "./parts";

export function AccountSheetButton({ mode }: ToolbarItemProps) {
  const [open, setOpen] = useState(false);
  const [forget, setForget] = useState(false);
  const registry = useRegistry();
  const { environment } = useActiveServer();
  const owner = useOwnerName();
  if (mode !== "phone") return null;
  return (
    <>
      {/* A 36px avatar in a 44px target (shell design §8). */}
      <button aria-label="Account" className="press grid size-11 shrink-0 place-items-center rounded-full" data-testid="account-sheet-button" onClick={() => setOpen(true)} type="button">
        <HostAvatar className="size-9! text-[12.5px]!" size="bar" />
      </button>
      <Drawer onOpenChange={setOpen} open={open} swipeDirection="down">
        <DrawerPopup className="max-h-[92dvh] pb-[calc(var(--safe-bottom,0px)+12px)]" data-testid="account-sheet" side="bottom">
          <DrawerHandle />
          <div className="flex min-w-0 items-center gap-3 px-5 pt-3 pb-2">
            <HostAvatar size="lg" />
            <div className="min-w-0 flex-1">
              <DrawerTitle className="truncate text-[17px] font-medium text-strong" data-testid="account-name">
                {environment ? ownerDisplayName(owner.name, environment.label) : "Not connected"}
              </DrawerTitle>
              <p className="truncate text-[13.5px] text-muted-foreground">{environment ? `On ${shortHostLabel(environment.label)}` : "Connect this browser to a server"}</p>
            </div>
            <button aria-label="Close" className="press grid size-11 shrink-0 place-items-center rounded-full bg-control text-muted-foreground" data-testid="account-sheet-close" onClick={() => setOpen(false)} type="button">
              <XIcon aria-hidden className="size-5" />
            </button>
          </div>
          <DrawerContent className="px-2 pt-1 pb-2">
            <AccountSheetRows
              environmentId={environment?.environmentId ?? null}
              onForget={() => setForget(true)}
              onNavigate={() => setOpen(false)}
              sections={registry?.sidebar.account ?? []}
            />
          </DrawerContent>
        </DrawerPopup>
      </Drawer>
      {environment ? (
        <ForgetServerDialog
          active
          environment={environment}
          onError={(error) => toast({ type: "error", title: `Couldn't disconnect: ${error}` })}
          onOpenChange={setForget}
          open={forget}
        />
      ) : null}
    </>
  );
}
