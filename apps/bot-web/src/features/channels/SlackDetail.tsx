/**
 * Settings › Channels › Slack (docs/hld/channels.md §5.1, §3.4–3.7): the bound Bot, the session
 * (Continue from the computer) and its limits in words, notifications here and their privacy, the
 * AI-generated line, a test message, Pause, Pair again, Disconnect (then the steps left at
 * Slack), the token fingerprints and the connection in plain words. Rows as Settings' own.
 */
import type { ChannelDisconnected, ChannelHeld, ChannelHeldChoice, ChannelPatch, ChannelPrivacy, SlackView } from "@open-bots/bot-kit/control";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@open-bots/bot-ui/components/alert-dialog";
import { Button } from "@open-bots/bot-ui/components/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { SettingsSection } from "@open-bots/bot-ui/components/settingsLayout";
import { useState, type ReactNode } from "react";

import { launcherControlClient } from "../../connection/control";
import { useBotDirectory } from "../../lib/bots";
import { PHONE_SELECT, PHONE_TAP } from "../connection/ui";
import { Row, SwitchRow } from "../settings/rows";
import { channelErrorText, continuedText, durationText, gatewayText, IDLE_CHOICES, MAX_CHOICES, PRIVACY_TITLES, sessionLimitsText, sessionText } from "./copy";
import { HeldChoices, HeldList } from "./HeldMessages";
import { refreshChannels, setSlackView } from "./store";

const PRIVACY_LINES: Readonly<Record<ChannelPrivacy, string>> = {
  "title-only": "Which Bot needs you, nothing of what it's doing.",
  summary: "A one-line summary of what the Bot asks.",
  full: "The whole notification, as your phone gets it.",
};

const pairedDay = (iso: string) => {
  const at = Date.parse(iso);
  return Number.isFinite(at) ? new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : null;
};

function Choice<T extends string>(props: { readonly label: string; readonly value: T; readonly choices: ReadonlyArray<readonly [T, string]>; readonly disabled?: boolean; readonly onChange: (value: T) => void; readonly testId: string; readonly className?: string }) {
  return (
    <Select disabled={props.disabled} onValueChange={(value) => (typeof value === "string" ? props.onChange(value as T) : undefined)} value={props.value}>
      <SelectTrigger aria-label={props.label} className={cn("w-40", PHONE_SELECT, props.className)} data-testid={props.testId} size="sm">
        <SelectValue>{(value: string) => props.choices.find(([key]) => key === value)?.[1] ?? value}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {props.choices.map(([key, label]) => (
          <SelectItem key={key} value={key}>
            {label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** The limits as two picks: idle (never above the max) and the max ("Never" only in the full profile). */
function LimitsControl(props: { readonly view: SlackView; readonly disabled: boolean; readonly save: (patch: ChannelPatch) => void }) {
  const limits = props.view.session.limits;
  const withCurrent = (choices: ReadonlyArray<number>, current: number) => (choices.includes(current) ? choices : [...choices, current].toSorted((a, b) => a - b));
  const idle = withCurrent(IDLE_CHOICES, limits.idleMs).filter((ms) => limits.never || ms <= limits.maxMs || ms === limits.idleMs);
  const max: ReadonlyArray<readonly [string, string]> = [
    ...withCurrent(MAX_CHOICES, limits.maxMs).map((ms) => [String(ms), `every ${durationText(ms)}`] as const),
    ...(props.view.profile === "full" ? [["never", "never"] as const] : []),
  ];
  return (
    <div className="flex flex-wrap items-center gap-2 max-sm:grid max-sm:w-full max-sm:grid-cols-2">
      <Choice
        choices={idle.map((ms) => [String(ms), `${durationText(ms)} idle`] as const)}
        className="w-32 max-sm:w-full"
        disabled={props.disabled || limits.never}
        label="Ask again after idle"
        onChange={(value) => props.save({ session: { idleMs: Number(value) } })}
        testId="channels-idle"
        value={String(limits.idleMs)}
      />
      <Choice
        choices={max}
        className="w-36 max-sm:w-full"
        disabled={props.disabled}
        label="And at most"
        onChange={(value) => {
          if (value === "never") return props.save({ session: { never: true } });
          const maxMs = Number(value);
          props.save({ session: { maxMs, never: false, ...(limits.idleMs > maxMs ? { idleMs: maxMs } : {}) } });
        }}
        testId="channels-max"
        value={limits.never ? "never" : String(limits.maxMs)}
      />
    </div>
  );
}

function DisconnectRow(props: { readonly disabled: boolean; readonly onDisconnected: (result: ChannelDisconnected) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const disconnect = async () => {
    const client = launcherControlClient();
    if (client === null) return;
    setBusy(true);
    setError(null);
    const result = await client.channels.disconnect("slack");
    setBusy(false);
    if (!result.ok) return setError(channelErrorText(result));
    setOpen(false);
    void refreshChannels();
    props.onDisconnected(result.value);
  };
  return (
    <>
      <Row
        control={
          <Button className={PHONE_TAP} data-testid="channels-disconnect" disabled={props.disabled} onClick={() => setOpen(true)} size="xs" variant="destructive-outline">
            Disconnect
          </Button>
        }
        description="Deletes the tokens, the pairing and the waiting messages on this computer, and revokes the bot token with Slack."
        title="Disconnect"
      />
      <AlertDialog onOpenChange={setOpen} open={open}>
        <AlertDialogPopup data-testid="channels-disconnect-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect Slack?</AlertDialogTitle>
            <AlertDialogDescription>Your Bot stops answering in Slack. Its Slack chat stays in the app. To use Slack again you paste new tokens and pair again.</AlertDialogDescription>
            {error ? (
              <p className="text-sm text-destructive-foreground" role="alert">
                {error}
              </p>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button className={PHONE_TAP} variant="ghost" />}>Keep it</AlertDialogClose>
            <Button className={PHONE_TAP} data-testid="channels-disconnect-confirm" disabled={busy} onClick={() => void disconnect()} variant="destructive">
              Disconnect
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

/** Settings' Section (rows.tsx) with a title that may hold the way back. */
function DetailSection(props: { readonly id: string; readonly title: ReactNode; readonly children: ReactNode }) {
  return (
    <SettingsSection className="min-w-0 scroll-mt-4 outline-none" data-settings-section="" data-testid={`settings-${props.id}`} id={props.id} title={props.title}>
      {props.children}
    </SettingsSection>
  );
}

export function SlackDetail(props: { readonly view: SlackView; readonly phone: boolean; readonly onPairAgain: () => void; readonly onDisconnected: (result: ChannelDisconnected) => void }) {
  const { view, phone } = props;
  const directory = useBotDirectory();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ readonly text: string; readonly tone: "ok" | "warn" } | null>(null);
  const locked = view.profile === "locked-down";
  const call = async <A,>(run: () => Promise<{ readonly ok: true; readonly value: A } | ({ readonly ok: false } & Parameters<typeof channelErrorText>[0])>, done: (value: A) => string | null) => {
    setBusy(true);
    const result = await run();
    setBusy(false);
    if (!result.ok) return setNote({ text: channelErrorText(result), tone: "warn" });
    const text = done(result.value);
    setNote(text === null ? null : { text, tone: "ok" });
  };
  const client = launcherControlClient();
  const save = (patch: ChannelPatch) =>
    client &&
    void call(
      () => client.channels.update("slack", patch),
      (next) => {
        setSlackView(next);
        return null;
      },
    );
  // Continue reads what waited first: with nothing, it arms at once; else the dialog lists them.
  const [held, setHeld] = useState<ChannelHeld["messages"] | null>(null);
  const [choosing, setChoosing] = useState<ChannelHeldChoice | "continue" | null>(null);
  const arm = async (choice: ChannelHeldChoice | null) => {
    if (client === null) return;
    setChoosing(choice ?? "continue");
    const result = await client.channels.arm("slack", undefined, choice ?? undefined);
    setChoosing(null);
    // More came in since the list was read: list them again.
    if (!result.ok && result.code === "held_choice_required") return void startContinue();
    setHeld(null);
    if (!result.ok) return setNote({ text: channelErrorText(result), tone: "warn" });
    setNote({ text: continuedText(result.value), tone: "ok" });
    void refreshChannels();
  };
  const startContinue = async () => {
    if (client === null) return;
    setBusy(true);
    const result = await client.channels.held("slack");
    setBusy(false);
    // An older launcher has no list: Continue as before.
    if (!result.ok && result.status !== 404) return setNote({ text: channelErrorText(result), tone: "warn" });
    const messages = result.ok ? result.value.messages : [];
    if (messages.length === 0) return void arm(null);
    setHeld(messages);
  };
  const bots = directory.records.map((record) => [record.slug, record.spec?.name ?? record.slug] as const);
  const boundBot = view.bot === null ? [] : bots.some(([slug]) => slug === view.bot?.botId) ? [] : [[view.bot.botId, view.bot.name] as const];
  const principal = view.principal;
  const counts = [view.counts.repliedToday > 0 ? `${view.counts.repliedToday} ${view.counts.repliedToday === 1 ? "reply" : "replies"} today` : null, view.counts.dropped > 0 ? `ignored ${view.counts.dropped} from someone else` : null].filter(Boolean);
  const disabled = busy || phone;
  const line = (children: ReactNode) => <span className="block">{children}</span>;
  return (
    <div className="grid min-w-0 gap-8" data-testid="channels-detail">
      <DetailSection
        id="slack"
        title={
          <>
            <Link className="rounded-md text-foreground/70 underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring max-md:inline-flex max-md:min-h-11 max-md:items-center" data-testid="channels-back" hash="channels" to="/settings">
              Channels
            </Link>
            <span aria-hidden="true" className="text-faint">/</span>
            Slack
          </>
        }
      >
          {view.gateway.state === "stood-down" ? (
            <Row
              control={
                phone ? null : (
                  <Button className={PHONE_TAP} data-testid="channels-takeover" disabled={busy} onClick={() => client && void call(() => client.channels.takeover("slack"), (next) => (setSlackView(next), "This computer is connected now."))} size="xs" variant="outline">
                    Use this computer
                  </Button>
                )
              }
              description={gatewayText(view.gateway)}
              testId="channels-gateway"
              title="Another OpenBots is connected"
            />
          ) : (
            <SwitchRow
              checked={view.enabled}
              description={view.enabled ? gatewayText(view.gateway) : "Paused: the connection is closed and the tokens are kept."}
              disabled={disabled}
              onCheckedChange={(enabled) => save({ enabled })}
              testId="channels-enabled"
              title="On"
            />
          )}
          <Row
            control={
              <Choice
                choices={[...bots, ...boundBot]}
                disabled={disabled || bots.length === 0}
                label="The Bot this DM talks to"
                onChange={(botId) => save({ botId })}
                testId="channels-detail-bot"
                value={view.bot?.botId ?? ""}
              />
            }
            description="Your DM talks to this Bot, in its chat named Slack."
            title="Bot"
          />
          <Row
            control={
              view.session.armed ? null : (
                <Button className={PHONE_TAP} data-testid="channels-continue" disabled={disabled} onClick={() => void startContinue()} size="xs">
                  Continue
                </Button>
              )
            }
            description={
              <>
                {line(sessionText(view.session, view.enabled))}
                {phone && !view.session.armed ? line("On a phone, tap the link your Bot sent in Slack.") : null}
              </>
            }
            testId="channels-session"
            title="Session"
          />
          <Row
            control={<LimitsControl disabled={disabled} save={save} view={view} />}
            description={sessionLimitsText(view.session.limits)}
            testId="channels-limits"
            title="Ask again"
          />
      </DetailSection>
      <DetailSection id="slack-messages" title="In Slack">
          <SwitchRow
            checked={view.notify.all}
            description="Slack always hears when a message you sent there needs you. On: every notification goes there too."
            disabled={disabled}
            onCheckedChange={(all) => save({ notify: { all } })}
            testId="channels-notify-all"
            title="Also send my notifications here"
          />
          <Row
            control={
              <Choice
                choices={(Object.keys(PRIVACY_TITLES) as ReadonlyArray<ChannelPrivacy>).map((key) => [key, PRIVACY_TITLES[key]] as const)}
                disabled={disabled}
                label="What notifications in Slack show"
                onChange={(privacy) => save({ notify: { privacy } })}
                testId="channels-privacy"
                value={view.notify.privacy}
              />
            }
            description={PRIVACY_LINES[view.notify.privacy]}
            title="What they show"
          />
          <SwitchRow
            checked={locked || view.disclaimer}
            description={locked ? "Always on in a workspace-approved app: gated workspaces ask for it." : `"AI-generated by ${view.bot?.name ?? "your Bot"} · OpenBots" under each reply.`}
            disabled={disabled || locked}
            onCheckedChange={(disclaimer) => save({ disclaimer })}
            testId="channels-disclaimer"
            title="AI-generated line"
          />
          <Row
            control={
              <Button className={PHONE_TAP} data-testid="channels-test" disabled={disabled || !view.enabled} onClick={() => client && void call(() => client.channels.test("slack"), () => "Sent. Look in your DM with the app.")} size="xs" variant="outline">
                Send a test
              </Button>
            }
            description="A short message from your Bot in your DM."
            title="Test message"
          />
      </DetailSection>
      <DetailSection id="slack-pairing" title="Pairing">
          <Row
            control={
              phone ? null : (
                <Button className={PHONE_TAP} data-testid="channels-pair-again" disabled={busy} onClick={props.onPairAgain} size="xs" variant="outline">
                  {principal ? "Pair again" : "Pair"}
                </Button>
              )
            }
            description={
              principal
                ? [`${principal.userId}${principal.teamName ? ` in ${principal.teamName}` : ""}`, pairedDay(principal.pairedAt) ? `since ${pairedDay(principal.pairedAt)}` : null, ...counts].filter(Boolean).join(" · ")
                : "Not paired yet: nobody can talk to your Bot in Slack."
            }
            testId="channels-paired"
            title="Paired with"
          />
          <Row
            description={
              view.tokens ? (
                <span className="font-mono text-[11.5px]" data-testid="channels-fingerprints">
                  {[view.tokens.app, view.tokens.bot, view.tokens.teamName].filter(Boolean).join(" · ")}
                </span>
              ) : (
                "None saved."
              )
            }
            title="Tokens"
          />
          {view.problems.map((problem) => (
            <p className="px-3 py-2 text-xs text-warning-foreground sm:px-4" data-testid="channels-problem" key={problem}>
              {problem}
            </p>
          ))}
          {phone ? null : <DisconnectRow disabled={busy} onDisconnected={props.onDisconnected} />}
          {note ? (
            <p className={cn("px-3 py-2.5 text-xs sm:px-4", note.tone === "warn" ? "text-destructive-foreground" : "text-muted-foreground")} data-testid="channels-note" role="status">
              {note.text}
            </p>
          ) : phone ? (
            <p className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4">Change these on your computer.</p>
          ) : null}
      </DetailSection>
      <AlertDialog onOpenChange={(open) => (open || choosing !== null ? undefined : setHeld(null))} open={held !== null}>
        <AlertDialogPopup data-testid="channels-held-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Continue your Slack chat</AlertDialogTitle>
            <AlertDialogDescription render={<div />}>{held ? <HeldList messages={held} /> : null}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose disabled={choosing !== null} render={<Button className={PHONE_TAP} variant="ghost" />}>
              Not now
            </AlertDialogClose>
            <HeldChoices busy={choosing} count={held?.length ?? 0} onChoose={(choice) => void arm(choice)} />
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}
