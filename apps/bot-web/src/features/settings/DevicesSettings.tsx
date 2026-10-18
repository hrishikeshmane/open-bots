/**
 * Settings › Devices (docs/hld/phone-loop.md §7.7, §7.8). On the computer: remote access's state
 * (on with its address, or off and why; turned on only with `openbots url` on the computer, turned off
 * here), Add a phone (a one-time code as a QR code and in letters, 10 minutes), the paired phones
 * with Revoke, and Revoke all phones. On a phone: this phone, and Sign out this phone.
 */
import type { DeviceCode, DeviceView, RemoteStatus } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { QrCode } from "@open-bots/t3-adapter/shared/qrCode";
import { useNavigate } from "@tanstack/react-router";
import { SmartphoneIcon } from "lucide-react";
import { memo, useCallback, useEffect, useState } from "react";

import { launcherControlClient, setLauncherControl, useIsPhoneCredential, useLauncherControl } from "../../connection/control";
import { t3 } from "../../connection/client";
import { setActiveEnvironment } from "../../connection/hooks";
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
    <div className="grid justify-items-center gap-3 px-4 py-5 text-center enter-rise" data-testid="add-phone-panel">
      <div className={cn("rounded-xl border border-border-soft bg-white p-2 transition-opacity", expired && "opacity-30")}>
        <QrSvg size={176} value={props.code.link} />
      </div>
      <p className="max-w-xs text-[13px] text-muted-foreground max-md:text-[14px]">Scan it with your phone's camera. In the installed app, enter the code instead.</p>
      <p className="font-mono text-[22px] font-semibold tracking-[0.12em] text-strong tabular-nums" data-testid="add-phone-code">
        {props.code.code}
      </p>
      <p className={cn("text-[12px] tabular-nums", expired ? "text-warning-foreground" : "text-faint")} data-testid="add-phone-expires" role="status">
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
  if (remote === null) return <Row description={props.error ?? "Checking…"} title="Remote access" />;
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
            On, for your devices on your tailnet: <span className="font-mono text-[11.5px]" data-testid="remote-address">{remote.urls.web}</span>
          </>
        }
        testId="remote-status"
        title="Remote access"
      />
    );
  }
  return (
    <Row description={remote.off?.reason ? `Off: ${remote.off.reason}` : "Off. Reach OpenBots from your phone over Tailscale: run this on this computer."} testId="remote-status" title="Remote access">
      <CommandLine command={cli.phoneUrlCommand} />
    </Row>
  );
}

function PhoneRow(props: { readonly device: DeviceView; readonly now: number; readonly onRevoke: (device: DeviceView) => void; readonly busy: boolean }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="flex items-center gap-3 px-4 py-3 max-md:py-3.5" data-device={props.device.id} data-testid="phone-row">
      <SmartphoneIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-strong max-md:text-[15px]">{props.device.label}</p>
        <p className="text-[12px] text-muted-foreground max-md:text-[13.5px]">
          Paired {ago(props.device.createdAt, props.now)} · last seen {ago(props.device.lastSeenAt, props.now) ?? "never"}
        </p>
      </div>
      {confirm ? (
        <div className="flex gap-1.5">
          <Button className={PHONE_TAP} onClick={() => setConfirm(false)} size="xs" variant="ghost">
            Keep
          </Button>
          <Button className={PHONE_TAP} data-testid="phone-revoke-confirm" disabled={props.busy} onClick={() => props.onRevoke(props.device)} size="xs" variant="destructive-outline">
            Revoke
          </Button>
        </div>
      ) : (
        <Button className={PHONE_TAP} data-testid="phone-revoke" onClick={() => setConfirm(true)} size="xs" variant="outline">
          Revoke
        </Button>
      )}
    </div>
  );
}

/** The computer's view: remote access, Add a phone, the phones. */
function ComputerDevices() {
  const control = useLauncherControl();
  const now = useNow(30_000);
  const [remote, setRemote] = useState<RemoteStatus | null>(null);
  const [phones, setPhones] = useState<ReadonlyArray<DeviceView>>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [code, setCode] = useState<DeviceCode | null>(null);

  const [busy, setBusy] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const load = useCallback(async () => {
    const client = launcherControlClient(control);
    if (client === null) return;
    const [status, listed] = await Promise.all([client.remote.status(), client.devices.list()]);
    if (status.ok) setRemote(status.value);
    else setError(status.status === 404 ? "This launcher is older than remote access: restart it from a current checkout." : status.error);
    if (listed.ok) setPhones(listed.value.devices);
  }, [control]);
  useEffect(() => {
    void load();
    // Every 3 s while a code is shown (it goes once a phone used it), else every 15 s.
    const timer = setInterval(() => void load(), code === null ? 15_000 : 3_000);
    return () => clearInterval(timer);
  }, [load, code]);
  // The open code was used: the phone it paired names it (`codeId`); another code's phone doesn't count.
  useEffect(() => {
    if (code?.id === undefined) return;
    const added = phones.find((device) => device.codeId === code.id);
    if (added === undefined) return;
    setCode(null);
    setMessage(`${added.label} is paired.`);
  }, [phones, code]);
  if (control === null) return <Row description="Pair this browser with the launcher (a link from the pair command) to add a phone." title="Devices" />;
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
  const revoke = async (device: DeviceView) => {
    setBusy(true);
    const result = await client?.devices.revoke(device.id);
    setBusy(false);
    setMessage(result?.ok ? `${device.label} is signed out${result.value.sessionsProblem ? `, but its server session wasn't revoked (${result.value.sessionsProblem})` : ""}.` : (result?.error ?? "Couldn't revoke it."));
    void load();
  };
  const revokeAll = async () => {
    setBusy(true);
    const result = await client?.devices.revokeAll();
    setBusy(false);
    setConfirmAll(false);
    setCode(null);
    setMessage(result?.ok ? `Signed out ${result.value.revoked.length} phone${result.value.revoked.length === 1 ? "" : "s"}; open codes are void.` : (result?.error ?? "Couldn't revoke them."));
    void load();
  };
  const turnOff = async () => {
    setBusy(true);
    const result = await client?.remote.off();
    setBusy(false);
    setCode(null);
    if (result?.ok) setRemote(result.value);
    else setMessage(result?.error ?? "Couldn't turn it off.");
  };
  return (
    <>
      <RemoteRow busy={busy} error={error} onOff={() => void turnOff()} remote={remote} />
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
          description={on ? "A one-time code, as a QR code for your phone's camera. It works once, for 10 minutes." : "Turn on remote access first."}
          title="Pair a phone"
        />
      )}
      {phones.map((device) => (
        <PhoneRow busy={busy} device={device} key={device.id} now={now} onRevoke={(target) => void revoke(target)} />
      ))}
      {phones.length > 1 ? (
        <Row
          control={
            confirmAll ? (
              <div className="flex gap-1.5">
                <Button className={PHONE_TAP} onClick={() => setConfirmAll(false)} size="xs" variant="ghost">
                  Keep them
                </Button>
                <Button className={PHONE_TAP} data-testid="phones-revoke-all-confirm" disabled={busy} onClick={() => void revokeAll()} size="xs" variant="destructive-outline">
                  Revoke all
                </Button>
              </div>
            ) : (
              <Button className={PHONE_TAP} data-testid="phones-revoke-all" onClick={() => setConfirmAll(true)} size="xs" variant="outline">
                Revoke all phones
              </Button>
            )
          }
          description="Every phone is signed out of OpenBots and its server, and stops getting pushes."
          title="Lost a phone?"
        />
      ) : null}
      {message ? (
        <p className="px-4 py-2.5 text-[12px] text-muted-foreground max-md:text-[13.5px]" data-testid="devices-message" role="status">
          {message}
        </p>
      ) : null}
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
        description={device ? `Paired ${ago(device.createdAt, now)}. It can chat with your Bots and answer them; what they may do is changed on your computer.` : self?.status === "error" ? self.error : "Checking…"}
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
        description={error ?? "Signs this phone out of OpenBots and its server, and stops its pushes. Pair it again from your computer."}
        title="Sign out"
      />
    </>
  );
}

export function DevicesSettings() {
  const phone = useIsPhoneCredential();
  return (
    <Section description={phone ? "This phone, paired with your computer over remote access." : "Phones that reach OpenBots over remote access (Tailscale, your tailnet only)."} id="devices" title="Devices">
      {phone ? <ThisPhone /> : <ComputerDevices />}
    </Section>
  );
}
