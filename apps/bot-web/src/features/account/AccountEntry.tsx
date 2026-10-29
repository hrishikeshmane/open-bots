import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { Popover, PopoverPopup, PopoverTrigger } from "@open-bots/bot-ui/components/popover";
import { Button } from "@open-bots/bot-ui/components/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@open-bots/bot-ui/components/tooltip";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, PlugIcon } from "lucide-react";
import { useState } from "react";

import type { SidebarSection, ToolbarItemProps } from "../../app/registry/types";
import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useShell } from "../../app/shell/ShellContext";
import { SheetDone } from "../../app/shell/Toolbar";
import { useIsPhoneCredential } from "../../connection/control";
import { ownerDisplayName, useOwnerName } from "../../lib/owner";
import { useActiveServer } from "../connection/health";
import { useRegistry } from "../settings/useRegistry";
import { AccountPanel, HostAvatar, openConnectAppsFor, useConnectApps } from "./AccountPanel";


/**
 * The sidebar's owner row (desktop/tablet; shell design §2): your initials and name, opening the
 * account menu above it (Connect apps, Providers, Hidden Bots, appearance, readiness, Settings,
 * the version), then the plug: Connect apps in one tap. Only while an app a Bot uses needs you,
 * one quiet amber line sits above it ("Gmail is signed out"), opening the dialog on that app. The
 * avatar's dot shows only while the connection isn't healthy. Phones show the sheet from the home
 * bar instead.
 */
export function AccountFooterRow() {
  const { environment, health } = useActiveServer();
  const owner = useOwnerName();
  const [open, setOpen] = useState(false);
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
  const menu = <AccountPanel className="min-w-0" extraRows={<AccountMenuRows onNavigate={() => setOpen(false)} sections={registry?.sidebar.account ?? []} />} onNavigate={() => setOpen(false)} />;
  if (rail) {
    // The rail (shell design §4): your avatar only, with an amber dot while an app needs you (the
    // attention line's rail form); the menu opens beside it.
    return (
      <Popover onOpenChange={setOpen} open={open}>
        <PopoverTrigger
          aria-label={appsLine === null ? `Account: ${name}` : `Account: ${name}, ${appsLine}`}
          className="press relative grid size-12 place-items-center rounded-xl outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-row-hover"
          data-testid="account-button"
          title={appsLine ?? name}
        >
          <HostAvatar className="size-8! text-[11.5px]!" dot="problems" size="row" />
          {appsLine !== null ? <span aria-hidden="true" className="absolute end-2 top-2 size-2.5 rounded-full bg-warning shadow-[0_0_0_2px_var(--sidebar)]" data-testid="apps-attention-dot" /> : null}
          <span className="sr-only" data-state={health.state} data-testid="connection-status">
            {health.label}
          </span>
        </PopoverTrigger>
        <PopoverPopup align="end" data-testid="account-popover" side="right" sideOffset={8} width="md">
          {menu}
        </PopoverPopup>
      </Popover>
    );
  }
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
      <div className="flex min-w-0 items-center gap-1" data-testid="account-row">
        <Popover onOpenChange={setOpen} open={open}>
          <PopoverTrigger
            aria-label={`Account: ${name}`}
            className="press flex min-w-0 flex-1 items-center gap-2.5 rounded-[10px] px-1.5 py-1 text-start outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-row-hover"
            data-testid="account-button"
            title={environment.label}
          >
            <HostAvatar className="size-7! text-[11px]!" dot="problems" size="row" />
            <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-strong" data-testid="account-row-name" dir="auto">
              {name}
            </span>
            <span className="sr-only" data-state={health.state} data-testid="connection-status">
              {health.label}
            </span>
          </PopoverTrigger>
          <PopoverPopup align="start" data-testid="account-popover" side="top" sideOffset={8} width="md">
            {menu}
          </PopoverPopup>
        </Popover>
        {phoneCredential ? null : (
          // Grok's apps dialog (the connectors feature's one dialog, loaded on first open), one tap away.
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-label={appsLine === null ? "Connect apps" : `Connect apps, ${appsLine}`}
                  className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
                  data-attention={appsLine !== null || undefined}
                  data-testid="connect-apps"
                  onClick={() => openConnectAppsFor(apps.needsYou)}
                  size="icon-sm"
                  variant="ghost"
                />
              }
            >
              <PlugIcon className="size-4" />
            </TooltipTrigger>
            <TooltipPopup side="top">Connect apps</TooltipPopup>
          </Tooltip>
        )}
      </div>
    </div>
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
