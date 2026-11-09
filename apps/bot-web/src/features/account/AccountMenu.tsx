/**
 * The account rows (Grok's account menu, grok-visual-gap §1.5), written once and drawn on two
 * surfaces: the menu above the sidebar's owner row, and the phone's account sheet (AccountSheet.tsx).
 * Top to bottom
 *   Usage · {n}% used ›     the plan meter (t3-adapter `t3.usage.planAtom`): the plan, the share
 *                           used, when it resets, then Manage usage (Settings › Usage & providers)
 *   Finish setting up       only while something keeps Bots from running, or a safety check warns
 *   (other features' rows)  the sidebar's `account` slot: Hidden Bots
 *   Get OpenBots for mobile   Settings › Computer (pair a phone)
 *   Support ›               Keyboard shortcuts, About OpenBots (its version)
 *   Settings ⌘,
 *   Disconnect this browser drops this server from the browser (the server list's Forget)
 * The menu nests Usage and Support; the sheet has no submenus, so Usage shows its figure in the
 * row and Support is About alone (a phone has no keys to list). Appearance is Settings' and the
 * palette's; the connection's health is the avatar's dot. The menu is bot-ui's (T3's), which grows
 * from its trigger.
 */
import { USAGE_NOT_REPORTED } from "@open-bots/bot-kit/readiness";
import { safetyCheckNeedingLook } from "@open-bots/bot-kit/readiness";
import { MenuItem, MenuPopup, MenuSeparator, MenuShortcut, MenuSub, MenuSubPopup, MenuSubTrigger } from "@open-bots/bot-ui/components/menu";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, ClipboardCheckIcon, GaugeIcon, InfoIcon, KeyboardIcon, LifeBuoyIcon, LogOutIcon, Settings2Icon, SmartphoneIcon } from "lucide-react";
import { createContext, use, type ReactNode } from "react";

import type { SidebarSection } from "../../app/registry/types";
import { formatChord } from "../../app/shell/shortcuts";
import { APP_NAME, APP_VERSION } from "../../app/version";
import { useIsPhoneCredential } from "../../connection/control";
import { useReadiness } from "../onboarding/useReadiness";
import { shortcutSheet } from "../roster/ui";
import { formatPercent, formatReset } from "./format";
import { usePlan } from "./usePlan";

/** A row in the account menu, Grok's: 32px tall on a 34px pitch, 14px on one line, a 16px icon. */
export const ACCOUNT_ITEM = "min-h-8 gap-2.5 rounded-[10px] px-2.5 text-[14px] not-first:mt-0.5 sm:min-h-8 sm:text-[14px] [&>svg]:size-4 sm:[&>svg]:size-4";
/** Grok's menu surface: solid, no glass and, in dark, no edge. */
const ACCOUNT_SURFACE = "rounded-[16px] bg-surface! p-0.5 backdrop-filter-none! dark:border-transparent!";
/** A row in the phone's sheet: the menu's row at a thumb's size (48px, 16px, a 20px icon). */
const SHEET_ITEM =
  "flex min-h-12 w-full min-w-0 items-center gap-3 rounded-xl px-3 py-2 text-start text-[16px] text-foreground outline-none active:bg-row-hover focus-visible:bg-row-hover [&>svg]:size-5 [&>svg]:shrink-0 [&>svg]:text-muted-foreground";
const TRAILING = "shrink-0 text-muted-foreground tabular-nums";

/** Where the rows are drawn: the desktop menu or the phone sheet. Other features' rows read it (AccountMenuLink). */
const AccountSurface = createContext<"menu" | "sheet">("sheet");

/**
 * One account row: a link (`to`, `hash`) or an action (`onSelect`), its icon and title, what sits
 * at its end (`trailing`; `shortcut` in the menu), and a second line in the sheet (`detail`).
 */
function AccountItem(props: {
  readonly icon: ReactNode;
  readonly title: ReactNode;
  readonly trailing?: ReactNode;
  readonly shortcut?: string;
  readonly detail?: ReactNode;
  readonly to?: string;
  readonly hash?: string;
  readonly onSelect?: () => void;
  readonly hint?: string;
  readonly testId?: string | undefined;
}) {
  const link = props.to === undefined ? undefined : <Link {...(props.hash === undefined ? {} : { hash: props.hash })} to={props.to} />;
  if (use(AccountSurface) === "menu") {
    return (
      <MenuItem className={ACCOUNT_ITEM} data-testid={props.testId} onClick={props.onSelect} render={link} title={props.hint}>
        {props.icon}
        <span className="min-w-0 flex-1 truncate">{props.title}</span>
        {props.trailing ? <span className={cn(TRAILING, "text-[13.5px]")}>{props.trailing}</span> : null}
        {props.shortcut ? <MenuShortcut className="tracking-normal">{formatChord(props.shortcut)}</MenuShortcut> : null}
      </MenuItem>
    );
  }
  const content = (
    <>
      {props.icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{props.title}</span>
        {props.detail ? <span className="block truncate text-[13.5px] text-muted-foreground">{props.detail}</span> : null}
      </span>
      {props.trailing ? <span className={cn(TRAILING, "text-[15px]")}>{props.trailing}</span> : null}
      {link ? <ChevronRightIcon aria-hidden className="size-4! text-faint!" /> : null}
    </>
  );
  return props.to === undefined ? (
    <button className={SHEET_ITEM} data-testid={props.testId} onClick={props.onSelect} type="button">
      {content}
    </button>
  ) : (
    <Link className={SHEET_ITEM} data-testid={props.testId} {...(props.hash === undefined ? {} : { hash: props.hash })} to={props.to}>
      {content}
    </Link>
  );
}

function AccountSeparator() {
  return use(AccountSurface) === "menu" ? <MenuSeparator /> : <div aria-hidden className="mx-3 my-1.5 h-px bg-border-soft" />;
}

/** The rows, in order, on whichever surface they are drawn. */
function AccountRows(props: { readonly environmentId: EnvironmentId | null; readonly sections: ReadonlyArray<SidebarSection>; readonly onForget: () => void }) {
  const phoneCredential = useIsPhoneCredential();
  return (
    <>
      <UsageItem environmentId={props.environmentId} />
      <ReadinessItem />
      {props.sections.map((section) => (
        <section.component key={section.id} />
      ))}
      {phoneCredential ? null : <AccountItem hash="phone" icon={<SmartphoneIcon />} testId="account-phone" title={`Get ${APP_NAME} for mobile`} to="/settings" />}
      <SupportItem />
      <AccountItem icon={<Settings2Icon />} shortcut="mod+," testId="account-settings" title="Settings" to="/settings" />
      {props.environmentId === null ? null : (
        <>
          <AccountSeparator />
          <AccountItem icon={<LogOutIcon />} onSelect={props.onForget} testId="account-forget" title="Disconnect this browser" />
        </>
      )}
    </>
  );
}

export function AccountMenuPopup(props: {
  readonly environmentId: EnvironmentId | null;
  readonly side: "top" | "right";
  readonly sections: ReadonlyArray<SidebarSection>;
  readonly onForget: () => void;
}) {
  return (
    <MenuPopup align={props.side === "top" ? "start" : "end"} className={cn("w-[15.25rem]", ACCOUNT_SURFACE)} data-testid="account-popover" side={props.side} sideOffset={8}>
      <AccountSurface value="menu">
        <AccountRows environmentId={props.environmentId} onForget={props.onForget} sections={props.sections} />
      </AccountSurface>
    </MenuPopup>
  );
}

/** The same rows for the phone's account sheet; a tap on one closes the sheet (`onNavigate`). */
export function AccountSheetRows(props: { readonly environmentId: EnvironmentId | null; readonly sections: ReadonlyArray<SidebarSection>; readonly onForget: () => void; readonly onNavigate: () => void }) {
  return (
    <AccountSurface value="sheet">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-0.5" data-testid="account-sheet-rows" onClick={props.onNavigate}>
        <AccountRows environmentId={props.environmentId} onForget={props.onForget} sections={props.sections} />
      </div>
    </AccountSurface>
  );
}

/** "Usage · 38% used ›": the plan's share used and when it resets, then Manage usage. */
function UsageItem(props: { readonly environmentId: EnvironmentId | null }) {
  const { meter } = usePlan(props.environmentId);
  const surface = use(AccountSurface);
  const window = meter?.window ?? null;
  const used = window ? `${formatPercent(window.usedPercent)} used` : null;
  const reset = window?.resetsAt ? formatReset(window.resetsAt, Date.now(), { relative: true }) : null;
  const line = window ? (reset ?? "No reset time reported") : props.environmentId === null ? "Connect a server to see plan usage." : (meter?.note ?? `${USAGE_NOT_REPORTED}.`);
  if (surface === "sheet") {
    return <AccountItem detail={line} hash="usage" icon={<GaugeIcon />} testId="account-usage" title={meter?.account.plan ?? "Usage"} to="/settings" trailing={used} />;
  }
  return (
    <MenuSub>
      <MenuSubTrigger className={ACCOUNT_ITEM} data-testid="account-usage">
        <GaugeIcon />
        <span className="min-w-0 flex-1 truncate">Usage</span>
        {used ? <span className={cn(TRAILING, "text-[13.5px]")}>{used}</span> : null}
      </MenuSubTrigger>
      <MenuSubPopup className={cn("w-64", ACCOUNT_SURFACE)}>
        <div className="grid gap-0.5 px-2.5 py-2" data-testid="account-usage-detail">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-[15px] text-foreground">{meter?.account.plan ?? "Usage"}</span>
            {used ? <span className="shrink-0 text-[14px] text-muted-foreground tabular-nums">{used}</span> : null}
          </div>
          <span className={cn("text-[13px] text-muted-foreground", !window && "text-pretty")}>{line}</span>
        </div>
        <MenuSeparator />
        <MenuItem className={ACCOUNT_ITEM} data-testid="account-manage-usage" render={<Link hash="usage" to="/settings" />}>
          Manage usage
        </MenuItem>
      </MenuSubPopup>
    </MenuSub>
  );
}

/** Support: the keys and the version in the menu; the version alone in the sheet. */
function SupportItem() {
  const about = <AccountItem hash="about" icon={<InfoIcon />} testId="account-version" title={`About ${APP_NAME}`} to="/settings" trailing={APP_VERSION} />;
  if (use(AccountSurface) === "sheet") return about;
  return (
    <MenuSub>
      <MenuSubTrigger className={ACCOUNT_ITEM} data-testid="account-support">
        <LifeBuoyIcon />
        Support
      </MenuSubTrigger>
      <MenuSubPopup className={cn("w-60", ACCOUNT_SURFACE)}>
        <MenuItem className={ACCOUNT_ITEM} onClick={() => shortcutSheet.set(true)}>
          <KeyboardIcon />
          Keyboard shortcuts
          <MenuShortcut>?</MenuShortcut>
        </MenuItem>
        {about}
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
  const hint = report.ready ? `${safety!.title}: ${safety!.summary}` : `${report.attention} need${report.attention === 1 ? "s" : ""} you`;
  return (
    <AccountItem
      detail={hint}
      hint={hint}
      icon={<ClipboardCheckIcon className="text-warning!" />}
      testId="account-readiness"
      title={report.ready ? "Check permissions" : "Finish setting up"}
      {...(report.ready ? { to: "/settings", hash: "safety" } : { to: "/welcome" })}
    />
  );
}

/** A row another feature adds to the account rows (Hidden Bots): its icon, title and what it counts. */
export function AccountMenuLink(props: { readonly icon: ReactNode; readonly title: ReactNode; readonly detail: ReactNode; readonly to: string; readonly testId?: string }) {
  return <AccountItem icon={props.icon} testId={props.testId} title={props.title} to={props.to} trailing={props.detail} />;
}
