/**
 * The account menu above the sidebar's owner row (Grok's, grok-visual-gap §1.5): one-line rows with
 * a 16px icon each, top to bottom
 *   Usage · {n}% used ›     the plan meter (t3-adapter `t3.usage.planAtom`): the plan, the share
 *                           used, when it resets, then Manage usage (Settings › Usage & providers)
 *   Finish setting up       only while something keeps Bots from running, or a safety check warns
 *   (other features' rows)  the sidebar's `account` slot: Hidden Bots
 *   Get OpenBots for mobile   Settings › Computer (pair a phone)
 *   Support ›               Keyboard shortcuts, About OpenBots (its version)
 *   Settings ⌘,
 *   Forget this browser     drops this server from the browser (the server list's Forget)
 * Appearance is Settings' and the palette's; the connection's health is the avatar's dot. The
 * popup is bot-ui's menu (T3's), which grows from its trigger.
 */
import { USAGE_NOT_REPORTED } from "@open-bots/bot-kit/readiness";
import { safetyCheckNeedingLook } from "@open-bots/bot-kit/readiness";
import { MenuItem, MenuPopup, MenuSeparator, MenuShortcut, MenuSub, MenuSubPopup, MenuSubTrigger } from "@open-bots/bot-ui/components/menu";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { Link } from "@tanstack/react-router";
import { ClipboardCheckIcon, GaugeIcon, InfoIcon, KeyboardIcon, LifeBuoyIcon, LogOutIcon, Settings2Icon, SmartphoneIcon } from "lucide-react";
import { createContext, type ReactNode } from "react";

import type { SidebarSection } from "../../app/registry/types";
import { formatChord } from "../../app/shell/shortcuts";
import { APP_NAME, APP_VERSION } from "../../app/version";
import { useIsPhoneCredential } from "../../connection/control";
import { useReadiness } from "../onboarding/useReadiness";
import { shortcutSheet } from "../roster/ui";
import { formatPercent, formatReset } from "./format";
import { usePlan } from "./usePlan";

/** A row's type in the account menu: 15px on one line (Grok). */
export const ACCOUNT_ITEM = "min-h-9 gap-2.5 rounded-[10px] px-2.5 text-[15px] sm:min-h-9 sm:text-[15px] [&>svg]:size-4 sm:[&>svg]:size-4";

/** True inside the account menu: other features' rows (AccountMenuLink) draw as menu items there. */
export const AccountMenuContext = createContext(false);

export function AccountMenuPopup(props: {
  readonly environmentId: EnvironmentId | null;
  readonly side: "top" | "right";
  readonly sections: ReadonlyArray<SidebarSection>;
  readonly onForget: () => void;
}) {
  const phoneCredential = useIsPhoneCredential();
  return (
    <MenuPopup align={props.side === "top" ? "start" : "end"} className="w-[17rem] rounded-[16px] bg-surface p-0.5" data-testid="account-popover" side={props.side} sideOffset={8}>
      <UsageItem environmentId={props.environmentId} />
      <ReadinessItem />
      <AccountMenuContext value={true}>
        {props.sections.map((section) => (
          <section.component key={section.id} />
        ))}
      </AccountMenuContext>
      {phoneCredential ? null : (
        <MenuItem className={ACCOUNT_ITEM} data-testid="account-phone" render={<Link hash="phone" to="/settings" />}>
          <SmartphoneIcon />
          Get {APP_NAME} for mobile
        </MenuItem>
      )}
      <MenuSub>
        <MenuSubTrigger className={ACCOUNT_ITEM} data-testid="account-support">
          <LifeBuoyIcon />
          Support
        </MenuSubTrigger>
        <MenuSubPopup className="w-60 rounded-[16px] bg-surface p-0.5">
          <MenuItem className={ACCOUNT_ITEM} onClick={() => shortcutSheet.set(true)}>
            <KeyboardIcon />
            Keyboard shortcuts
            <MenuShortcut>?</MenuShortcut>
          </MenuItem>
          <MenuItem className={ACCOUNT_ITEM} data-testid="account-version" render={<Link hash="about" to="/settings" />}>
            <InfoIcon />
            About {APP_NAME}
            <MenuShortcut className="tracking-normal tabular-nums">{APP_VERSION}</MenuShortcut>
          </MenuItem>
        </MenuSubPopup>
      </MenuSub>
      <MenuItem className={ACCOUNT_ITEM} data-testid="account-settings" render={<Link to="/settings" />}>
        <Settings2Icon />
        Settings
        <MenuShortcut className="tracking-normal">{formatChord("mod+,")}</MenuShortcut>
      </MenuItem>
      {props.environmentId === null ? null : (
        <>
          <MenuSeparator />
          <MenuItem className={ACCOUNT_ITEM} data-testid="account-forget" onClick={props.onForget}>
            <LogOutIcon />
            Forget this browser
          </MenuItem>
        </>
      )}
    </MenuPopup>
  );
}

/** "Usage · 38% used ›": the plan's share used and when it resets, then Manage usage. */
function UsageItem(props: { readonly environmentId: EnvironmentId | null }) {
  const { meter } = usePlan(props.environmentId);
  const window = meter?.window ?? null;
  const reset = window?.resetsAt ? formatReset(window.resetsAt, Date.now(), { relative: true }) : null;
  return (
    <MenuSub>
      <MenuSubTrigger className={ACCOUNT_ITEM} data-testid="account-usage">
        <GaugeIcon />
        <span className="min-w-0 flex-1 truncate">Usage</span>
        {window ? <span className="shrink-0 text-[13.5px] text-muted-foreground tabular-nums">{formatPercent(window.usedPercent)} used</span> : null}
      </MenuSubTrigger>
      <MenuSubPopup className="w-64 rounded-[16px] bg-surface p-0.5">
        <div className="grid gap-0.5 px-2.5 py-2" data-testid="account-usage-detail">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-[15px] text-foreground">{meter?.account.plan ?? "Usage"}</span>
            {window ? <span className="shrink-0 text-[14px] text-muted-foreground tabular-nums">{formatPercent(window.usedPercent)} used</span> : null}
          </div>
          <span className={cn("text-[13px] text-muted-foreground", !window && "text-pretty")}>
            {window ? (reset ?? "No reset time reported") : props.environmentId === null ? "Connect a server to see plan usage." : (meter?.note ?? `${USAGE_NOT_REPORTED}.`)}
          </span>
        </div>
        <MenuSeparator />
        <MenuItem className={ACCOUNT_ITEM} data-testid="account-manage-usage" render={<Link hash="providers" to="/settings" />}>
          Manage usage
        </MenuItem>
      </MenuSubPopup>
    </MenuSub>
  );
}

/**
 * Readiness, only while it has something to say: something keeps Bots from running (the setup
 * wizard), or a safety check warns although they can (Settings › Permissions). Set up is the
 * computer's: a phone's token never sees it.
 */
function ReadinessItem() {
  const { report } = useReadiness();
  const safety = safetyCheckNeedingLook(report);
  if (useIsPhoneCredential() || (report.ready && safety === null)) return null;
  const title = report.ready ? `${safety!.title}: ${safety!.summary}` : `${report.attention} need${report.attention === 1 ? "s" : ""} you`;
  return (
    <MenuItem className={ACCOUNT_ITEM} data-testid="account-readiness" render={report.ready ? <Link hash="safety" to="/settings" /> : <Link to="/welcome" />} title={title}>
      <ClipboardCheckIcon className="text-warning" />
      <span className="min-w-0 truncate">{report.ready ? "Check permissions" : "Finish setting up"}</span>
    </MenuItem>
  );
}

/** A row another feature adds to the account menu, drawn as a menu item (AccountMenuLink's menu form). */
export function AccountMenuItemLink(props: { readonly icon: ReactNode; readonly title: ReactNode; readonly to: string; readonly testId?: string | undefined; readonly trailing?: ReactNode }) {
  return (
    <MenuItem className={ACCOUNT_ITEM} data-testid={props.testId} render={<Link to={props.to} />}>
      {props.icon}
      <span className="min-w-0 flex-1 truncate">{props.title}</span>
      {props.trailing ? <span className="shrink-0 text-[13.5px] text-muted-foreground tabular-nums">{props.trailing}</span> : null}
    </MenuItem>
  );
}
