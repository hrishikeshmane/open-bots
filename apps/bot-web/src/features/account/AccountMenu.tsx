/**
 * The account rows (shell design §6), written once and drawn on two surfaces: the menu above your
 * face in the sidebar, and the phone's account sheet (AccountSheet.tsx). The menu opens with a head:
 * your face, the name you gave in Settings and "OpenBots on {computer}" (you are the person, the
 * computer is the subtitle; the sheet has its own head). Then, top to bottom
 *   Usage · {n}% used ›     the plan meter (t3-adapter `t3.usage.planAtom`): the plan, the share
 *                           used, when it resets, then Manage usage (Settings › Usage)
 *   Finish setting up       only while something keeps Bots from running, or Check permissions
 *                           while a safety check warns
 *   (other features' rows)  the sidebar's `account` slot: Hidden Bots, once there are some
 *   Pair a phone            the pairing QR and code in a dialog right here (PairPhoneDialog.tsx),
 *                           renewed a minute before it runs out; not for a phone's own token
 *   Help ›                  Keyboard shortcuts (?), About OpenBots (its version)
 *   Settings ⌘,
 *   ─────
 *   Disconnect this browser drops this server from the browser (the server list's Forget)
 * The menu nests Usage and Help; the sheet has no submenus, so Usage shows its figure in the row
 * and Help is About alone (a phone has no keys to list). Appearance is Settings' and the palette's;
 * the connection's health is the face's dot. The menu is bot-ui's (T3's), which grows from its
 * trigger, on the popover surface with no glass.
 */
import { USAGE_NOT_REPORTED } from "@open-bots/bot-kit/readiness";
import { safetyCheckNeedingLook } from "@open-bots/bot-kit/readiness";
import { MenuItem, MenuPopup, MenuSeparator, MenuShortcut, MenuSub, MenuSubPopup, MenuSubTrigger } from "@open-bots/bot-ui/components/menu";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, CircleHelpIcon, ClipboardCheckIcon, GaugeIcon, InfoIcon, KeyboardIcon, PowerIcon, SettingsIcon, SmartphoneIcon } from "lucide-react";
import { createContext, use, useState, type ReactNode } from "react";

import type { SidebarSection } from "../../app/registry/types";
import { formatChord } from "../../app/shell/shortcuts";
import { APP_NAME, APP_VERSION } from "../../app/version";
import { useIsPhoneCredential } from "../../connection/control";
import { ownerDisplayName, useOwnerName } from "../../lib/owner";
import { shortHostLabel, useActiveServer } from "../connection/health";
import { useReadiness } from "../onboarding/useReadiness";
import { shortcutSheet } from "../roster/ui";
import { formatPercent, formatReset } from "./format";
import { PairPhoneDialog } from "./PairPhoneDialog";
import { HostAvatar } from "./parts";
import { usePlan } from "./usePlan";

/** A row in the account menu: 36px on the row radius, 14px on one line, a 16px muted icon. */
export const ACCOUNT_ITEM =
  "min-h-9 gap-2.5 rounded-row px-2.5 text-14 text-foreground sm:min-h-9 sm:text-14 data-highlighted:bg-row-hover data-popup-open:bg-row-hover [&>svg]:size-4 sm:[&>svg]:size-4";
/**
 * The menu surface (shell design §1): the popover tone, its radius and shadow (the shadow carries
 * the hairline), no glass and no border of its own. `!`: bot-ui's popup sets glass, a border, a
 * radius and a shadow its merge can't tell are the same properties as these tokens.
 */
const ACCOUNT_SURFACE = "rounded-popover! border-0! bg-popover! shadow-popover! inset-ring-0! backdrop-filter-none!";
/** A row in the phone's sheet: the menu's row at a thumb's size (44px, 15px, a 16px muted icon). */
const SHEET_ITEM =
  "flex min-h-11 w-full min-w-0 items-center gap-3 rounded-row px-3 py-1.5 text-start text-15 text-foreground outline-none active:bg-row-hover focus-visible:bg-row-hover [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground";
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
        {props.trailing ? <span className={cn(TRAILING, "text-13")}>{props.trailing}</span> : null}
        {props.shortcut ? <MenuShortcut className="tracking-normal">{formatChord(props.shortcut)}</MenuShortcut> : null}
      </MenuItem>
    );
  }
  const content = (
    <>
      {props.icon}
      <span className="min-w-0 flex-1">
        {/* A label wraps rather than cut at a larger text size (type-scale); its detail stays one line. */}
        <span className="block">{props.title}</span>
        {props.detail ? <span className="block truncate text-13 text-muted-foreground">{props.detail}</span> : null}
      </span>
      {props.trailing ? <span className={cn(TRAILING, "text-14")}>{props.trailing}</span> : null}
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
  return use(AccountSurface) === "menu" ? <MenuSeparator className="mx-2.5 my-1.5 bg-border-soft" /> : <div aria-hidden className="mx-3 my-1.5 h-px bg-border-soft" />;
}

/** The rows, in order, on whichever surface they are drawn. */
function AccountRows(props: {
  readonly environmentId: EnvironmentId | null;
  readonly sections: ReadonlyArray<SidebarSection>;
  readonly onForget: () => void;
  readonly onPairPhone: () => void;
}) {
  const phoneCredential = useIsPhoneCredential();
  return (
    <>
      <UsageItem environmentId={props.environmentId} />
      <ReadinessItem />
      {props.sections.map((section) => (
        <section.component key={section.id} />
      ))}
      {phoneCredential ? null : <AccountItem icon={<SmartphoneIcon />} onSelect={props.onPairPhone} testId="account-pair-phone" title="Pair a phone" />}
      <HelpItem />
      <AccountItem icon={<SettingsIcon />} shortcut="mod+," testId="account-settings" title="Settings" to="/settings" />
      {props.environmentId === null ? null : (
        <>
          <AccountSeparator />
          <AccountItem icon={<PowerIcon />} onSelect={props.onForget} testId="account-forget" title="Disconnect this browser" />
        </>
      )}
    </>
  );
}

/**
 * The menu's head: your face, the name you gave in Settings, and "OpenBots on {computer}" under it,
 * each one line with the whole text in its title (§8a). Not a row: arrows skip it.
 */
function AccountHead() {
  const { environment } = useActiveServer();
  const owner = useOwnerName();
  const name = environment ? ownerDisplayName(owner.name, environment.label) : "Not connected";
  const subtitle = environment ? `${APP_NAME} on ${shortHostLabel(environment.label)}` : "Connect this browser to a server";
  return (
    <>
      <div className="flex min-w-0 items-center gap-2.5 px-2.5 pt-2 pb-1.5" role="presentation">
        <HostAvatar className="size-8! border-0! bg-pill! text-12! font-semibold! text-strong!" dot="problems" size="row" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-14 leading-5 font-medium text-strong" dir="auto" title={name}>
            {name}
          </p>
          <p className="truncate text-12.5 leading-4.5 text-muted-foreground" dir="auto" title={subtitle}>
            {subtitle}
          </p>
        </div>
      </div>
      <MenuSeparator className="mx-2.5 my-1.5 bg-border-soft" />
    </>
  );
}

export function AccountMenuPopup(props: {
  readonly environmentId: EnvironmentId | null;
  readonly side: "top" | "right";
  readonly sections: ReadonlyArray<SidebarSection>;
  readonly onForget: () => void;
}) {
  // Lives beside the popup, not in it: the menu closes as the dialog opens.
  const [pairing, setPairing] = useState(false);
  return (
    <>
      <MenuPopup align={props.side === "top" ? "start" : "end"} className={cn("w-[16.25rem]", ACCOUNT_SURFACE)} data-testid="account-popover" side={props.side} sideOffset={8}>
        <AccountSurface value="menu">
          <AccountHead />
          <AccountRows environmentId={props.environmentId} onForget={props.onForget} onPairPhone={() => setPairing(true)} sections={props.sections} />
        </AccountSurface>
      </MenuPopup>
      <PairPhoneDialog onOpenChange={setPairing} open={pairing} />
    </>
  );
}

/**
 * The same rows for the phone's account sheet; a tap on one closes the sheet (`onNavigate`). Pair
 * a phone also calls `onPairPhone`, and the sheet opens the dialog once it has closed.
 */
export function AccountSheetRows(props: {
  readonly environmentId: EnvironmentId | null;
  readonly sections: ReadonlyArray<SidebarSection>;
  readonly onForget: () => void;
  readonly onNavigate: () => void;
  readonly onPairPhone: () => void;
}) {
  return (
    <AccountSurface value="sheet">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-0.5" data-testid="account-sheet-rows" onClick={props.onNavigate}>
        <AccountRows environmentId={props.environmentId} onForget={props.onForget} onPairPhone={props.onPairPhone} sections={props.sections} />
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
        {used ? <span className={cn(TRAILING, "text-13")}>{used}</span> : null}
      </MenuSubTrigger>
      <MenuSubPopup className={cn("w-64", ACCOUNT_SURFACE)}>
        <div className="grid gap-0.5 px-2.5 py-2" data-testid="account-usage-detail">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-14 font-medium text-strong">{meter?.account.plan ?? "Usage"}</span>
            {used ? <span className="shrink-0 text-13 text-muted-foreground tabular-nums">{used}</span> : null}
          </div>
          <span className={cn("text-13 text-muted-foreground", !window && "text-pretty")}>{line}</span>
        </div>
        <MenuSeparator className="mx-2.5 my-1.5 bg-border-soft" />
        <MenuItem className={ACCOUNT_ITEM} data-testid="account-manage-usage" render={<Link hash="usage" to="/settings" />}>
          Manage usage
        </MenuItem>
      </MenuSubPopup>
    </MenuSub>
  );
}

/** Help: the keys and the version in the menu; the version alone in the sheet. */
function HelpItem() {
  const about = <AccountItem hash="about" icon={<InfoIcon />} testId="account-version" title={`About ${APP_NAME}`} to="/settings" trailing={APP_VERSION} />;
  if (use(AccountSurface) === "sheet") return about;
  return (
    <MenuSub>
      {/* `account-support`: the trigger's id from before it was called Help (QA reads it). */}
      <MenuSubTrigger className={ACCOUNT_ITEM} data-testid="account-support">
        <CircleHelpIcon />
        <span className="min-w-0 flex-1 truncate">Help</span>
      </MenuSubTrigger>
      <MenuSubPopup className={cn("w-60", ACCOUNT_SURFACE)}>
        <MenuItem className={ACCOUNT_ITEM} data-testid="help-shortcuts" onClick={() => shortcutSheet.set(true)}>
          <KeyboardIcon />
          <span className="min-w-0 flex-1 truncate">Keyboard shortcuts</span>
          <MenuShortcut className="tracking-normal">?</MenuShortcut>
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
