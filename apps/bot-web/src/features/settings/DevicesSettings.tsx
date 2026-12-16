/**
 * Settings › Computer's "Your computer" and "Manage devices" (docs/hld/phone-loop.md §7.7, §7.8;
 * Grok's Settings › Computer). On the computer: remote access as a switch under "Your computer"
 * that follows the launcher's live state only (bot-kit `remoteSwitch`): what Tailscale still needs
 * first, with its fix; turning it on runs the launcher's own flow (POST /v1/remote/on) with its
 * steps shown; off is a confirm here. Then Pair a
 * phone (a one-time code as a QR code and in letters, 10 minutes) and every device signed in to
 * this server: T3's own access stream (t3-adapter `access`), so a browser paired with a link shows
 * up too, named by its device, with Sign out, and "Sign out others". A browser's sign-in is its own
 * row: T3 names a browser only by its browser and OS, so a name can't tell two computers apart. A
 * phone paired through remote access is one row however many sessions it renewed into, signed out
 * through the launcher (that also stops its pushes). A browser's launcher token (its own, from its
 * pairing link: the launcher's browsers.mjs) is joined to its server session by the pairing's label,
 * so its Sign out ends both, and "Sign out others" ends every other browser's token too. On a
 * phone: this phone, and Sign out this phone.
 */
import { useAtomValue } from "@effect/atom-react";
import { remoteSwitch, type BrowserView, type DeviceCode, type DeviceView, type RemoteSetup, type RemoteStatus } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { AccessClientView, EnvironmentId } from "@open-bots/t3-adapter";
import { QrCode } from "@open-bots/t3-adapter/shared/qrCode";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, MonitorIcon, SmartphoneIcon, TabletIcon } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { launcherControlClient, setLauncherControl, useIsPhoneCredential, useLauncherControl } from "../../connection/control";
import { t3 } from "../../connection/client";
import { applyTopic, useLauncherTopic } from "../../connection/launcherEvents";
import { browsersTopic, devicesTopic, remoteSetupTopic, remoteTopic } from "../../connection/launcherTopics";
import { setActiveEnvironment, useActiveEnvironment } from "../../connection/hooks";
import { runCommand } from "../../lib/commands";
import { forgetDeviceSelf, useDeviceSelf } from "../../lib/devices";
import { CodeText, CommandLine, launcherCli, PHONE_HIT } from "../connection/ui";
import { ConfirmDialog, NEEDS_CONTROLS, NEEDS_UPDATE, Row, SECONDARY, Section } from "./rows";

import { appLocale } from "@open-bots/bot-kit/locale";
import { scrollTravel } from "@open-bots/bot-ui/lib/inputModality";
const ago = (iso: string | null | undefined, now: number): string | null => {
  const at = Date.parse(iso ?? "");
  if (!Number.isFinite(at)) return null;
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  return new Date(at).toLocaleDateString(appLocale(), { month: "short", day: "numeric" });
};

/** A QR code as one SVG path (the server's own encoder, through the adapter). */
export const QrSvg = memo(function QrSvg(props: { readonly value: string; readonly size: number }) {
  const code = QrCode.encodeText(props.value, QrCode.Ecc.MEDIUM);
  const margin = 2;
  const box = code.size + margin * 2;
  const path: Array<string> = [];
  for (let y = 0; y < code.size; y += 1) {
    let start = -1;
    for (let x = 0; x <= code.size; x += 1) {
      const dark = x < code.size && code.getModule(x, y);
      if (dark && start === -1) start = x;
      if (!dark && start !== -1) {
        path.push(`M${start + margin} ${y + margin}h${x - start}v1H${start + margin}z`);
        start = -1;
      }
    }
  }
  return (
    <svg aria-label="QR code to connect a phone" className="rounded-lg" height={props.size} role="img" shapeRendering="crispEdges" viewBox={`0 0 ${box} ${box}`} width={props.size}>
      <rect fill="#fff" height={box} width={box} />
      <path d={path.join("")} fill="#0a0a0a" />
    </svg>
  );
});

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** The open claim code: a QR code of its link, the code itself, and how long it has left. */
export function AddPhonePanel(props: { readonly code: DeviceCode; readonly onDone: () => void }) {
  const now = useNow(1000);
  const left = Math.max(0, Date.parse(props.code.expiresAt) - now);
  const minutes = Math.floor(left / 60_000);
  const seconds = Math.floor((left % 60_000) / 1000);
  const expired = left === 0;
  return (
    <div className="grid justify-items-center gap-3 px-3 py-5 text-center enter-rise sm:px-4" data-testid="add-phone-panel">
      <div className={cn("rounded-xl border border-border-soft bg-white p-2 transition-opacity duration-(--duration-color) ease-(--ease-out)", expired && "opacity-30")}>
        <QrSvg size={176} value={props.code.link} />
      </div>
      <p className="max-w-xs text-sm text-muted-foreground">Scan it with your phone's camera. In the installed app, enter the code instead.</p>
      <p className="font-mono text-2xl font-semibold tracking-[0.12em] text-strong tabular-nums" data-testid="add-phone-code">
        {props.code.code}
      </p>
      <p className={cn("text-xs tabular-nums", expired ? "text-warning-foreground" : "text-faint")} data-testid="add-phone-expires" role="status">
        {expired ? "This code ran out. Make a new one." : `One use · expires in ${minutes}:${String(seconds).padStart(2, "0")}`}
      </p>
      <Button className={SECONDARY} onClick={props.onDone} size="xs" variant="ghost">
        Done
      </Button>
    </div>
  );
}

/**
 * Remote access as Grok's switch, on only while the launcher says on (bot-kit `remoteSwitch`):
 * first what Tailscale still needs, with its fix and Check again; then a switch whose on runs the
 * launcher's own flow (`onOn`; its steps show here) and whose off asks first (`onOff`). A launcher
 * from before keeps the command.
 */
function RemoteRow(props: {
  readonly remote: RemoteStatus | null;
  readonly setup: RemoteSetup | "missing" | null;
  readonly error: string | null;
  readonly busy: boolean;
  readonly onOn: () => void;
  readonly onOff: () => void;
  readonly onRecheck: () => void;
}) {
  const view = remoteSwitch(props.remote, props.setup);
  const description =
    view.kind === "checking" ? (
      (props.error ?? "Checking…")
    ) : view.kind === "on" ? (
      <>
        On for your devices on your tailnet: <span className="tabular-nums" data-testid="remote-address">{view.address}</span>
      </>
    ) : view.kind === "turning-on" ? (
      <span className="inline-flex items-center gap-1.5">
        <Spinner className="size-3.5 shrink-0" /> {view.step}
      </span>
    ) : (
      <CodeText text={view.text} />
    );
  const warning = props.remote?.turnOn?.warning ?? null;
  return (
    <Row
      control={
        <Switch
          aria-label="Remote access"
          checked={view.kind === "on"}
          className={PHONE_HIT}
          data-testid="remote-switch"
          disabled={props.busy || !(view.kind === "on" || view.kind === "off" || view.kind === "failed")}
          onCheckedChange={(next) => (next ? props.onOn() : props.onOff())}
        />
      }
      description={description}
      id="remote-access"
      inline
      testId="remote-status"
      title="Remote access"
    >
      {view.kind === "needs" ? (
        <div className="flex flex-wrap items-center gap-2 enter-fade" data-code={view.code ?? undefined} data-testid="remote-needs">
          {view.fix?.kind === "command" ? <CommandLine className="w-full" command={view.fix.command} /> : null}
          {view.fix?.kind === "link" ? (
            <Button className={SECONDARY} data-testid="remote-fix" render={<a href={view.fix.href} rel="noreferrer" target="_blank" />} size="xs" variant="ghost">
              {view.fix.label}
            </Button>
          ) : null}
          <Button className={SECONDARY} data-testid="remote-recheck" onClick={props.onRecheck} size="xs" variant="ghost">
            Check again
          </Button>
        </div>
      ) : view.kind === "command-only" ? (
        <CommandLine className="enter-fade" command={launcherCli().phoneUrlCommand} />
      ) : view.kind === "on" ? (
        <div className="grid gap-1.5 text-13 text-muted-foreground enter-fade" data-testid="remote-phone-note">
          <p>{`Your phone needs Tailscale too, signed in${view.owner ? ` as ${view.owner}` : " as you"}.`}</p>
          {warning ? (
            <p className="[overflow-wrap:anywhere]" data-testid="remote-warning">
              <CodeText text={warning} />
            </p>
          ) : null}
        </div>
      ) : null}
    </Row>
  );
}

const KIND_ICONS = { desktop: MonitorIcon, mobile: SmartphoneIcon, tablet: TabletIcon, unknown: MonitorIcon } as const;
/** What a person calls each kind: a session from a desktop is a browser there, not the computer. */
const KIND_NAMES = { desktop: "Browser", mobile: "Phone", tablet: "Tablet", unknown: "Browser" } as const;

/** One signed-in device: T3's session, or a paired phone the launcher knows with no live session. */
export interface DeviceItem {
  readonly key: string;
  readonly name: string;
  readonly kind: AccessClientView["kind"];
  readonly current: boolean;
  readonly connected: boolean;
  readonly lastSeenAt: string | null;
  readonly signedInAt: string | null;
  /** Its browser and system ("Chrome on Linux") when the name is something else; null when unknown. */
  readonly described: string | null;
  /** The address it signed in from (T3's), null when unknown. */
  readonly ipAddress: string | null;
  /** Sign out through T3 (a browser: each of its sign-ins) … */
  readonly sessionIds: ReadonlyArray<string>;
  /** … or through the launcher (a phone: its pushes stop too). */
  readonly phone: DeviceView | null;
  /** A browser's own launcher token, ended with its sign-ins. */
  readonly browser: BrowserView | null;
}

const later = (a: string | null, b: string | null): string | null => ((Date.parse(b ?? "") || 0) > (Date.parse(a ?? "") || 0) ? b : a);

/**
 * T3's sessions joined with the launcher's phones and browsers, one row per device this data can
 * tell apart (pure). A phone is its launcher device: one row however many sessions it renewed into,
 * named by the launcher, online when any session is. A browser is its sign-in: T3 knows only its
 * browser and OS, so a name never joins two rows, and each row's Sign out reaches that device
 * alone. A browser's launcher token joins its session by the pairing's label (or, for this
 * browser, by being this browser); a token with no session left is a row of its own.
 */
function deviceItems(clients: ReadonlyArray<AccessClientView>, phones: ReadonlyArray<DeviceView>, browsers: ReadonlyArray<BrowserView>): ReadonlyArray<DeviceItem> {
  const byId = new Map(phones.map((phone) => [phone.id, phone]));
  const tokens = new Map(browsers.map((browser) => [browser.id, browser]));
  const joined = new Set<string>();
  const tokenOf = (client: AccessClientView): BrowserView | null => {
    const token = (client.launcherBrowserId === null ? undefined : tokens.get(client.launcherBrowserId)) ?? (client.current ? browsers.find((browser) => browser.current) : undefined);
    if (token === undefined || joined.has(token.id)) return null;
    joined.add(token.id);
    return token;
  };
  const atDevice = new Map<string, number>();
  const items: Array<DeviceItem> = [];
  for (const client of clients) {
    const deviceId = client.launcherDeviceId;
    const phone = deviceId === null ? null : (byId.get(deviceId) ?? null);
    // A phone the launcher lists signs out there; one it doesn't list yet, session by session.
    const sessionIds = phone === null ? [client.sessionId] : [];
    const at = deviceId === null ? undefined : atDevice.get(deviceId);
    if (at !== undefined) {
      const kept = items[at]!;
      items[at] = {
        ...kept,
        current: kept.current || client.current,
        connected: kept.connected || client.connected,
        lastSeenAt: later(kept.lastSeenAt, client.lastSeenAt),
        ipAddress: kept.ipAddress ?? client.ipAddress,
        sessionIds: [...kept.sessionIds, ...sessionIds],
      };
      continue;
    }
    const browser = phone === null ? tokenOf(client) : null;
    if (deviceId !== null) atDevice.set(deviceId, items.length);
    items.push({
      key: deviceId ?? client.sessionId,
      name: phone?.label ?? client.name,
      kind: client.kind,
      current: client.current,
      connected: client.connected,
      lastSeenAt: client.lastSeenAt,
      signedInAt: phone?.createdAt ?? client.signedInAt,
      described: client.described,
      ipAddress: client.ipAddress,
      sessionIds,
      phone,
      browser,
    });
  }
  for (const phone of phones) {
    if (atDevice.has(phone.id)) continue;
    items.push({ key: phone.id, name: phone.label, kind: "mobile", current: false, connected: false, lastSeenAt: phone.lastSeenAt ?? null, signedInAt: phone.createdAt, described: null, ipAddress: null, sessionIds: [], phone, browser: null });
  }
  for (const browser of browsers) {
    if (joined.has(browser.id)) continue;
    items.push({ key: browser.id, name: browser.label, kind: "desktop", current: browser.current, connected: false, lastSeenAt: browser.lastSeenAt, signedInAt: browser.createdAt, described: browser.label, ipAddress: null, sessionIds: [], phone: null, browser });
  }
  return items;
}

/** How many devices the list shows before "Show all": the ones you'd look for (Grok lists a few). */
export const DEVICES_SHOWN = 5;

const seenAt = (item: DeviceItem): number => Date.parse(item.lastSeenAt ?? item.signedInAt ?? "") || 0;

/**
 * The list's order (pure): this device, then the online ones, then the most recently seen. Only the
 * first DEVICES_SHOWN render until "Show all": a server that paired many browsers (every QA run,
 * every old link) listed them all at once, a 150-row render on each open and on every push.
 */
function orderedDevices(items: ReadonlyArray<DeviceItem>): ReadonlyArray<DeviceItem> {
  const rank = (item: DeviceItem) => (item.current ? 0 : item.connected ? 1 : 2);
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank(a.item) - rank(b.item) || seenAt(b.item) - seenAt(a.item) || a.index - b.index)
    .map(({ item }) => item);
}

/** The rows Manage devices lists, in its order (pure). */
export function deviceRows(clients: ReadonlyArray<AccessClientView>, phones: ReadonlyArray<DeviceView>, browsers: ReadonlyArray<BrowserView> = []): ReadonlyArray<DeviceItem> {
  return orderedDevices(deviceItems(clients, phones, browsers));
}

const DAY = { month: "short", day: "numeric" } as const;
const MINUTE = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } as const;
const SECOND = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" } as const;
const when = (iso: string | null, format: Intl.DateTimeFormatOptions): string | null => {
  const at = Date.parse(iso ?? "");
  return Number.isFinite(at) ? new Date(at).toLocaleString(appLocale(), format) : null;
};

/**
 * Each row's one line (pure): its name, and for names two rows share ("Chrome on Linux" on every
 * browser T3 can only describe, QA e-09) when it was paired: to the day, or to the minute, or the
 * second, the first that tells that name's rows apart. A name no other row has stays as it is, and
 * so does this device's ("This device" beside it tells it apart).
 */
export function deviceTitles(items: ReadonlyArray<Pick<DeviceItem, "key" | "name" | "signedInAt" | "current">>): ReadonlyMap<string, string> {
  const byName = new Map<string, Array<Pick<DeviceItem, "key" | "name" | "signedInAt">>>();
  const titles = new Map<string, string>();
  for (const item of items) {
    if (item.current) titles.set(item.key, item.name);
    else byName.set(item.name, [...(byName.get(item.name) ?? []), item]);
  }
  for (const [name, group] of byName) {
    const format = group.length === 1 ? null : ([DAY, MINUTE].find((each) => new Set(group.map((item) => when(item.signedInAt, each))).size === group.length) ?? SECOND);
    for (const item of group) {
      const paired = format === null ? null : when(item.signedInAt, format);
      titles.set(item.key, paired === null ? name : `${name} · paired ${paired}`);
    }
  }
  return titles;
}

/**
 * One device on one line: its kind, its name (`deviceTitles`), "This device", when it was last
 * seen (Grok's Manage devices row). A tap opens the rest: when it was paired and last seen, what it
 * is, where it signed in from, and its Sign out. Memo: the access stream pushes often.
 */
export const DeviceRow = memo(function DeviceRow(props: { readonly item: DeviceItem; readonly title: string; readonly now: number; readonly onSignOut: (item: DeviceItem) => void }) {
  const { item } = props;
  const [open, setOpen] = useState(false);
  const Icon = KIND_ICONS[item.kind];
  const online = item.current || item.connected;
  const seen = online ? "Online now" : (ago(item.lastSeenAt, props.now) ?? "Never seen");
  const detailsId = `device-details-${item.key}`;
  const details = [
    item.signedInAt && when(item.signedInAt, MINUTE) ? `Paired ${when(item.signedInAt, MINUTE)}` : null,
    online ? "Online now" : item.lastSeenAt && when(item.lastSeenAt, MINUTE) ? `Last seen ${when(item.lastSeenAt, MINUTE)}` : "Not seen since it was paired",
    [item.described !== null && item.described !== item.name ? item.described : KIND_NAMES[item.kind], item.ipAddress === null ? null : `from ${item.ipAddress}`].filter(Boolean).join(" "),
    item.sessionIds.length > 1 ? `${item.sessionIds.length} sign-ins` : null,
  ].filter((line): line is string => line !== null && line !== "");
  return (
    <div data-testid="device-item">
      <div className="flex min-h-[50px] items-center" data-current={item.current ? "" : undefined} data-testid="device-row">
        <button
          aria-controls={detailsId}
          aria-expanded={open}
          className="press flex min-w-0 flex-1 items-center gap-3.5 px-4 py-2.5 text-left outline-none focus-visible:bg-control finger:self-stretch"
          data-testid="device-open"
          onClick={() => setOpen((was) => !was)}
          type="button"
        >
          <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          <span className="flex min-w-0 flex-1 items-center gap-2 text-14 leading-5 text-foreground">
            {/* Two lines at most: a phone keeps what tells two rows apart, a desktop has room for one. */}
            <span className="line-clamp-2 [overflow-wrap:anywhere]" dir="auto" title={props.title}>{props.title}</span>
            {item.current ? <span className="shrink-0 rounded-full bg-control px-2 py-px text-11.5 text-muted-foreground">This device</span> : null}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-13 leading-4.5 text-muted-foreground tabular-nums" data-testid="device-seen">
            <span aria-hidden className={cn("size-1.5 rounded-full", online ? "bg-success" : "bg-faint")} />
            {seen}
          </span>
          <ChevronDownIcon aria-hidden className={cn("size-4 shrink-0 text-faint transition-transform duration-(--duration-reveal) ease-(--ease-out) motion-reduce:transition-none", open && "rotate-180")} strokeWidth={1.75} />
        </button>
      </div>
      {open ? (
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 pr-4 pb-3 pl-[50px] enter-fade" data-testid="device-details" id={detailsId}>
          <ul className="grid min-w-0 gap-0.5 text-13 leading-4.5 text-muted-foreground">
            {details.map((line) => (
              <li className="[overflow-wrap:anywhere]" key={line}>
                {line}
              </li>
            ))}
          </ul>
          {item.current ? null : (
            <Button className={SECONDARY} data-testid="device-sign-out" onClick={() => props.onSignOut(item)} size="xs" variant="ghost">
              Sign out
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}, (before, after) => before.now === after.now && before.title === after.title && before.onSignOut === after.onSignOut && sameDevice(before.item, after.item));

function sameDevice(a: DeviceItem, b: DeviceItem): boolean {
  return a.key === b.key && a.name === b.name && a.kind === b.kind && a.current === b.current && a.connected === b.connected && a.lastSeenAt === b.lastSeenAt && a.signedInAt === b.signedInAt && a.described === b.described && a.ipAddress === b.ipAddress && a.sessionIds.length === b.sessionIds.length && a.browser?.id === b.browser?.id;
}

/** What a confirm dialog is about to sign out or turn off (one dialog for the whole list). */
type Pending = { readonly kind: "device"; readonly item: DeviceItem } | { readonly kind: "others"; readonly count: number } | { readonly kind: "remote-off" } | { readonly kind: "remote-on"; readonly owner: string | null };

function pendingCopy(pending: Pending): { readonly title: string; readonly description: string; readonly confirm: string } {
  switch (pending.kind) {
    case "device":
      return {
        title: `Sign out ${pending.item.name}?`,
        description:
          pending.item.phone !== null
            ? "It needs a new code to come back, and it stops getting notifications."
            : pending.item.sessionIds.length > 1
              ? `Signs out all ${pending.item.sessionIds.length} of its sign-ins. Each needs a new link or code to come back.`
              : "It needs a new link or code to come back.",
        confirm: "Sign out",
      };
    case "others":
      return {
        title: pending.count === 1 ? "Sign out the other device?" : `Sign out all ${pending.count} other devices?`,
        description: "They can't reach OpenBots until they connect again with a new link or code. Phones stop getting notifications. This device stays signed in.",
        confirm: pending.count === 1 ? "Sign out" : `Sign out ${pending.count}`,
      };
    case "remote-off":
      return {
        title: "Turn off remote access?",
        description: "Your phone and your other devices can't reach OpenBots until you turn it on again.",
        confirm: "Turn off",
      };
    case "remote-on":
      return {
        title: "Turn on remote access?",
        description: `OpenBots adds one private address in Tailscale. Only your devices signed in to Tailscale${pending.owner ? ` as ${pending.owner}` : " as you"} can reach it, and each one still needs a code from this computer. Nothing is public.`,
        confirm: "Turn on",
      };
  }
}

const NO_PHONES: ReadonlyArray<DeviceView> = [];
const NO_BROWSERS: ReadonlyArray<BrowserView> = [];

/** Signs out each of a browser's sign-ins through the server: null, or what went wrong. */
/**
 * Sign out other browsers, past the list on screen: each other browser's sessions, then, while the
 * server's list catches up (a few looks over two seconds), any other session it shows that was not
 * signed out yet. A browser that reloaded just before the press had a session the list didn't
 * show yet, and it stayed signed in (cold-cache-e2e on a runner, 3 of 12). Its launcher token is
 * ended first, so no new session can start meanwhile. Returns the names it couldn't sign out.
 */
export async function signOutOtherSessions(
  read: () => ReadonlyArray<Pick<DeviceItem, "name" | "current" | "sessionIds" | "phone">>,
  revoke: (sessionIds: ReadonlyArray<string>) => Promise<string | null>,
  options: { readonly looks?: number; readonly everyMs?: number; readonly wait?: (ms: number) => Promise<void> } = {},
): Promise<ReadonlyArray<string>> {
  const { looks = 4, everyMs = 500, wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) } = options;
  const done = new Set<string>();
  const failed = new Set<string>();
  for (let look = 0; look <= looks; look += 1) {
    if (look > 0) await wait(everyMs);
    for (const item of read()) {
      if (item.current || item.phone !== null) continue;
      const fresh = item.sessionIds.filter((id) => !done.has(id));
      if (fresh.length === 0) continue;
      for (const id of fresh) done.add(id);
      if ((await revoke(fresh)) !== null) failed.add(item.name);
    }
  }
  return [...failed];
}

async function revokeSessions(environmentId: EnvironmentId, sessionIds: ReadonlyArray<string>): Promise<string | null> {
  for (const sessionId of sessionIds) {
    const result = await runCommand(t3.access.revokeClient, { environmentId, sessionId });
    if (!result.ok) return result.error;
  }
  return null;
}

/** The computer's view: remote access, Pair a phone, every signed-in device. */
function ComputerDevices() {
  const control = useLauncherControl();
  const now = useNow(30_000);
  const [message, setMessage] = useState<string | null>(null);
  const [code, setCode] = useState<DeviceCode | null>(null);
  const environment = useActiveEnvironment();
  const access = useAtomValue(t3.access.atom(environment?.environmentId ?? null));

  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  // The dialog keeps its last target while it fades out.
  const [pending, setPending] = useState<Pending | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const ask = useCallback((next: Pending) => {
    setPending(next);
    setConfirmOpen(true);
  }, []);
  const askDevice = useCallback((item: DeviceItem) => ask({ kind: "device", item }), [ask]);
  // Remote access and the phones, live on the launcher's stream.
  const remoteNow = useLauncherTopic(remoteTopic, true, control);
  const devicesNow = useLauncherTopic(devicesTopic, true, control);
  const browsersNow = useLauncherTopic(browsersTopic, true, control);
  const remote = remoteNow.status === "ready" || remoteNow.status === "error" ? remoteNow.value : null;
  const error = remoteNow.status !== "error" ? null : remoteNow.httpStatus === 404 ? NEEDS_UPDATE : remoteNow.error;
  // What Tailscale still needs: asked only while remote access is off (the launcher reads Tailscale each time).
  const setupNow = useLauncherTopic(remoteSetupTopic, remote !== null && remote.state !== "on" ? true : null, control);
  const setup: RemoteSetup | "missing" | null = setupNow.status === "ready" ? setupNow.value : setupNow.status === "error" ? (setupNow.httpStatus === 404 || setupNow.httpStatus === 503 ? "missing" : setupNow.value) : null;
  const phones = (devicesNow.status === "ready" || devicesNow.status === "error" ? devicesNow.value?.devices : null) ?? NO_PHONES;
  // A launcher from before per-browser tokens answers 404: no browser tokens to show or end.
  const browsers = (browsersNow.status === "ready" ? browsersNow.value?.browsers : null) ?? NO_BROWSERS;
  const items = useMemo(() => deviceRows(access.clients, phones, browsers), [access.clients, phones, browsers]);
  // The list as it is now, for a sign-out that keeps looking after the press (signOutOtherSessions).
  const latest = useRef(items);
  latest.current = items;
  // The open code was used: the phone it paired names it (`codeId`); another code's phone doesn't count.
  useEffect(() => {
    if (code?.id === undefined) return;
    const added = phones.find((device) => device.codeId === code.id);
    if (added === undefined) return;
    setCode(null);
    setMessage(`${added.label} is connected.`);
  }, [phones, code]);
  if (control === null) {
    return (
      <Section id="devices" title="Manage devices">
        <Row description={NEEDS_CONTROLS} title="Devices" />
      </Section>
    );
  }
  const client = launcherControlClient(control);
  const on = remote?.state === "on";
  const addPhone = async () => {
    setMessage(null);
    setBusy(true);
    const minted = await client?.devices.code();
    setBusy(false);
    if (minted?.ok) setCode(minted.value);
    else setMessage(minted?.error ?? "Couldn't make a code.");
  };
  const others = items.filter((item) => !item.current);
  const shown = showAll ? items : items.slice(0, DEVICES_SHOWN);
  // Over every row, so two rows that share a name say when each was paired even behind Show all.
  const titles = useMemo(() => deviceTitles(items), [items]);
  const signOut = async (item: DeviceItem) => {
    if (item.phone !== null) {
      const result = await client?.devices.revoke(item.phone.id);
      setMessage(result?.ok ? `${item.name} is signed out${result.value.sessionsProblem ? `, but its server session wasn't revoked (${result.value.sessionsProblem})` : ""}.` : (result?.error ?? "Couldn't sign it out."));
    } else {
      // Its launcher token first: then it can't reach OpenBots even while its session is being ended.
      const token = item.browser === null ? null : await client?.browsers.revoke(item.browser.id);
      const tokenFailed = token !== null && token !== undefined && !token.ok && token.status !== 404 ? token.error : null;
      const failed = environment === null ? null : await revokeSessions(environment.environmentId, item.sessionIds);
      setMessage(failed === null && tokenFailed === null ? `${item.name} is signed out.` : (failed ?? tokenFailed));
    }
  };
  const signOutOthers = async () => {
    const failed: Array<string> = [];
    // Every other browser's launcher token, and the one every browser shared before, at once.
    const tokens = await client?.browsers.signOutOthers();
    if (tokens !== undefined && !tokens.ok && tokens.status !== 404) failed.push("your other browsers");
    // Browsers through the server, one by one: its own "revoke others" would sign the launcher out too.
    if (environment !== null) failed.push(...(await signOutOtherSessions(() => latest.current, (sessionIds) => revokeSessions(environment.environmentId, sessionIds))));
    // Phones through the launcher, which also voids open codes and stops their pushes.
    if (others.some((item) => item.phone !== null)) {
      const result = await client?.devices.revokeAll();
      if (!result?.ok) failed.push("your phones");
    }
    setCode(null);
    setShowAll(false);
    setMessage(failed.length === 0 ? "Every other device is signed out." : `Couldn't sign out ${failed.join(", ")}. Try again.`);
  };
  const turnOff = async () => {
    const result = await client?.remote.off();
    setCode(null);
    if (result?.ok) applyTopic(remoteTopic, true, result.value, control);
    else setMessage(result?.error ?? "Couldn't turn it off.");
  };
  const turnOn = async () => {
    setMessage(null);
    const result = await client?.remote.on();
    if (result?.ok) applyTopic(remoteTopic, true, result.value, control);
    else setMessage(result?.error ?? "Couldn't turn it on.");
  };
  const recheck = async () => {
    const result = await client?.remote.setup();
    if (result?.ok) applyTopic(remoteSetupTopic, true, result.value, control);
  };
  // Add a phone while remote access is off says why, and takes you to the switch.
  const toRemote = () => {
    const row = document.getElementById("remote-access");
    row?.scrollIntoView({ block: "center", behavior: scrollTravel() });
    row?.focus({ preventScroll: true });
  };
  const remoteView = remoteSwitch(remote, setup);
  const confirm = async () => {
    if (pending === null) return;
    setBusy(true);
    if (pending.kind === "device") await signOut(pending.item);
    else if (pending.kind === "others") await signOutOthers();
    else if (pending.kind === "remote-on") await turnOn();
    else await turnOff();
    setBusy(false);
    setConfirmOpen(false);
  };
  const copy = pending === null ? null : pendingCopy(pending);
  return (
    <>
      <Section id="this-computer" title="Your computer">
        <RemoteRow
          busy={busy}
          error={error}
          onOff={() => ask({ kind: "remote-off" })}
          onOn={() => ask({ kind: "remote-on", owner: setup !== null && setup !== "missing" ? setup.owner : null })}
          onRecheck={() => void recheck()}
          remote={remote}
          setup={setup}
        />
      </Section>
      <Section id="devices" title="Manage devices">
        {code !== null ? (
          <AddPhonePanel code={code} onDone={() => setCode(null)} />
        ) : (
          <Row
            control={
              on ? (
                <Button className={SECONDARY} data-testid="add-phone" disabled={busy} onClick={() => void addPhone()} size="xs" variant="ghost">
                  Add a phone
                </Button>
              ) : (
                <Button className={SECONDARY} data-testid="add-phone-setup" onClick={toRemote} size="xs" variant="ghost">
                  {remoteView.kind === "needs" ? "Set up Tailscale" : "Turn on remote access"}
                </Button>
              )
            }
            description={
              on
                ? "Shows a QR code that works once, for 10 minutes."
                : remoteView.kind === "turning-on"
                  ? "Remote access is turning on. Then a QR code connects your phone."
                  : "Your phone reaches this computer through remote access, which is off."
            }
            testId="add-phone-row"
            title="Phone"
          />
        )}
        {access.status === "error" ? <Row description={access.error ?? "Couldn't list them."} title="Signed in" /> : null}
        {/* The list's room while it loads, so it doesn't push the page down when it arrives (QA: CLS at 390). */}
        {access.status === "loading" && items.length === 0 ? <div aria-hidden className="min-h-[100px]" data-testid="devices-loading" /> : null}
        {shown.map((item) => (
          <DeviceRow item={item} key={item.key} now={now} onSignOut={askDevice} title={titles.get(item.key) ?? item.name} />
        ))}
        {items.length > shown.length ? (
          <Row
            control={
              <Button className={SECONDARY} data-testid="devices-show-all" onClick={() => setShowAll(true)} size="xs" variant="ghost">
                Show all
              </Button>
            }
            description="Seen less recently."
            testId="devices-more"
            title={`${items.length - shown.length} more`}
          />
        ) : null}
        {others.length > 0 ? (
          <Row
            control={
              <Button className={SECONDARY} data-testid="devices-sign-out-others" onClick={() => ask({ kind: "others", count: others.length })} size="xs" variant="ghost">
                Sign out others
              </Button>
            }
            description="Signs every other browser and phone out of OpenBots at once. Each needs a new link or code to come back."
            title="Don't recognize one?"
          />
        ) : null}
        {message ? (
          <p className="enter-fade px-4 pt-1 pb-3 text-13 text-muted-foreground" data-testid="devices-message" role="status">
            {message}
          </p>
        ) : null}
      </Section>
      <ConfirmDialog
        busy={busy}
        confirm={copy?.confirm ?? ""}
        description={copy?.description ?? ""}
        onConfirm={() => void confirm()}
        onOpenChange={setConfirmOpen}
        open={confirmOpen}
        testId={pending?.kind === "others" ? "devices-sign-out-others-confirm" : pending?.kind === "remote-off" ? "remote-off-confirm" : pending?.kind === "remote-on" ? "remote-on-confirm" : "device-sign-out-confirm"}
        tone={pending?.kind === "remote-on" ? "default" : "destructive"}
        title={copy?.title ?? ""}
      />
    </>
  );
}

/** A phone's view: this phone, and Sign out this phone. */
function ThisPhone() {
  const self = useDeviceSelf();
  const control = useLauncherControl();
  const navigate = useNavigate();
  const now = useNow(60_000);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const device = self?.status === "ok" ? self.value.device : null;
  const signOut = async () => {
    if (control === null) return;
    setBusy(true);
    const result = await launcherControlClient(control)?.devices.signOut();
    if (result && !result.ok && result.status !== 401) {
      setBusy(false);
      setConfirmOpen(false);
      return setError(result.error);
    }
    forgetDeviceSelf();
    setLauncherControl(control.environmentId, null);
    await runCommand(t3.servers.remove, control.environmentId as never);
    setActiveEnvironment(null);
    void navigate({ to: "/", replace: true });
  };
  return (
    <>
      <Row
        description={device ? `Connected ${ago(device.createdAt, now)}. What Bots may do is set on your computer.` : self?.status === "error" ? self.error : "Checking…"}
        testId="this-phone"
        title={device?.label ?? "This phone"}
      />
      <Row
        control={
          <Button className={SECONDARY} data-testid="phone-sign-out" onClick={() => setConfirmOpen(true)} size="xs" variant="ghost">
            Sign out
          </Button>
        }
        description={error ?? "Signs this phone out and stops its notifications."}
        title="Sign out this phone"
      />
      <ConfirmDialog
        busy={busy}
        confirm="Sign out"
        description="To come back, connect it again with a code from your computer."
        onConfirm={() => void signOut()}
        onOpenChange={setConfirmOpen}
        open={confirmOpen}
        testId="phone-sign-out-confirm"
        title="Sign out this phone?"
      />
    </>
  );
}

/** Settings › Computer's devices: the computer's view, or this phone's. */
export function DevicesSettings() {
  const phone = useIsPhoneCredential();
  return phone ? (
    <Section id="devices" title="This phone">
      <ThisPhone />
    </Section>
  ) : (
    <ComputerDevices />
  );
}
