/**
 * Settings › Channels (docs/hld/channels.md §5.1): one calm list, a row per surface. Slack: its
 * one status line and, once paired, the on/off switch (off = Pause); the row opens its detail
 * (`/settings#slack`). Telegram is coming; WhatsApp is an honest no. Connect opens the guided
 * sheet. A phone reads and continues a session; everything else is the computer's.
 */
import type { ChannelDisconnected, SlackView } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, MessageCircleIcon, SendIcon, SlackIcon, type LucideIcon } from "lucide-react";
import { useState } from "react";

import { useShell } from "../../app/shell/ShellContext";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { Row, Section, useTargeted } from "../settings/rows";
import { PHONE_HIT, PHONE_TAP } from "../connection/ui";
import { ConnectSheet, type ConnectStep } from "./ConnectSheet";
import { channelErrorText, slackStatusLine, WHATSAPP_LINE } from "./copy";
import { SlackDetail } from "./SlackDetail";
import { setSlackView, slackOf, useChannels } from "./store";

const ROW = "flex min-w-0 items-center gap-3 px-3 py-3 sm:px-4 max-md:min-h-14";

function SurfaceIcon(props: { readonly icon: LucideIcon; readonly dim?: boolean }) {
  const Icon = props.icon;
  return (
    <span aria-hidden="true" className={cn("grid size-8 shrink-0 place-items-center rounded-lg bg-control text-foreground", props.dim && "text-muted-foreground")}>
      <Icon className="size-4" />
    </span>
  );
}

function RowText(props: { readonly title: string; readonly line: string; readonly testId?: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm font-medium text-foreground">{props.title}</span>
      <span className="block text-xs text-muted-foreground/80" data-testid={props.testId}>
        {props.line}
      </span>
    </span>
  );
}

/** Where a half-done setup picks up: no tokens → the app; no Bot or no transit OK → tokens; else → pair. */
export function resumeStep(view: SlackView | null): ConnectStep {
  if (view === null || !view.connected) return 0;
  if (view.bot === null || !view.transitAccepted) return 1;
  return 2;
}

function SlackRow(props: { readonly view: SlackView | null; readonly phone: boolean; readonly onConnect: (step: ConnectStep) => void; readonly onError: (text: string | null) => void }) {
  const { view } = props;
  const [busy, setBusy] = useState(false);
  const line = slackStatusLine(view);
  const paired = view?.connected === true && view.principal !== null;
  const toggle = async (enabled: boolean) => {
    const client = launcherControlClient();
    if (client === null) return;
    setBusy(true);
    const result = await client.channels.update("slack", { enabled });
    setBusy(false);
    if (result.ok) setSlackView(result.value);
    props.onError(result.ok ? null : channelErrorText(result));
  };
  const takeover = async () => {
    const client = launcherControlClient();
    if (client === null) return;
    setBusy(true);
    const result = await client.channels.takeover("slack");
    setBusy(false);
    if (result.ok) setSlackView(result.value);
    props.onError(result.ok ? null : channelErrorText(result));
  };
  const text = <RowText line={line} testId="channels-slack-status" title="Slack" />;
  const control =
    view?.gateway.state === "stood-down" && !props.phone ? (
      <Button className={PHONE_TAP} data-testid="channels-takeover" disabled={busy} onClick={() => void takeover()} size="xs" variant="outline">
        Use this computer
      </Button>
    ) : paired ? (
      <Switch aria-label="Slack on" checked={view.enabled} className={PHONE_HIT} data-testid="channels-slack-switch" disabled={busy || props.phone} onCheckedChange={(checked) => void toggle(checked)} />
    ) : props.phone ? null : (
      <Button className={PHONE_TAP} data-testid="channels-connect" onClick={() => props.onConnect(resumeStep(view))} size="xs" variant={view?.connected ? "outline" : "default"}>
        {view?.connected ? "Finish setup" : "Connect"}
      </Button>
    );
  return (
    <div className="flex min-w-0 items-center first:rounded-t-xl last:rounded-b-xl" data-connected={view?.connected || undefined} data-testid="channels-row-slack">
      {view?.connected ? (
        <Link className={cn(ROW, "flex-1 rounded-xl outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring")} data-testid="channels-open-slack" hash="slack" to="/settings">
          <SurfaceIcon icon={SlackIcon} />
          {text}
          <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-faint" />
        </Link>
      ) : (
        <div className={cn(ROW, "flex-1")}>
          <SurfaceIcon icon={SlackIcon} />
          {text}
        </div>
      )}
      {control ? <div className="shrink-0 pe-3 sm:pe-4">{control}</div> : null}
    </div>
  );
}

function DimRow(props: { readonly icon: LucideIcon; readonly title: string; readonly line: string; readonly testId: string }) {
  return (
    <div aria-disabled="true" className={cn(ROW, "opacity-64")} data-testid={props.testId}>
      <SurfaceIcon dim icon={props.icon} />
      <RowText line={props.line} title={props.title} />
    </div>
  );
}

/** After Disconnect: what was done here, and the steps left at Slack. */
function DisconnectedPanel(props: { readonly result: ChannelDisconnected; readonly onDone: () => void }) {
  const revoked = props.result.revoked === "ok" ? "The bot token is revoked." : props.result.revoked === "failed" ? "Slack didn't confirm the bot token's revoke." : null;
  return (
    <div className="grid gap-2 px-3 py-3 enter-rise sm:px-4" data-testid="channels-disconnect-steps">
      <p className="text-sm font-medium text-foreground">Disconnected. The tokens and the pairing are gone from this computer.{revoked ? ` ${revoked}` : ""}</p>
      {props.result.steps.length > 0 ? (
        <>
          <p className="text-xs text-muted-foreground">To finish at Slack:</p>
          <ol className="grid list-decimal gap-1 ps-5 text-xs text-foreground">
            {props.result.steps.map((step) => (
              <li data-testid="channels-disconnect-step" key={step}>
                {step}
              </li>
            ))}
          </ol>
        </>
      ) : null}
      <Button className={cn("justify-self-start", PHONE_TAP)} onClick={props.onDone} size="xs" variant="outline">
        Done
      </Button>
    </div>
  );
}

const whatsappLine = (reason: string | null) => (reason === null || reason === "" ? WHATSAPP_LINE : reason.startsWith("Not available") ? reason : `Not available. ${reason}`);

export function ChannelsSettings() {
  const channels = useChannels(5_000);
  const view = slackOf(channels);
  const phone = useIsPhoneCredential();
  const { mode } = useShell();
  const navigate = useNavigate();
  const detail = useTargeted("slack");
  const [sheet, setSheet] = useState<{ readonly open: boolean; readonly session: number; readonly startAt: ConnectStep }>({ open: false, session: 0, startAt: 0 });
  const [disconnected, setDisconnected] = useState<ChannelDisconnected | null>(null);
  const [error, setError] = useState<string | null>(null);
  const openSheet = (startAt: ConnectStep) => setSheet((current) => ({ open: true, session: current.session + 1, startAt }));
  const closeSheet = () => setSheet((current) => ({ ...current, open: false }));
  const connectSheet = <ConnectSheet onClose={closeSheet} onDone={closeSheet} open={sheet.open} phone={mode === "phone"} session={sheet.session} startAt={sheet.startAt} />;

  if (channels.status === "no-control") {
    return (
      <Section id="channels" title="Channels">
        <Row description="Pair this browser with the launcher (a link from the pair command) to set up channels." title="Channels" />
      </Section>
    );
  }
  if (detail && view?.connected) {
    return (
      <>
        <SlackDetail
          onDisconnected={(result) => {
            setDisconnected(result);
            void navigate({ to: "/settings", hash: "channels", replace: true });
          }}
          onPairAgain={() => openSheet(2)}
          phone={phone}
          view={view}
        />
        {connectSheet}
      </>
    );
  }
  const unavailable = channels.status === "unsupported" || (channels.status === "error" && channels.list === null);
  return (
    <>
      <Section id="channels" title="Channels">
        <div className="grid" data-testid="channels-section">
          {disconnected ? <DisconnectedPanel onDone={() => setDisconnected(null)} result={disconnected} /> : null}
          {unavailable ? (
            <Row description={channels.error ?? "Can't read channels right now."} title="Slack" />
          ) : (
            <SlackRow onConnect={openSheet} onError={setError} phone={phone} view={view} />
          )}
          <DimRow icon={SendIcon} line="Coming soon" testId="channels-row-telegram" title="Telegram" />
          <DimRow icon={MessageCircleIcon} line={whatsappLine(channels.list?.whatsapp.reason ?? null)} testId="channels-row-whatsapp" title="WhatsApp" />
          {error ? (
            <p className="px-3 py-2 text-xs text-destructive-foreground sm:px-4" role="alert">
              {error}
            </p>
          ) : phone ? (
            <p className="px-3 py-2 text-xs text-muted-foreground sm:px-4">Set up channels on your computer.</p>
          ) : null}
        </div>
      </Section>
      {connectSheet}
    </>
  );
}
