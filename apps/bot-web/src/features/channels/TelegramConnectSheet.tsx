/**
 * Connect Telegram (docs/hld/channels.md §2.2, §5.1): 1. make a bot with @BotFather, paste its
 * token, pick the Bot, tick the transit box; 2. pair: "Open in Telegram" sends "/start <code>" in
 * one tap (on a computer, a QR of that link beside the code for the phone's camera; or send
 * /start, then the six digits), then confirm the account it came from. The shell, the Bot picker
 * and the pairing step are Slack's too (ConnectShell.tsx).
 */
import type { TelegramView } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Checkbox } from "@open-bots/bot-ui/components/checkbox";
import { Input } from "@open-bots/bot-ui/components/input";
import { QRCodeSvg } from "@open-bots/bot-ui/components/qr-code";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { ExternalLinkIcon } from "lucide-react";
import { useId } from "react";

import { launcherControlClient } from "../../connection/control";
import { useBotDirectory } from "../../lib/bots";
import { PHONE_INPUT, PHONE_TAP } from "../connection/ui";
import { BotPicker, ConnectFrame, ConnectSheetShell, defaultBotPick, DoneButton, DoneStep, Field, PairLater, PairStep, usePairingFlow, useSessionState, type PairWords } from "./ConnectShell";
import { BOTFATHER_STEPS, channelErrorText, PHOTOS_LINE, TELEGRAM_TRANSIT_LINE, telegramPairQuestion } from "./copy";
import { setChannelView, telegramOf, useChannels } from "./store";

export type TelegramConnectStep = 0 | 1 | 2;
const STEPS = ["Make the bot", "Pair"] as const;
const LINES: Readonly<Record<TelegramConnectStep, string>> = {
  0: "Make a Telegram bot for your chat with a Bot. Telegram never needs to reach your computer.",
  1: "Prove it's your Telegram account: send the code to your bot.",
  2: "From now on the bot answers only you.",
};
export const BOTFATHER_URL = "https://t.me/BotFather";
const DONE_LINE = "Send your Bot a message in Telegram. It shows it's typing while it works, then replies. Anything that needs you is answered here, in the app.";

/** "@name_bot", or "your bot" before the token is saved. */
const botHandle = (view: TelegramView | null) => (view?.tokens?.username ? view.tokens.username : "your bot");

/** The pairing step's words, with the bot's @name. */
const pairWords = (handle: string): PairWords => ({
  question: telegramPairQuestion,
  candidateLine: "Someone sent the code from this Telegram account. Confirm only if it's you.",
  earlier: `You made a code earlier. Send it to ${handle} if you still have it, or get a new one.`,
  fresh: `Get a code to send to ${handle}.`,
  send: `Send this code to ${handle} in Telegram`,
});

/** Step 1: BotFather's steps, the token (write-only), the Bot, the transit box. */
function BotStep(props: {
  readonly view: TelegramView | null;
  readonly botToken: string;
  readonly botId: string | null;
  readonly transit: boolean;
  readonly error: string | null;
  readonly onChange: (patch: { readonly botToken?: string; readonly botId?: string; readonly transit?: boolean }) => void;
}) {
  const saved = props.view?.tokens ?? null;
  const transitId = useId();
  return (
    <div className="grid min-w-0 gap-4">
      <div className="grid min-w-0 gap-2">
        <ol className="grid list-decimal gap-1 ps-5 text-[13px] text-foreground max-md:text-[15px]" data-testid="channels-botfather-steps">
          {BOTFATHER_STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <Button className={cn("justify-self-start max-md:w-full", PHONE_TAP)} data-testid="channels-open-botfather" render={<a href={BOTFATHER_URL} rel="noopener noreferrer" target="_blank" />} size="sm" variant="outline">
          Open @BotFather
          <ExternalLinkIcon />
        </Button>
      </div>
      <Field hint={saved ? `Saved: ${saved.bot}${saved.username ? ` for ${saved.username}` : ""}. Paste a new one to replace it.` : "OpenBots checks it with Telegram and keeps it only on this computer."} label="Bot token">
        {(id) => (
          <Input
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            className={PHONE_INPUT}
            data-testid="channels-telegram-token"
            font="mono"
            id={id}
            onChange={(event) => props.onChange({ botToken: event.currentTarget.value })}
            placeholder={saved?.bot ?? "123456789:AA…"}
            spellCheck={false}
            type="password"
            value={props.botToken}
          />
        )}
      </Field>
      <BotPicker botId={props.botId} hint="Your Telegram chat talks to this Bot, in a chat of its own named Telegram." label="The Bot this chat talks to" onChange={(botId) => props.onChange({ botId })} testId="channels-telegram-bot-picker" />
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border-soft bg-surface px-3 py-3 max-md:min-h-11" htmlFor={transitId}>
        <Checkbox checked={props.transit} className="mt-0.5" data-testid="channels-telegram-transit" id={transitId} onCheckedChange={(checked) => props.onChange({ transit: checked === true })} />
        <span className="text-[13px] leading-snug text-foreground max-md:text-[15px]">{TELEGRAM_TRANSIT_LINE}</span>
      </label>
      {props.error ? (
        <p className="text-xs text-destructive-foreground" data-testid="channels-tokens-error" role="alert">
          {props.error}
        </p>
      ) : null}
    </div>
  );
}

/** "Open in Telegram" to a link: the code's (sends "/start <code>"), or the bot's chat. */
function OpenInTelegram(props: { readonly href: string }) {
  return (
    <Button className={cn("max-md:w-full", PHONE_TAP)} data-testid="channels-pair-open-telegram" render={<a href={props.href} rel="noopener noreferrer" target="_blank" />} size="sm">
      Open in Telegram
      <ExternalLinkIcon />
    </Button>
  );
}

/** On a computer: the code's link as a QR, for the phone's camera (Telegram is usually on the phone). */
function StartLinkQr(props: { readonly link: string }) {
  return (
    <div className="grid justify-items-center gap-1.5 max-md:hidden" data-testid="channels-pair-qr">
      <div className="rounded-xl border border-border-soft bg-white p-2">
        <QRCodeSvg level="M" marginSize={2} size={144} title="QR code that opens your bot in Telegram with the code" value={props.link} />
      </div>
      <p className="text-xs text-faint">Or scan it with your phone</p>
    </div>
  );
}

function TelegramPairStep(props: { readonly flow: Flow; readonly view: TelegramView | null; readonly phone: boolean }) {
  const { flow, view } = props;
  const handle = botHandle(view);
  const link = flow.code?.startLink ?? null;
  return (
    <PairStep
      beside={link && !props.phone ? <StartLinkQr link={link} /> : undefined}
      busy={flow.busy}
      code={flow.code}
      earlierAction={view?.startLink ? <OpenInTelegram href={view.startLink} /> : undefined}
      error={flow.error}
      idle={flow.idle}
      onConfirm={(id) => void flow.confirm(id)}
      onNewCode={() => void flow.newCode()}
      onNotMe={() => void flow.notMe()}
      pairing={view?.pairing ?? null}
      waiting={
        <>
          {link ? <OpenInTelegram href={link} /> : null}
          <p className="max-w-xs text-xs text-muted-foreground/80" data-testid="channels-pair-fallback">
            {`${link ? "or send" : "Send"} /start, then the code, to ${handle}. Waiting for it…`}
          </p>
          <p className="max-w-xs text-xs text-muted-foreground/80" data-testid="channels-pair-photos">
            {PHOTOS_LINE}
          </p>
        </>
      }
      words={pairWords(handle)}
    />
  );
}

/** The flow's state and actions; the layouts below only place them. */
function useTelegramFlow(session: number, startAt: TelegramConnectStep, view: TelegramView | null, viewKnown: boolean, open: boolean) {
  const directory = useBotDirectory();
  const [step, setStep] = useSessionState<TelegramConnectStep>(session, startAt);
  const [botToken, setBotToken] = useSessionState(session, "");
  // A deleted Bot is never the pick (its slug isn't in the list).
  const [botId, setBotId] = useSessionState<string | null>(session, view?.bot && !view.bot.gone ? view.bot.botId : null);
  const [transit, setTransit] = useSessionState(session, view?.transitAccepted ?? false);
  const pair = usePairingFlow("telegram", session, view, viewKnown, open, step === 1, () => setStep(2));
  const { setBusy, setError } = pair;
  // The primary Bot (or the only one) is the default pick.
  const pickedBot = botId ?? defaultBotPick(directory.records);

  const saveToken = async () => {
    const client = launcherControlClient();
    if (client === null) return;
    setBusy(true);
    setError(null);
    if (botToken.trim() !== "" || !view?.connected) {
      const saved = await client.channels.saveTokens("telegram", { botToken: botToken.trim() });
      if (!saved.ok) {
        setBusy(false);
        return setError(channelErrorText(saved, "telegram"));
      }
      setChannelView(saved.value);
    }
    const updated = await client.channels.update("telegram", { botId: pickedBot, transitAccepted: true });
    setBusy(false);
    if (!updated.ok) return setError(channelErrorText(updated, "telegram"));
    setChannelView(updated.value);
    setBotToken("");
    setStep(1);
  };
  return {
    ...pair,
    step,
    bot: { botToken, botId: pickedBot, transit },
    onBot: (patch: { readonly botToken?: string; readonly botId?: string; readonly transit?: boolean }) => {
      if (patch.botToken !== undefined) setBotToken(patch.botToken);
      if (patch.botId !== undefined) setBotId(patch.botId);
      if (patch.transit !== undefined) setTransit(patch.transit);
      setError(null);
    },
    botReady: (view?.connected === true || botToken.trim() !== "") && transit && pickedBot !== null,
    saveToken,
  };
}

type Flow = ReturnType<typeof useTelegramFlow>;

function StepActions(props: { readonly flow: Flow; readonly view: TelegramView | null; readonly onClose: () => void; readonly onDone: () => void }) {
  const { flow } = props;
  if (flow.step === 0)
    return (
      <>
        <Button className={PHONE_TAP} onClick={props.onClose} variant="ghost">
          Cancel
        </Button>
        <Button className={PHONE_TAP} data-testid="channels-save-tokens" disabled={!flow.botReady || flow.busy} onClick={() => void flow.saveToken()}>
          {flow.busy ? <Spinner className="size-4" /> : null}
          {flow.busy ? "Checking with Telegram…" : "Save and pair"}
        </Button>
      </>
    );
  if (flow.step === 1) return <PairLater onClose={props.onClose} paired={props.view?.principal != null} />;
  return <DoneButton onDone={props.onDone} />;
}

function TelegramFlow(props: { readonly flow: Flow; readonly view: TelegramView | null; readonly phone: boolean; readonly onClose: () => void; readonly onDone: () => void }) {
  const { flow, view } = props;
  const body = flow.step === 0 ? <BotStep {...flow.bot} error={flow.error} onChange={flow.onBot} view={view} /> : flow.step === 1 ? <TelegramPairStep flow={flow} phone={props.phone} view={view} /> : <DoneStep line={DONE_LINE} />;
  return (
    <ConnectFrame
      actions={<StepActions flow={flow} onClose={props.onClose} onDone={props.onDone} view={view} />}
      body={body}
      line={LINES[flow.step]}
      phone={props.phone}
      step={flow.step}
      steps={STEPS}
      surface="telegram"
      title={flow.step === 2 ? "Telegram is connected" : "Connect Telegram"}
    />
  );
}

/** Where a half-done Telegram setup picks up: no token, no Bot or no transit OK → the bot step; else → pair. */
export function telegramResumeStep(view: TelegramView | null): TelegramConnectStep {
  if (view === null || !view.connected || view.bot === null || !view.transitAccepted) return 0;
  return 1;
}

/**
 * The Telegram connect sheet. `session` changes on every open, so each opening starts fresh. The
 * flow's state is held here, above the Dialog/Drawer switch: crossing md keeps the step (QA M2 P3-6).
 */
export function TelegramConnectSheet(props: { readonly open: boolean; readonly session: number; readonly startAt: TelegramConnectStep; readonly phone: boolean; readonly onClose: () => void; readonly onDone: () => void }) {
  // While open, every 2 s: the pairing step watches for the code.
  const channels = useChannels(props.open ? 2_000 : null);
  const view = telegramOf(channels);
  const flow = useTelegramFlow(props.session, props.startAt, view, channels.status !== "loading", props.open);
  return (
    <ConnectSheetShell onClose={props.onClose} open={props.open} phone={props.phone}>
      <TelegramFlow flow={flow} onClose={props.onClose} onDone={props.onDone} phone={props.phone} view={view} />
    </ConnectSheetShell>
  );
}
