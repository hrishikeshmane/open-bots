/**
 * Settings › Computer's "Your computer" and "Manage devices" (docs/hld/phone-loop.md §7.7, §7.8;
 * Grok's Settings › Computer). On the computer: remote access's state (on with its address, or off
 * and why; turned on only with `openbots url` on the computer, turned off here) under "Your
 * computer", then Pair a phone (a one-time code as a QR code and in letters, 10 minutes) and every
 * device signed in to this server: T3's own access stream (t3-adapter `access`), so a browser
 * paired with a link shows up too, named by its device, with Sign out, and "Sign out all other
 * devices". A phone paired through remote access is signed out through the launcher (that also
 * stops its pushes). On a phone: this phone, and Sign out this phone.
 */
import { useAtomValue } from "@effect/atom-react";
import type { DeviceCode, DeviceView, RemoteStatus } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { AccessClientView } from "@open-bots/t3-adapter";
import { QrCode } from "@open-bots/t3-adapter/shared/qrCode";
import { useNavigate } from "@tanstack/react-router";
import { MonitorIcon, SmartphoneIcon, TabletIcon } from "lucide-react";
import { memo, useEffect, useState, type ReactNode } from "react";

import { launcherControlClient, setLauncherControl, useIsPhoneCredential, useLauncherControl } from "../../connection/control";
import { t3 } from "../../connection/client";
import { applyTopic, useLauncherTopic } from "../../connection/launcherEvents";
import { devicesTopic, remoteTopic } from "../../connection/launcherTopics";
import { setActiveEnvironment, useActiveEnvironment } from "../../connection/hooks";
import { runCommand } from "../../lib/commands";
import { forgetDeviceSelf, useDeviceSelf } from "../../lib/devices";
import { CommandLine, launcherCli, PHONE_TAP } from "../connection/ui";
import { Row, Section } from "./rows";

const ago = (iso: string | null | undefined, now: number): string | null => {
  const at = Date.parse(iso ?? "");
  if (!Number.isFinite(at)) return null;
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

/** A QR code as one SVG path (the server's own encoder, through the adapter). */
const QrSvg = memo(function QrSvg(props: { readonly value: string; readonly size: number }) {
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
    <svg aria-label="QR code for pairing a phone" className="rounded-lg" height={props.size} role="img" shapeRendering="crispEdges" viewBox={`0 0 ${box} ${box}`} width={props.size}>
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
function AddPhonePanel(props: { readonly code: DeviceCode; readonly onDone: () => void }) {
  const now = useNow(1000);
  const left = Math.max(0, Date.parse(props.code.expiresAt) - now);
  const minutes = Math.floor(left / 60_000);
  const seconds = Math.floor((left % 60_000) / 1000);
  const expired = left === 0;
  return (
    <div className="grid justify-items-center gap-3 px-3 py-5 text-center enter-rise sm:px-4" data-testid="add-phone-panel">
      <div className={cn("rounded-xl border border-border-soft bg-white p-2 transition-opacity", expired && "opacity-30")}>
        <QrSvg size={176} value={props.code.link} />
      </div>
      <p className="max-w-xs text-sm text-muted-foreground">Scan it with your phone's camera. In the installed app, enter the code instead.</p>
      <p className="font-mono text-2xl font-semibold tracking-[0.12em] text-strong tabular-nums" data-testid="add-phone-code">
        {props.code.code}
      </p>
      <p className={cn("text-xs tabular-nums", expired ? "text-warning-foreground" : "text-faint")} data-testid="add-phone-expires" role="status">
        {expired ? "This code ran out. Make a new one." : `One use · expires in ${minutes}:${String(seconds).padStart(2, "0")}`}
      </p>
      <Button className={PHONE_TAP} onClick={props.onDone} size="xs" variant="outline">
        Done
      </Button>
    </div>
  );
}

function RemoteRow(props: { readonly remote: RemoteStatus | null; readonly error: string | null; readonly onOff: () => void; readonly busy: boolean }) {
  const { remote } = props;
  const cli = launcherCli();
  if (remote === null) return <Row description={props.error ?? "Checking…"} id="remote-access" title="Remote access" />;
  if (remote.state === "on" && remote.urls !== null) {
    return (
      <Row
        control={
          <Button className={PHONE_TAP} data-testid="remote-off" disabled={props.busy} onClick={props.onOff} size="xs" variant="outline">
            Turn off
          </Button>
        }
        description={
          <>
            On, for your devices on your tailnet: <span className="font-mono text-xs" data-testid="remote-address">{remote.urls.web}</span>
          </>
        }
        id="remote-access"
        testId="remote-status"
        title="Remote access"
      />
    );
  }
  return (
    <Row description={remote.off?.reason ? `Off: ${remote.off.reason}` : "Off. To reach OpenBots from your phone over Tailscale, run this here."} id="remote-access" testId="remote-status" title="Remote access">
      <CommandLine command={cli.phoneUrlCommand} />
    </Row>
  );
}

const KIND_ICONS = { desktop: MonitorIcon, mobile: SmartphoneIcon, tablet: TabletIcon, unknown: MonitorIcon } as const;
const KIND_NAMES = { desktop: "Computer", mobile: "Phone", tablet: "Tablet", unknown: "Browser" } as const;

/** One signed-in device: T3's session, or a paired phone the launcher knows with no live session. */
interface DeviceItem {
  readonly key: string;
  readonly name: string;
  readonly kind: AccessClientView["kind"];
  readonly current: boolean;
  readonly connected: boolean;
  readonly lastSeenAt: string | null;
  readonly signedInAt: string | null;
  /** Sign out through T3 (a browser) … */
  readonly sessionId: string | null;
  /** … or through the launcher (a phone: its pushes stop too). */
  readonly phone: DeviceView | null;
}

/** T3's sessions joined with the launcher's phones: a phone shows once, with its own name (pure). */
export function deviceItems(clients: ReadonlyArray<AccessClientView>, phones: ReadonlyArray<DeviceView>): ReadonlyArray<DeviceItem> {
  const byId = new Map(phones.map((phone) => [phone.id, phone]));
  const seen = new Set<string>();
  const items: Array<DeviceItem> = [];
  for (const client of clients) {
    const phone = client.launcherDeviceId === null ? null : (byId.get(client.launcherDeviceId) ?? null);
    if (client.launcherDeviceId !== null) {
      // One row per phone, however many sessions it renewed into.
      if (seen.has(client.launcherDeviceId)) continue;
      seen.add(client.launcherDeviceId);
    }
    items.push({
      key: client.sessionId,
      name: phone?.label ?? client.name,
      kind: client.kind,
      current: client.current,
      connected: client.connected,
      lastSeenAt: client.lastSeenAt,
      signedInAt: phone?.createdAt ?? client.signedInAt,
      sessionId: phone === null ? client.sessionId : null,
      phone,
    });
  }
  for (const phone of phones) {
    if (seen.has(phone.id)) continue;
    items.push({ key: phone.id, name: phone.label, kind: "mobile", current: false, connected: false, lastSeenAt: phone.lastSeenAt ?? null, signedInAt: phone.createdAt, sessionId: null, phone });
  }
  return items;
}

function DeviceRow(props: { readonly item: DeviceItem; readonly now: number; readonly onSignOut: (item: DeviceItem) => void; readonly busy: boolean }) {
  const { item } = props;
  const [confirm, setConfirm] = useState(false);
  const Icon = KIND_ICONS[item.kind];
  const online = item.current || item.connected;
  const seen = online ? "Online now" : `Last seen ${ago(item.lastSeenAt, props.now) ?? "never"}`;
  const since = ago(item.signedInAt, props.now);
  return (
    <div className="flex min-h-15 items-center gap-3.5 px-4 py-3" data-current={item.current ? "" : undefined} data-testid="device-row">
      <Icon aria-hidden className="size-[18px] shrink-0 text-muted-foreground" strokeWidth={1.75} />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-center gap-2 text-[15px] text-foreground">
          <span className="truncate">{item.name}</span>
          {item.current ? <span className="shrink-0 rounded-full bg-control px-2 py-0.5 text-[11.5px] text-muted-foreground">This device</span> : null}
        </p>
        <p className="flex min-w-0 items-center gap-1.5 text-[13.5px] text-muted-foreground">
          <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", online ? "bg-success" : "bg-faint")} />
          <span className="truncate">
            {KIND_NAMES[item.kind]} · {seen}
            {since ? ` · signed in ${since}` : ""}
          </span>
        </p>
      </div>
      {item.current ? null : confirm ? (
        <div className="flex gap-1.5">
          <Button className={PHONE_TAP} onClick={() => setConfirm(false)} size="xs" variant="ghost">
            Keep
          </Button>
          <Button className={PHONE_TAP} data-testid="device-sign-out-confirm" disabled={props.busy} onClick={() => props.onSignOut(item)} size="xs" variant="destructive-outline">
            Sign out
          </Button>
        </div>
      ) : (
        <Button className={PHONE_TAP} data-testid="device-sign-out" onClick={() => setConfirm(true)} size="xs" variant="outline">
          Sign out
        </Button>
      )}
    </div>
  );
}

const NO_PHONES: ReadonlyArray<DeviceView> = [];

/** The computer's view: remote access (after `execution`), Pair a phone, every signed-in device. */
function ComputerDevices(props: { readonly execution: ReactNode }) {
  const control = useLauncherControl();
  const now = useNow(30_000);
  const [message, setMessage] = useState<string | null>(null);
  const [code, setCode] = useState<DeviceCode | null>(null);
  const environment = useActiveEnvironment();
  const access = useAtomValue(t3.access.atom(environment?.environmentId ?? null));

  const [busy, setBusy] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  // Remote access and the phones, live on the launcher's stream.
  const remoteNow = useLauncherTopic(remoteTopic, true, control);
  const devicesNow = useLauncherTopic(devicesTopic, true, control);
  const remote = remoteNow.status === "ready" || remoteNow.status === "error" ? remoteNow.value : null;
  const error = remoteNow.status !== "error" ? null : remoteNow.httpStatus === 404 ? "This launcher is older than remote access: restart it from a current checkout." : remoteNow.error;
  const phones = (devicesNow.status === "ready" || devicesNow.status === "error" ? devicesNow.value?.devices : null) ?? NO_PHONES;
  // The open code was used: the phone it paired names it (`codeId`); another code's phone doesn't count.
  useEffect(() => {
    if (code?.id === undefined) return;
    const added = phones.find((device) => device.codeId === code.id);
    if (added === undefined) return;
    setCode(null);
    setMessage(`${added.label} is paired.`);
  }, [phones, code]);
  if (control === null) {
    return (
      <>
        <Section id="this-computer" title="Your computer">
          {props.execution}
        </Section>
        <Section id="devices" title="Manage devices">
          <Row description="Pair this browser with the launcher (a link from the pair command) to add a phone." title="Devices" />
        </Section>
      </>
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
  const items = deviceItems(access.clients, phones);
  const others = items.filter((item) => !item.current);
  const signOut = async (item: DeviceItem) => {
    setBusy(true);
    if (item.phone !== null) {
      const result = await client?.devices.revoke(item.phone.id);
      setMessage(result?.ok ? `${item.name} is signed out${result.value.sessionsProblem ? `, but its server session wasn't revoked (${result.value.sessionsProblem})` : ""}.` : (result?.error ?? "Couldn't sign it out."));
    } else if (item.sessionId !== null && environment !== null) {
      const result = await runCommand(t3.access.revokeClient, { environmentId: environment.environmentId, sessionId: item.sessionId });
      setMessage(result.ok ? `${item.name} is signed out.` : result.error);
    }
    setBusy(false);
  };
  const signOutOthers = async () => {
    setBusy(true);
    const failed: Array<string> = [];
    // Browsers through T3, one by one: T3's own "revoke others" would sign the launcher out too.
    for (const item of others) {
      if (item.sessionId === null || environment === null) continue;
      const result = await runCommand(t3.access.revokeClient, { environmentId: environment.environmentId, sessionId: item.sessionId });
      if (!result.ok) failed.push(item.name);
    }
    // Phones through the launcher, which also voids open codes and stops their pushes.
    if (others.some((item) => item.phone !== null)) {
      const result = await client?.devices.revokeAll();
      if (!result?.ok) failed.push("your phones");
    }
    setBusy(false);
    setConfirmAll(false);
    setCode(null);
    setMessage(failed.length === 0 ? "Every other device is signed out." : `Couldn't sign out ${failed.join(", ")}. Try again.`);
  };
  const turnOff = async () => {
    setBusy(true);
    const result = await client?.remote.off();
    setBusy(false);
    setCode(null);
    if (result?.ok) applyTopic(remoteTopic, true, result.value, control);
    else setMessage(result?.error ?? "Couldn't turn it off.");
  };
  return (
    <>
      <Section id="this-computer" title="Your computer">
        {props.execution}
        <RemoteRow busy={busy} error={error} onOff={() => void turnOff()} remote={remote} />
      </Section>
      <Section id="devices" title="Manage devices">
        {code !== null ? (
          <AddPhonePanel
            code={code}
            onDone={() => setCode(null)}
          />
        ) : (
          <Row
            control={
              <Button className={PHONE_TAP} data-testid="add-phone" disabled={!on || busy} onClick={() => void addPhone()} size="xs">
                Add a phone
              </Button>
            }
            description={on ? "A QR code that works once, for 10 minutes." : "Turn on remote access first."}
            title="Pair a phone"
          />
        )}
        {access.status === "error" ? <Row description={access.error ?? "Couldn't list them."} title="Signed in" /> : null}
        {items.map((item) => (
          <DeviceRow busy={busy} item={item} key={item.key} now={now} onSignOut={(target) => void signOut(target)} />
        ))}
        {others.length > 0 ? (
          <Row
            control={
              confirmAll ? (
                <div className="flex gap-1.5">
                  <Button className={PHONE_TAP} onClick={() => setConfirmAll(false)} size="xs" variant="ghost">
                    Keep them
                  </Button>
                  <Button className={PHONE_TAP} data-testid="devices-sign-out-others-confirm" disabled={busy} onClick={() => void signOutOthers()} size="xs" variant="destructive-outline">
                    Sign out {others.length}
                  </Button>
                </div>
              ) : (
                <Button className={PHONE_TAP} data-testid="devices-sign-out-others" onClick={() => setConfirmAll(true)} size="xs" variant="outline">
                  Sign out all other devices
                </Button>
              )
            }
            description="They need a new link or code to come back. Phones stop getting notifications."
            title="Don't recognize one?"
          />
        ) : null}
        {message ? (
          <p className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4" data-testid="devices-message" role="status">
            {message}
          </p>
        ) : null}
      </Section>
    </>
  );
}

/** A phone's view: this phone, and Sign out this phone. */
function ThisPhone() {
  const self = useDeviceSelf();
  const control = useLauncherControl();
  const navigate = useNavigate();
  const now = useNow(60_000);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const device = self?.status === "ok" ? self.value.device : null;
  const signOut = async () => {
    if (control === null) return;
    const result = await launcherControlClient(control)?.devices.signOut();
    if (result && !result.ok && result.status !== 401) return setError(result.error);
    forgetDeviceSelf();
    setLauncherControl(control.environmentId, null);
    await runCommand(t3.servers.remove, control.environmentId as never);
    setActiveEnvironment(null);
    void navigate({ to: "/", replace: true });
  };
  return (
    <>
      <Row
        description={device ? `Paired ${ago(device.createdAt, now)}. What Bots may do is set on your computer.` : self?.status === "error" ? self.error : "Checking…"}
        testId="this-phone"
        title={device?.label ?? "This phone"}
      />
      <Row
        control={
          confirm ? (
            <div className="flex gap-1.5">
              <Button className={PHONE_TAP} onClick={() => setConfirm(false)} size="xs" variant="ghost">
                Keep
              </Button>
              <Button className={PHONE_TAP} data-testid="phone-sign-out-confirm" onClick={() => void signOut()} size="xs" variant="destructive-outline">
                Sign out
              </Button>
            </div>
          ) : (
            <Button className={PHONE_TAP} data-testid="phone-sign-out" onClick={() => setConfirm(true)} size="xs" variant="outline">
              Sign out this phone
            </Button>
          )
        }
        description={error ?? "Signs this phone out and stops its pushes."}
        title="Sign out"
      />
    </>
  );
}

/** Settings › Computer's devices; `execution` is the first row of "Your computer" (the computer's view only). */
export function DevicesSettings(props: { readonly execution: ReactNode }) {
  const phone = useIsPhoneCredential();
  return phone ? (
    <Section id="devices" title="This phone">
      <ThisPhone />
    </Section>
  ) : (
    <ComputerDevices execution={props.execution} />
  );
}
