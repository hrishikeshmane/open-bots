/**
 * Settings › Channels (docs/hld/channels.md §5.1): one calm list, a row per surface. Slack and
 * Telegram: one status line each and, once paired, the on/off switch (off = Pause); the row opens
 * its detail (`/settings#slack`, `/settings#telegram`). WhatsApp is an honest no. Connect opens
 * the surface's guided sheet. A phone reads and continues a session; everything else is the
 * computer's.
 */
import type { ChannelDisconnected, ChannelSurface, SlackView, TelegramView } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, MessageCircleIcon, SendIcon, SlackIcon, type LucideIcon } from "lucide-react";
import { useState } from "react";

import { useShell } from "../../app/shell/ShellContext";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { NEEDS_CONTROLS, Row, SECONDARY, Section, useTargeted } from "../settings/rows";
import { PHONE_HIT } from "../connection/ui";
import { ConnectSheet, type ConnectStep } from "./ConnectSheet";
import { channelErrorText, disconnectedText, slackStatusLine, SURFACE_NAMES, telegramStatusLine, WHATSAPP_LINE } from "./copy";
import { SlackDetail } from "./SlackDetail";
import { setChannelView, setSlackView, slackOf, telegramOf, useChannels } from "./store";
import { TelegramConnectSheet, telegramResumeStep, type TelegramConnectStep } from "./TelegramConnectSheet";
import { TelegramDetail } from "./TelegramDetail";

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
      <span className="block text-xs text-faint" data-testid={props.testId}>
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
      <Button className={SECONDARY} data-testid="channels-takeover" disabled={busy} onClick={() => void takeover()} size="xs" variant="ghost">
        Use this computer
      </Button>
    ) : paired ? (
      <Switch aria-label="Slack on" checked={view.enabled} className={PHONE_HIT} data-testid="channels-slack-switch" disabled={busy || props.phone} onCheckedChange={(checked) => void toggle(checked)} />
    ) : props.phone ? null : (
      <Button className={SECONDARY} data-testid="channels-connect" onClick={() => props.onConnect(resumeStep(view))} size="xs" variant="ghost">
        {view?.connected ? "Finish setup" : "Connect"}
      </Button>
    );
  return (
    <div className="flex min-w-0 items-center first:rounded-t-xl last:rounded-b-xl" data-connected={view?.connected || undefined} data-testid="channels-row-slack" id="slack">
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

/** The Telegram row: as Slack's, its own status line, Connect / Finish setup, the switch once paired. */
function TelegramRow(props: { readonly view: TelegramView | null; readonly phone: boolean; readonly onConnect: (step: TelegramConnectStep) => void; readonly onError: (text: string | null) => void }) {
  const { view } = props;
  const [busy, setBusy] = useState(false);
  const paired = view?.connected === true && view.principal !== null;
  const run = async (write: () => Promise<{ readonly ok: true; readonly value: TelegramView } | ({ readonly ok: false } & Parameters<typeof channelErrorText>[0])>) => {
    setBusy(true);
    const result = await write();
    setBusy(false);
    if (result.ok) setChannelView(result.value);
    props.onError(result.ok ? null : channelErrorText(result, "telegram"));
  };
  const client = launcherControlClient();
  const text = <RowText line={telegramStatusLine(view)} testId="channels-telegram-status" title="Telegram" />;
  const control =
    view?.gateway.state === "stood-down" && !props.phone ? (
      <Button className={SECONDARY} data-testid="channels-telegram-takeover" disabled={busy || client === null} onClick={() => client && void run(() => client.channels.takeover("telegram"))} size="xs" variant="ghost">
        Use this computer
      </Button>
    ) : paired ? (
      <Switch
        aria-label="Telegram on"
        checked={view.enabled}
        className={PHONE_HIT}
        data-testid="channels-telegram-switch"
        disabled={busy || props.phone || client === null}
        onCheckedChange={(enabled) => client && void run(() => client.channels.update("telegram", { enabled }))}
      />
    ) : props.phone ? null : (
      <Button className={SECONDARY} data-testid="channels-telegram-connect" onClick={() => props.onConnect(telegramResumeStep(view))} size="xs" variant="ghost">
        {view?.connected ? "Finish setup" : "Connect"}
      </Button>
    );
  return (
    <div className="flex min-w-0 items-center first:rounded-t-xl last:rounded-b-xl" data-connected={view?.connected || undefined} data-testid="channels-row-telegram" id="telegram">
      {view?.connected ? (
        <Link className={cn(ROW, "flex-1 rounded-xl outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring")} data-testid="channels-open-telegram" hash="telegram" to="/settings">
          <SurfaceIcon icon={SendIcon} />
          {text}
          <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-faint" />
        </Link>
      ) : (
        <div className={cn(ROW, "flex-1")}>
          <SurfaceIcon icon={SendIcon} />
          {text}
        </div>
      )}
      {control ? <div className="shrink-0 pe-3 sm:pe-4">{control}</div> : null}
    </div>
  );
}

/** After Disconnect: what was done here, and the steps left at the platform. */
function DisconnectedPanel(props: { readonly result: ChannelDisconnected; readonly surface: ChannelSurface; readonly onDone: () => void }) {
  return (
    <div className="grid gap-2 px-3 py-3 enter-rise sm:px-4" data-surface={props.surface} data-testid="channels-disconnect-steps">
      <p className="text-sm font-medium text-foreground">{disconnectedText(props.result.revoked, props.surface)}</p>
      {props.result.steps.length > 0 ? (
        <>
          <p className="text-xs text-muted-foreground">To finish at {SURFACE_NAMES[props.surface]}:</p>
          <ol className="grid list-decimal gap-1 ps-5 text-xs text-foreground">
            {props.result.steps.map((step) => (
              <li data-testid="channels-disconnect-step" key={step}>
                {step}
              </li>
            ))}
          </ol>
        </>
      ) : null}
      <Button className={cn(SECONDARY, "justify-self-start")} onClick={props.onDone} size="xs" variant="ghost">
        Done
      </Button>
    </div>
  );
}

const whatsappLine = (reason: string | null) => (reason === null || reason === "" ? WHATSAPP_LINE : reason.startsWith("Not available") ? reason : `Not available. ${reason}`);

export function ChannelsSettings() {
  const channels = useChannels();
  const view = slackOf(channels);
  const telegram = telegramOf(channels);
  const phone = useIsPhoneCredential();
  const { mode } = useShell();
  const navigate = useNavigate();
  // The detail, or one of its folds (`#slack-messages`, `#slack-pairing`; Telegram's the same).
  const detail = [useTargeted("slack"), useTargeted("slack-messages"), useTargeted("slack-pairing")].some(Boolean);
  const telegramDetail = [useTargeted("telegram"), useTargeted("telegram-messages"), useTargeted("telegram-pairing")].some(Boolean);
  const [telegramSheet, setTelegramSheet] = useState<{ readonly open: boolean; readonly session: number; readonly startAt: TelegramConnectStep }>({ open: false, session: 0, startAt: 0 });
  const openTelegram = (startAt: TelegramConnectStep) => setTelegramSheet((current) => ({ open: true, session: current.session + 1, startAt }));
  const closeTelegram = () => setTelegramSheet((current) => ({ ...current, open: false }));
  // Keyed: the sheet stays the same one when the page under it turns from the list into the channel's
  // own (its token was just saved), so it goes on to pairing instead of starting over.
  const telegramConnectSheet = <TelegramConnectSheet key="telegram-connect" onClose={closeTelegram} onDone={closeTelegram} open={telegramSheet.open} phone={mode === "phone"} session={telegramSheet.session} startAt={telegramSheet.startAt} />;
  const [sheet, setSheet] = useState<{ readonly open: boolean; readonly session: number; readonly startAt: ConnectStep }>({ open: false, session: 0, startAt: 0 });
  const [disconnected, setDisconnected] = useState<{ readonly surface: ChannelSurface; readonly result: ChannelDisconnected } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const openSheet = (startAt: ConnectStep) => setSheet((current) => ({ open: true, session: current.session + 1, startAt }));
  const closeSheet = () => setSheet((current) => ({ ...current, open: false }));
  const connectSheet = <ConnectSheet onClose={closeSheet} onDone={closeSheet} open={sheet.open} phone={mode === "phone"} session={sheet.session} startAt={sheet.startAt} />;

  if (channels.status === "no-control") {
    return (
      <Section id="channels" title="Channels">
        <Row description={NEEDS_CONTROLS} title="Not on this browser" />
      </Section>
    );
  }
  if (detail && view?.connected) {
    return (
      <>
        <SlackDetail
          onDisconnected={(result) => {
            setDisconnected({ surface: "slack", result });
            void navigate({ to: "/settings", hash: "channels", replace: true });
          }}
          compact={mode === "phone"}
          onPairAgain={() => openSheet(2)}
          phone={phone}
          view={view}
        />
        {connectSheet}
      </>
    );
  }
  if (telegramDetail && telegram?.connected) {
    return (
      <>
        <TelegramDetail
          onDisconnected={(result) => {
            setDisconnected({ surface: "telegram", result });
            void navigate({ to: "/settings", hash: "channels", replace: true });
          }}
          compact={mode === "phone"}
          onPairAgain={() => openTelegram(1)}
          phone={phone}
          view={telegram}
        />
        {telegramConnectSheet}
      </>
    );
  }
  const unavailable = channels.status === "unsupported" || (channels.status === "error" && channels.list === null);
  return (
    <>
      <Section id="channels" title="Channels">
        <div className="grid" data-testid="channels-section">
          {disconnected ? <DisconnectedPanel onDone={() => setDisconnected(null)} result={disconnected.result} surface={disconnected.surface} /> : null}
          {unavailable ? (
            <Row description={channels.error ?? "Can't read channels right now."} title="Slack" />
          ) : (
            <SlackRow onConnect={openSheet} onError={setError} phone={phone} view={view} />
          )}
          {unavailable ? null : telegram === null && channels.status === "ready" ? (
            // A launcher before Telegram (M1) lists Slack alone.
            <DimRow icon={SendIcon} line="Update OpenBots to connect Telegram." testId="channels-row-telegram" title="Telegram" />
          ) : (
            <TelegramRow onConnect={openTelegram} onError={setError} phone={phone} view={telegram} />
          )}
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
      {telegramConnectSheet}
    </>
  );
}
