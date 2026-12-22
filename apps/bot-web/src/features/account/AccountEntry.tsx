import { recommendedCards } from "@open-bots/bot-kit/connectors";
import { Menu, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { useShell } from "../../app/shell/ShellContext";
import { useIsPhoneCredential } from "../../connection/control";
import { ownerDisplayName, useOwnerName } from "../../lib/owner";
import { useTroubleWords } from "../../lib/reach";
import { useActiveServer } from "../connection/health";
import { useRegistry } from "../settings/useRegistry";
import { toast } from "~/lib/toast";
import { useExecutor } from "../../lib/connectors";
import { ForgetServerDialog } from "../connection/ServerList";
import { useAppCards } from "../connectors/appsModel";
import { AppMark } from "../connectors/parts";
import { AccountMenuPopup } from "./AccountMenu";
import { HostAvatar, openConnectAppsFor, useConnectApps } from "./parts";


/**
 * The sidebar's owner row (desktop/tablet; shell design §2): your 36px face opening the account
 * menu above it (AccountMenu.tsx), then one "Connect apps" pill that fills the row, with the first
 * three featured apps not yet connected, opening Connect apps. Only while an app a Bot uses needs
 * you, one quiet amber line sits above it ("Gmail is signed out"), opening the dialog on that app.
 * The face's dot shows only while the connection isn't healthy. Phones show the sheet from the home bar instead.
 */
export function AccountFooterRow() {
  const { environment, health } = useActiveServer();
  // The face's dot, in words: what the notice says.
  const trouble = useTroubleWords(health);
  const owner = useOwnerName();
  const [open, setOpen] = useState(false);
  const [forget, setForget] = useState(false);
  const registry = useRegistry();
  const apps = useConnectApps();
  const phoneCredential = useIsPhoneCredential();
  const shell = useShell();
  const rail = shell.sidebarForm === "rail";
  // Setup's one screen (Connect Claude, or the one other thing that blocks) on screen: nothing can run yet, so no Connect apps pill beside it (D142.4).
  const onSetup = shell.pathname === "/welcome";
  if (environment === null && rail) {
    return (
      <Link aria-label="Not connected: connect this browser" className="grid size-12 place-items-center rounded-xl outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring" data-testid="account-connect" title="Not connected" to="/connect">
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
            <b className="block truncate text-13 font-medium text-strong">Not connected</b>
            <span className="block truncate text-12 text-strong underline decoration-border underline-offset-2">Connect this browser</span>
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
      onError={(error) => toast({ type: "error", title: `Couldn't disconnect: ${error}` })}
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
            aria-label={[`Account: ${name}`, trouble, appsLine].filter((part) => part !== null).join(", ")}
            className="press relative grid size-12 place-items-center rounded-xl outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-row-hover"
            data-testid="account-button"
            title={trouble ?? appsLine ?? name}
          >
            <HostAvatar className="size-9! text-12.5!" dot="problems" size="row" />
            {appsLine !== null ? <span aria-hidden="true" className="absolute end-1.5 top-1.5 size-2.5 rounded-full bg-warning shadow-[0_0_0_2px_var(--sidebar)]" data-testid="apps-attention-dot" /> : null}
            <span className="sr-only" data-state={health.state} data-testid="connection-status">
              {trouble ?? health.label}
            </span>
          </MenuTrigger>
          {menu}
        </Menu>
        {forgetDialog}
      </>
    );
  }
  return (
    <div className="grid min-w-0 gap-1">
      {appsLine !== null ? (
        // Not an alert (no live region): the announcer speaks for Bots, this waits to be seen.
        <button
          className="press flex min-h-9 min-w-0 items-center gap-2 rounded-row bg-[color-mix(in_srgb,var(--warning)_9%,transparent)] px-2.5 text-start text-12.5 font-medium text-warning-foreground hover:bg-[color-mix(in_srgb,var(--warning)_14%,transparent)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-11"
          data-testid="apps-attention"
          onClick={() => openConnectAppsFor(apps.needsYou)}
          type="button"
        >
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
          <span className="min-w-0 flex-1 truncate">{appsLine}</span>
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
        </button>
      ) : null}
      {/* Your face (the account menu) and one Connect apps pill that fills the row (shell design §2). */}
      <div className="flex min-h-9 min-w-0 items-center gap-2 px-0.5" data-state="connect-apps" data-testid="account-row">
        <Menu onOpenChange={setOpen} open={open}>
          <MenuTrigger
            aria-label={trouble === null ? `Account: ${name}` : `Account: ${name}, ${trouble}`}
            className="press finger-hit relative shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring data-popup-open:ring-2 data-popup-open:ring-border"
            data-testid="account-button"
            title={trouble ?? name}
          >
            <HostAvatar className="size-9! border-0! bg-pill! text-13! font-semibold! text-strong!" dot="problems" size="row" />
            <span className="sr-only" data-state={health.state} data-testid="connection-status">
              {trouble ?? health.label}
            </span>
          </MenuTrigger>
          {menu}
        </Menu>
        {/* A phone's token can't connect apps, and on setup's screen nothing runs yet: the face alone. */}
        {phoneCredential || onSetup ? null : <ConnectAppsPill attention={appsLine} onOpen={() => openConnectAppsFor(apps.needsYou)} />}
      </div>
      {forgetDialog}
    </div>
  );
}

/**
 * "Connect apps" with the first three featured apps not yet connected (bot-kit `recommendedCards`),
 * 16px marks 5px apart; with every featured app connected, the words alone. Always the pill.
 */
function ConnectAppsPill(props: { readonly onOpen: () => void; readonly attention: string | null }) {
  const executor = useExecutor();
  const { cards } = useAppCards("value" in executor ? executor.value : null);
  const shown = recommendedCards(cards ?? [], { limit: 3 });
  return (
    <button
      aria-label={props.attention === null ? "Connect apps" : `Connect apps, ${props.attention}`}
      className="press finger-hit relative flex h-9 min-w-0 flex-1 items-center justify-center gap-2.5 rounded-full bg-pill px-4 text-14 font-medium text-strong outline-none hover:bg-pill-hover focus-visible:ring-2 focus-visible:ring-ring"
      data-attention={props.attention !== null || undefined}
      data-testid="connect-apps"
      onClick={props.onOpen}
      title="Connect apps"
      type="button"
    >
      <span className="min-w-0 truncate">Connect apps</span>
      {shown.length > 0 ? (
        <span aria-hidden="true" className="flex shrink-0 gap-[5px]" data-testid="connect-apps-icons">
          {shown.map((card) => (
            <AppMark className="rounded-[5px]" icons={card.icons} key={card.key} size={16} slug={card.app?.slug ?? card.tile} />
          ))}
        </span>
      ) : null}
    </button>
  );
}
