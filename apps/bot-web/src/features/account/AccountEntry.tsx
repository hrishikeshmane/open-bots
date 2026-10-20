import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { Popover, PopoverPopup, PopoverTrigger } from "@open-bots/bot-ui/components/popover";
import { Link } from "@tanstack/react-router";
import { lazy, Suspense, useState } from "react";

import type { ToolbarItemProps } from "../../app/registry/types";
import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { SheetDone } from "../../app/shell/Toolbar";
import { shortHostLabel, useActiveServer } from "../connection/health";
import { useRegistry } from "../settings/useRegistry";
import { AccountPanel, ConnectAppsPill, HostAvatar } from "./AccountPanel";

/** Grok's apps dialog, loaded on first open (it is the /apps page's content). */
const ConnectAppsDialog = lazy(() => import("../connectors/ConnectAppsPage").then((module) => ({ default: module.ConnectAppsDialog })));

/**
 * Sidebar footer (desktop/tablet), Grok's (calm-ui §1.1): your avatar, then one "Connect apps" pill
 * with the connected apps' icons. The avatar opens the account menu above it (the host, its plan
 * meter, appearance, readiness, Settings); its dot shows only while the connection isn't healthy.
 * Phones show the sheet from the home bar instead.
 */
export function AccountFooterRow() {
  const { environment, health } = useActiveServer();
  const [open, setOpen] = useState(false);
  const [apps, setApps] = useState(false);
  // Mounted from the first open on, so closing it plays the dialog's exit.
  const [appsLoaded, setAppsLoaded] = useState(false);
  return (
    <div className="flex min-w-0 items-center gap-2 ps-0.5" data-testid="account-row">
      {environment === null ? (
        // Unpaired: one "Not connected", and the way out on the second line (QA-012).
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
      ) : (
        <>
          <Popover onOpenChange={setOpen} open={open}>
            <PopoverTrigger
              aria-label={`Account: ${shortHostLabel(environment.label)}`}
              className="press shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="account-button"
              title={environment.label}
            >
              <HostAvatar className="size-9! text-[12px]!" dot="problems" size="row" />
              <span className="sr-only" data-state={health.state} data-testid="connection-status">
                {health.label}
              </span>
            </PopoverTrigger>
            <PopoverPopup align="start" data-testid="account-popover" side="top" sideOffset={8} width="md">
              <AccountPanel className="min-w-0" onNavigate={() => setOpen(false)} showRecent />
            </PopoverPopup>
          </Popover>
          <ConnectAppsPill
            onOpen={() => {
              setAppsLoaded(true);
              setApps(true);
            }}
          />
          {appsLoaded ? (
            <Suspense fallback={null}>
              <ConnectAppsDialog onOpenChange={setApps} open={apps} />
            </Suspense>
          ) : null}
        </>
      )}
    </div>
  );
}

/**
 * Phone home bar, left: the account avatar opening the account sheet (mockup `.acct-sheet`). It
 * replaces the shell's default account button, so the sheet also lists the other features'
 * footer rows (Hidden Bots…). Desktop and tablet use the footer row instead.
 */
export function AccountSheetButton({ mode }: ToolbarItemProps) {
  const [open, setOpen] = useState(false);
  const registry = useRegistry();
  if (mode !== "phone") return null;
  const others = (registry?.sidebar.footer ?? []).filter((section) => !section.id.startsWith("account."));
  return (
    <>
      <button aria-label="Account" className="press rounded-full" data-testid="account-sheet-button" onClick={() => setOpen(true)} type="button">
        <HostAvatar size="bar" />
      </button>
      <Drawer onOpenChange={setOpen} open={open} swipeDirection="down">
        <DrawerPopup className="max-h-[92dvh] pb-[calc(env(safe-area-inset-bottom)+12px)]" data-testid="account-sheet" side="bottom">
          <DrawerHandle />
          <DrawerTitle className="sr-only">Account</DrawerTitle>
          <SheetDone className="absolute end-3.5 top-3.5 z-10" mode={mode} onDone={() => setOpen(false)} />
          <DrawerContent className="px-5 pt-6 pb-3">
            <AccountPanel
              className="[&_[data-slot=account-identity]]:pe-14"
              extraRows={
                others.length > 0 ? (
                  <div className="grid gap-0.5" onClick={() => setOpen(false)}>
                    {others.map((section) => (
                      <section.component key={section.id} />
                    ))}
                  </div>
                ) : null
              }
              onNavigate={() => setOpen(false)}
              showRecent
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
      <PageHeader noDetailsToggle subtitle="Server, plan, appearance" title="Account" />
      <PageBody narrow>
        <AccountPanel className="max-w-md" showRecent />
      </PageBody>
    </>
  );
}
