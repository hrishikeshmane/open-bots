import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { recommendedCards } from "@open-bots/bot-kit/connectors";
import { Menu, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@open-bots/bot-ui/components/tooltip";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import type { SidebarSection, ToolbarItemProps } from "../../app/registry/types";
import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useShell } from "../../app/shell/ShellContext";
import { SheetDone } from "../../app/shell/Toolbar";
import { useIsPhoneCredential } from "../../connection/control";
import { ownerDisplayName, useOwnerName } from "../../lib/owner";
import { useActiveServer } from "../connection/health";
import { useRegistry } from "../settings/useRegistry";
import { toast } from "~/lib/toast";
import { useExecutor } from "../../lib/connectors";
import { ForgetServerDialog } from "../connection/ServerList";
import { useAppCards } from "../connectors/appsModel";
import { AppMark } from "../connectors/parts";
import { AccountMenuPopup } from "./AccountMenu";
import { AccountPanel, HostAvatar, openConnectAppsFor, useConnectApps } from "./AccountPanel";


/**
 * The sidebar's owner row (desktop/tablet; Grok's footer, grok-visual-gap §1.4): your 36px avatar
 * opening the account menu above it (AccountMenu.tsx), then
 *   no app connected yet   a wide "Connect apps" pill with three recommended apps' icons
 *   apps connected         your full name and a round apps button
 * both opening Connect apps. Only while an app a Bot uses needs you, one quiet amber line sits
 * above it ("Gmail is signed out"), opening the dialog on that app. The avatar's dot shows only
 * while the connection isn't healthy. Phones show the sheet from the home bar instead.
 */
export function AccountFooterRow() {
  const { environment, health } = useActiveServer();
  const owner = useOwnerName();
  const [open, setOpen] = useState(false);
  const [forget, setForget] = useState(false);
  const registry = useRegistry();
  const apps = useConnectApps();
  const phoneCredential = useIsPhoneCredential();
  const rail = useShell().sidebarForm === "rail";
  if (environment === null && rail) {
    return (
      <Link aria-label="Not connected: pair a server" className="grid size-12 place-items-center rounded-xl outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring" data-testid="account-connect" title="Not connected" to="/connect">
        <HostAvatar size="row" />
        <span aria-hidden="true" className="sr-only" data-state={health.state} data-testid="connection-status">
          {health.label}
        </span>
      </Link>
    );
  }
  if (environment === null) {
    return (
      <div className="flex min-w-0 items-center gap-2 ps-0.5" data-testid="account-row">
        {/* Unpaired: one "Not connected", and the way out on the second line (QA-012). */}
        <Link
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[10px] px-1.5 py-1 text-start outline-none hover:bg-row-hover focus-visible:bg-row-hover"
          data-testid="account-connect"
          to="/connect"
        >
          <HostAvatar size="row" />
          <span className="min-w-0 flex-1">
            <b className="block truncate text-[13px] font-medium text-strong">Not connected</b>
            <span className="block truncate text-[12px] text-strong underline decoration-border underline-offset-2">Pair a server</span>
          </span>
          {/* The visible line already says it; this one stays for QA (data-state). */}
          <span aria-hidden="true" className="sr-only" data-state={health.state} data-testid="connection-status">
            {health.label}
          </span>
        </Link>
      </div>
    );
  }
  const name = ownerDisplayName(owner.name, environment.label);
  const appsLine = phoneCredential ? null : apps.line;
  const menu = (
    <AccountMenuPopup
      environmentId={environment.environmentId}
      onForget={() => {
        setOpen(false);
        setForget(true);
      }}
      sections={registry?.sidebar.account ?? []}
      side={rail ? "right" : "top"}
    />
  );
  const forgetDialog = (
    <ForgetServerDialog
      active
      environment={environment}
      onError={(error) => toast({ type: "error", title: `Couldn't forget this server: ${error}` })}
      onOpenChange={setForget}
      open={forget}
    />
  );
  if (rail) {
    // The rail (shell design §4): your avatar only, with an amber dot while an app needs you (the
    // attention line's rail form); the menu opens beside it.
    return (
      <>
        <Menu onOpenChange={setOpen} open={open}>
          <MenuTrigger
            aria-label={appsLine === null ? `Account: ${name}` : `Account: ${name}, ${appsLine}`}
            className="press relative grid size-12 place-items-center rounded-xl outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-row-hover"
            data-testid="account-button"
            title={appsLine ?? name}
          >
            <HostAvatar className="size-9! text-[12.5px]!" dot="problems" size="row" />
            {appsLine !== null ? <span aria-hidden="true" className="absolute end-1.5 top-1.5 size-2.5 rounded-full bg-warning shadow-[0_0_0_2px_var(--sidebar)]" data-testid="apps-attention-dot" /> : null}
            <span className="sr-only" data-state={health.state} data-testid="connection-status">
              {health.label}
            </span>
          </MenuTrigger>
          {menu}
        </Menu>
        {forgetDialog}
      </>
    );
  }
  // The pill until something is connected (Grok's first-run footer); a phone's token can't connect apps.
  const pill = !phoneCredential && apps.connected === 0;
  return (
    <div className="grid min-w-0 gap-1">
      {appsLine !== null ? (
        // Not an alert (no live region): the announcer speaks for Bots, this waits to be seen.
        <button
          className="press flex min-h-9 min-w-0 items-center gap-2 rounded-[10px] bg-[color-mix(in_srgb,var(--warning)_9%,transparent)] px-2.5 text-start text-[12.5px] font-medium text-warning-foreground hover:bg-[color-mix(in_srgb,var(--warning)_14%,transparent)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-11"
          data-testid="apps-attention"
          onClick={() => openConnectAppsFor(apps.needsYou)}
          type="button"
        >
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
          <span className="min-w-0 flex-1 truncate">{appsLine}</span>
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
        </button>
      ) : null}
      <div className="flex min-h-11 min-w-0 items-center gap-2" data-state={pill ? "connect-apps" : "apps"} data-testid="account-row">
        <Menu onOpenChange={setOpen} open={open}>
          <MenuTrigger
            aria-label={`Account: ${name}`}
            className={cn(
              "press flex min-w-0 items-center gap-2.5 rounded-full text-start outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-row-hover",
              pill ? "shrink-0" : "flex-1 py-1 ps-0.5 pe-2",
            )}
            data-testid="account-button"
            title={environment.label}
          >
            <HostAvatar className="size-9! border-0! bg-surface! text-[12.5px]!" dot="problems" size="row" />
            {pill ? null : (
              <span className="enter-fade min-w-0 flex-1 truncate text-[15px] text-strong" data-testid="account-row-name" dir="auto">
                {name}
              </span>
            )}
            <span className="sr-only" data-state={health.state} data-testid="connection-status">
              {health.label}
            </span>
          </MenuTrigger>
          {menu}
        </Menu>
        {phoneCredential ? null : pill ? (
          <ConnectAppsPill onOpen={() => openConnectAppsFor(apps.needsYou)} />
        ) : (
          // Grok's apps button (the connectors feature's one dialog, loaded on first open).
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  aria-label={appsLine === null ? "Connect apps" : `Connect apps, ${appsLine}`}
                  className="press grid size-9 shrink-0 place-items-center rounded-full bg-surface text-muted-foreground outline-none hover:bg-control hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  data-attention={appsLine !== null || undefined}
                  data-testid="connect-apps"
                  onClick={() => openConnectAppsFor(apps.needsYou)}
                  type="button"
                />
              }
            >
              <AppsGlyph />
            </TooltipTrigger>
            <TooltipPopup side="top">Connect apps</TooltipPopup>
          </Tooltip>
        )}
      </div>
      {forgetDialog}
    </div>
  );
}

/** A 2×2 grid with a plus in its last cell (Grok's apps glyph), drawn so the plus reads at 16px. */
function AppsGlyph() {
  return (
    <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
      <rect height="7" rx="1.5" width="7" x="3" y="3" />
      <rect height="7" rx="1.5" width="7" x="14" y="3" />
      <rect height="7" rx="1.5" width="7" x="3" y="14" />
      <path d="M17.5 14v7M14 17.5h7" />
    </svg>
  );
}

/** "Connect apps" with the first three recommended apps' icons overlapping (bot-kit `recommendedCards`). */
function ConnectAppsPill(props: { readonly onOpen: () => void }) {
  const executor = useExecutor();
  const { cards } = useAppCards("value" in executor ? executor.value : null);
  const shown = recommendedCards(cards ?? [], { limit: 3 });
  return (
    <button
      className="press enter-fade flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-full bg-surface ps-4 pe-3 text-start text-[15px] text-strong outline-none hover:bg-control focus-visible:ring-2 focus-visible:ring-ring"
      data-testid="connect-apps"
      onClick={props.onOpen}
      type="button"
    >
      <span className="min-w-0 flex-1 truncate">Connect apps</span>
      <span aria-hidden="true" className="flex shrink-0 -space-x-1.5" data-testid="connect-apps-icons">
        {shown.map((card) => (
          <AppMark className="rounded-full shadow-[0_0_0_2px_var(--surface)]" icons={card.icons} key={card.key} size={20} slug={card.app?.slug ?? card.tile} />
        ))}
      </span>
    </button>
  );
}

/** Other features' account-menu rows (Hidden Bots…); a tap on one closes the menu. */
function AccountMenuRows(props: { readonly sections: ReadonlyArray<SidebarSection>; readonly onNavigate: () => void }) {
  if (props.sections.length === 0) return null;
  return (
    <div className="grid gap-0.5" onClick={props.onNavigate}>
      {props.sections.map((section) => (
        <section.component key={section.id} />
      ))}
    </div>
  );
}

/**
 * Phone home bar, left: the account avatar opening the account sheet (mockup `.acct-sheet`). It
 * replaces the shell's default account button; the sheet lists the other features' account rows
 * (Hidden Bots…) as the desktop menu does. Desktop and tablet use the owner row instead.
 */
export function AccountSheetButton({ mode }: ToolbarItemProps) {
  const [open, setOpen] = useState(false);
  const registry = useRegistry();
  if (mode !== "phone") return null;
  const others = registry?.sidebar.account ?? [];
  return (
    <>
      {/* A 36px avatar in a 44px target (shell design §8). */}
      <button aria-label="Account" className="press grid size-11 shrink-0 place-items-center rounded-full" data-testid="account-sheet-button" onClick={() => setOpen(true)} type="button">
        <HostAvatar className="size-9! text-[12.5px]!" size="bar" />
      </button>
      <Drawer onOpenChange={setOpen} open={open} swipeDirection="down">
        <DrawerPopup className="max-h-[92dvh] pb-[calc(env(safe-area-inset-bottom)+12px)]" data-testid="account-sheet" side="bottom">
          <DrawerHandle />
          <DrawerTitle className="sr-only">Account</DrawerTitle>
          <SheetDone className="absolute end-3.5 top-3.5 z-10" mode={mode} onDone={() => setOpen(false)} />
          <DrawerContent className="px-5 pt-6 pb-3">
            <AccountPanel
              className="[&_[data-slot=account-identity]]:pe-14"
              extraRows={<AccountMenuRows onNavigate={() => setOpen(false)} sections={others} />}
              onNavigate={() => setOpen(false)}
            />
          </DrawerContent>
        </DrawerPopup>
      </Drawer>
    </>
  );
}

/** /account: the same panel as a page (palette, deep links). */
export function AccountPage() {
  return (
    <>
      <PageHeader noDetailsToggle subtitle="Server, providers, appearance" title="Account" />
      <PageBody narrow>
        <AccountPanel className="max-w-md" />
      </PageBody>
    </>
  );
}
