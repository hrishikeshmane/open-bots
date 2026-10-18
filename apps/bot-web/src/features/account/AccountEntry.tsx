import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { Popover, PopoverPopup, PopoverTrigger } from "@open-bots/bot-ui/components/popover";
import { Link } from "@tanstack/react-router";
import { Settings2Icon } from "lucide-react";
import { useState } from "react";

import type { ToolbarItemProps } from "../../app/registry/types";
import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { SheetDone } from "../../app/shell/Toolbar";
import { shortHostLabel, useActiveServer } from "../connection/health";
import { useRegistry } from "../settings/useRegistry";
import { AccountPanel, HostAvatar } from "./AccountPanel";
import { formatPercent } from "./format";
import { MiniMeter } from "./PlanCard";
import { usePlan } from "./usePlan";

/**
 * The second line of the account row, only when it has something to say (simplify-v04 change 2):
 * the connection problem, or a plan meter that is reported. Else the row is one line.
 */
function PlanLine() {
  const { environment, health } = useActiveServer();
  const { meter } = usePlan(environment?.environmentId ?? null);
  if (health.state !== "connected") {
    const bad = health.state === "server-down" || health.state === "unauthorized" || health.state === "blocked";
    return <span className={bad ? "truncate text-destructive-foreground" : "truncate"}>{health.label}</span>;
  }
  if (meter?.window) {
    return (
      <>
        <span className="truncate">{meter.label}</span>
        <MiniMeter percent={meter.window.usedPercent} />
        <span className="shrink-0">{formatPercent(meter.window.usedPercent)}</span>
      </>
    );
  }
  return null;
}

/** Whether the account row has a second line (`PlanLine` renders something). */
function usePlanLineShown(): boolean {
  const { environment, health } = useActiveServer();
  const { meter } = usePlan(environment?.environmentId ?? null);
  return health.state !== "connected" || Boolean(meter?.window);
}

/**
 * Sidebar footer (desktop/tablet), mockup `.account`: one row (simplify-v04 change 4, T3's
 * sidebar footer): the host, its plan meter once one is reported, the health dot only while
 * something is wrong, and a Settings gear. Opens the account sheet as a popover above it. Phones
 * show the sheet from the home bar instead. The theme lives in that sheet and in Settings.
 */
export function AccountFooterRow() {
  const { environment, health } = useActiveServer();
  const planLine = usePlanLineShown();
  const [open, setOpen] = useState(false);
  return (
    // The footer's border is enough when this is its only row.
    <div className="mt-1.5 flex min-w-0 items-center gap-1 border-t border-border-soft pt-2.5 ps-1 first:mt-0 first:border-t-0 first:pt-0" data-testid="account-row">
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
      <Popover onOpenChange={setOpen} open={open}>
        <PopoverTrigger
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[10px] px-1.5 py-1 text-start outline-none hover:bg-row-hover focus-visible:bg-row-hover"
          data-testid="account-button"
        >
          <HostAvatar dot="problems" size="row" />
          <span className="min-w-0 flex-1">
            <b className="block truncate text-[13px] font-medium text-strong" title={environment?.label}>
              {environment ? shortHostLabel(environment.label) : "Not connected"}
            </b>
            {planLine ? (
              <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
                <PlanLine />
              </span>
            ) : null}
          </span>
          <span className="sr-only" data-state={health.state} data-testid="connection-status">
            {health.label}
          </span>
        </PopoverTrigger>
        <PopoverPopup align="start" data-testid="account-popover" side="top" sideOffset={8} width="md">
          <AccountPanel className="min-w-0" onNavigate={() => setOpen(false)} showRecent />
        </PopoverPopup>
      </Popover>
      )}
      <Link
        aria-label="Settings"
        className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        data-testid="account-settings-gear"
        title="Settings"
        to="/settings"
      >
        <Settings2Icon className="size-3.5" />
      </Link>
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
