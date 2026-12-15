/**
 * Settings › Channels › Slack or Telegram (docs/hld/channels.md §5.1, §2.4, §3.4–3.7): one detail,
 * the surface a prop. The bound Bot (or that it was deleted), the Bots the owner can switch to there,
 * Telegram's files switch, the session (Continue from the computer, the held messages listed first)
 * and its limits in words; folded: notifications there and their privacy, the AI-generated line, a
 * test message; the pairing and the tokens, Pair again, Disconnect (then the steps left at the
 * platform). Slack adds the workspace-mismatch row and keeps the AI-generated line locked on in the
 * workspace-approved profile. Rows as Settings' own.
 */
import type { ChannelDisconnected, ChannelHeld, ChannelHeldChoice, ChannelPatch, ChannelPrivacy, ChannelSurface, ChannelView } from "@open-bots/bot-kit/control";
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
import { FoldedSettingsSection } from "@open-bots/bot-ui/components/FoldedSettingsSection";
import { SettingsSection } from "@open-bots/bot-ui/components/settingsLayout";
import { useState, type ReactNode } from "react";

import { launcherControlClient } from "../../connection/control";
import { useBotDirectory } from "../../lib/bots";
import { PHONE_SELECT, PHONE_TAP } from "../connection/ui";
import { PILL, Row, SwitchRow, useTargeted } from "../settings/rows";
import { botGoneText, channelErrorText, continuedText, continueTitle, durationText, filesLine, filesTitle, gatewayText, IDLE_CHOICES, MAX_CHOICES, PHOTOS_LINE, PRIVACY_TITLES, sessionLimitsText, sessionText, slackInSlackSummary, slackPairingSummary, stoodDownTitle, SURFACE_NAMES, telegramPairingSummary, workspaceMismatchText } from "./copy";
import { HeldChoices, HeldList } from "./HeldMessages";
import { ReachableRow } from "./ReachableBots";
import { refreshChannels, setChannelView } from "./store";

import { appLocale } from "@open-bots/bot-kit/locale";
export const PRIVACY_LINES: Readonly<Record<ChannelPrivacy, string>> = {
  "title-only": "Which Bot needs you, nothing of what it's doing.",
  summary: "A one-line summary of what the Bot asks.",
  full: "The whole notification, as your phone gets it.",
};

export const pairedDay = (iso: string) => {
  const at = Date.parse(iso);
  return Number.isFinite(at) ? new Date(at).toLocaleDateString(appLocale(), { month: "short", day: "numeric" }) : null;
};

/** What differs between the surfaces' details, in words. */
const WORDS: Readonly<Record<ChannelSurface, { readonly place: string; readonly paused: string; readonly disconnect: string; readonly disconnectDialog: string; readonly test: string; readonly sent: string; readonly tokens: string; readonly unpaired: string }>> = {
  slack: {
    place: "DM",
    paused: "Paused: the connection is closed and the tokens are kept.",
    disconnect: "Deletes the tokens, the pairing and the waiting messages on this computer, and revokes the bot token with Slack.",
    disconnectDialog: "Your Bot stops answering in Slack. Its Slack chat stays in the app. To use Slack again you paste new tokens and pair again.",
    test: "A short message from your Bot in your DM.",
    sent: "Sent. Look in your DM with the app.",
    tokens: "Tokens",
    unpaired: "Not paired yet: nobody can talk to your Bot in Slack.",
  },
  telegram: {
    place: "chat",
    paused: "Paused: the connection is closed and the token is kept.",
    disconnect: "Deletes the bot token, the pairing and the waiting messages on this computer. Revoke the token at @BotFather to finish.",
    disconnectDialog: "Your Bot stops answering in Telegram. Its Telegram chat stays in the app. To use Telegram again you paste a bot token and pair again.",
    test: "A short message from your Bot in your Telegram chat.",
    sent: "Sent. Look in your chat with the bot.",
    tokens: "Bot token",
    unpaired: "Not paired yet: nobody can talk to your Bot in Telegram.",
  },
};

export function Choice<T extends string>(props: { readonly label: string; readonly value: T; readonly choices: ReadonlyArray<readonly [T, string]>; readonly disabled?: boolean; readonly onChange: (value: T) => void; readonly testId: string; readonly className?: string; readonly placeholder?: string }) {
  return (
    <Select disabled={props.disabled} onValueChange={(value) => (typeof value === "string" ? props.onChange(value as T) : undefined)} value={props.value}>
      <SelectTrigger aria-label={props.label} className={cn("w-40", PHONE_SELECT, props.className)} data-testid={props.testId} size="sm">
        <SelectValue>{(value: string) => props.choices.find(([key]) => key === value)?.[1] ?? (value === "" ? (props.placeholder ?? "") : value)}</SelectValue>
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
export function LimitsControl(props: { readonly view: ChannelView; readonly disabled: boolean; readonly save: (patch: ChannelPatch) => void }) {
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

function DisconnectRow(props: { readonly surface: ChannelSurface; readonly disabled: boolean; readonly onDisconnected: (result: ChannelDisconnected) => void }) {
  const words = WORDS[props.surface];
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const disconnect = async () => {
    const client = launcherControlClient();
    if (client === null) return;
    setBusy(true);
    setError(null);
    const result = await client.channels.disconnect(props.surface);
    setBusy(false);
    if (!result.ok) return setError(channelErrorText(result, props.surface));
    setOpen(false);
    void refreshChannels();
    props.onDisconnected(result.value);
  };
  return (
    <>
      <Row
        control={
          <Button className={PILL} data-testid="channels-disconnect" disabled={props.disabled} onClick={() => setOpen(true)} size="xs" variant="destructive">
            Disconnect
          </Button>
        }
        description={words.disconnect}
        title="Disconnect"
      />
      <AlertDialog onOpenChange={setOpen} open={open}>
        <AlertDialogPopup data-testid="channels-disconnect-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {SURFACE_NAMES[props.surface]}?</AlertDialogTitle>
            <AlertDialogDescription>{words.disconnectDialog}</AlertDialogDescription>
            {error ? (
              <p className="text-sm text-destructive-foreground" role="alert">
                {error}
              </p>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button className={PHONE_TAP} variant="ghost" />}>Keep it</AlertDialogClose>
            <Button className={PILL} data-testid="channels-disconnect-confirm" disabled={busy} onClick={() => void disconnect()} variant="destructive">
              Disconnect
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

/** Settings' Section (rows.tsx) with a title that may hold the way back, and a header action. */
export function DetailSection(props: { readonly id: string; readonly title: ReactNode; readonly action?: ReactNode; readonly children: ReactNode }) {
  return (
    <SettingsSection className="min-w-0 scroll-mt-4 outline-none" data-settings-section="" data-testid={`settings-${props.id}`} headerAction={props.action} id={props.id} title={props.title}>
      {props.children}
    </SettingsSection>
  );
}

/**
 * `phone`: a phone's credential (it reads and continues, nothing else); `compact`: the phone layout
 * (no sidebar: the way back is the title's "Channels /" crumb; with the sidebar the page header
 * already says "Settings / Channels", so the title is "Slack" and the way back sits at its end).
 */
export function ChannelDetail(props: { readonly view: ChannelView; readonly phone: boolean; readonly compact?: boolean; readonly onPairAgain: () => void; readonly onDisconnected: (result: ChannelDisconnected) => void }) {
  const { view, phone } = props;
  const surface = view.surface;
  const name = SURFACE_NAMES[surface];
  const words = WORDS[surface];
  const gone = view.bot?.gone === true;
  // "Send files Ana makes" with one Bot here, else "your Bots" (the line under it agrees).
  const filesBot = view.reachable.length > 0 ? null : view.bot && !gone ? view.bot.name : null;
  const inChatTargeted = useTargeted(`${surface}-messages`);
  const pairingTargeted = useTargeted(`${surface}-pairing`);
  const directory = useBotDirectory();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ readonly text: string; readonly tone: "ok" | "warn" } | null>(null);
  const locked = view.profile === "locked-down";
  const call = async <A,>(run: () => Promise<{ readonly ok: true; readonly value: A } | ({ readonly ok: false } & Parameters<typeof channelErrorText>[0])>, done: (value: A) => string | null) => {
    setBusy(true);
    const result = await run();
    setBusy(false);
    if (!result.ok) return setNote({ text: channelErrorText(result, surface), tone: "warn" });
    const text = done(result.value);
    setNote(text === null ? null : { text, tone: "ok" });
  };
  const client = launcherControlClient();
  const save = (patch: ChannelPatch) =>
    client &&
    void call(
      () => client.channels.update(surface, patch),
      (next) => {
        setChannelView(next);
        return null;
      },
    );
  // Continue reads what waited first: with nothing, it arms at once; else the dialog lists them.
  const [held, setHeld] = useState<ChannelHeld["messages"] | null>(null);
  const [choosing, setChoosing] = useState<ChannelHeldChoice | "continue" | null>(null);
  const arm = async (choice: ChannelHeldChoice | null) => {
    if (client === null) return;
    setChoosing(choice ?? "continue");
    // Only what the owner was shown moves (sec2): one that came in since stays held, and is listed next.
    // Always the shown keys (none when no list was read), never "everything held" (send needs keys).
    const result = await client.channels.arm(surface, undefined, choice ?? undefined, (held ?? []).map((message) => message.key));
    setChoosing(null);
    // More came in since the list was read: list them again.
    if (!result.ok && result.code === "held_choice_required") return void startContinue();
    setHeld(null);
    if (!result.ok) return setNote({ text: channelErrorText(result, surface), tone: "warn" });
    void refreshChannels();
    if (result.value.remaining > 0) return void startContinue();
    setNote({ text: continuedText(result.value, surface), tone: "ok" });
  };
  const startContinue = async () => {
    if (client === null) return;
    setBusy(true);
    const result = await client.channels.held(surface);
    setBusy(false);
    // An older launcher has no list: Continue as before.
    if (!result.ok && result.status !== 404) return setNote({ text: channelErrorText(result, surface), tone: "warn" });
    const messages = result.ok ? result.value.messages : [];
    if (messages.length === 0) return void arm(null);
    setHeld(messages);
  };
  const bots = directory.records.map((record) => [record.slug, record.spec?.name ?? record.slug] as const);
  // A deleted Bot is never offered (QA P2-2); one the directory hasn't loaded yet still shows by name.
  const boundBot = view.bot === null || gone ? [] : bots.some(([slug]) => slug === view.bot?.botId) ? [] : [[view.bot.botId, view.bot.name] as const];
  const principal = view.principal;
  const counts = [view.counts.repliedToday > 0 ? `${view.counts.repliedToday} ${view.counts.repliedToday === 1 ? "reply" : "replies"} today` : null, view.counts.dropped > 0 ? `ignored ${view.counts.dropped} from someone else` : null].filter(Boolean);
  const disabled = busy || phone;
  const line = (children: ReactNode) => <span className="block">{children}</span>;
  const back = (
    <Link className="rounded-md text-foreground/70 underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring max-md:inline-flex max-md:min-h-11 max-md:items-center" data-testid="channels-back" hash="channels" to="/settings">
      {props.compact ? "Channels" : "All channels"}
    </Link>
  );
  const reviewHeld = view.session.held > 0 && !gone;
  return (
    <div className="grid min-w-0 gap-8" data-bot-gone={gone || undefined} data-surface={surface} data-testid="channels-detail">
      <DetailSection
        action={props.compact ? undefined : <span className="text-xs">{back}</span>}
        id={surface}
        title={
          props.compact ? (
            <>
              {back}
              <span aria-hidden="true" className="text-faint">/</span>
              {name}
            </>
          ) : (
            name
          )
        }
      >
          {view.gateway.state === "stood-down" ? (
            <Row
              control={
                phone ? null : (
                  <Button className={cn(PILL, "bg-control")} data-testid="channels-takeover" disabled={busy} onClick={() => client && void call(() => client.channels.takeover(surface), (next) => (setChannelView(next), "This computer is connected now."))} size="xs" variant="ghost">
                    Use this computer
                  </Button>
                )
              }
              description={gatewayText(view.gateway, surface)}
              testId="channels-gateway"
              title={stoodDownTitle(view)}
            />
          ) : gone && view.enabled && view.bot ? (
            // The bound Bot was deleted: never "On" beside "Not answering" (no switch: nothing answers to pause; picking a Bot below is the fix).
            <Row description={<span className="text-warning-foreground">{botGoneText(view.bot.name).replace(/^Not answering: /u, "")}</span>} testId="channels-enabled" title="Not answering" />
          ) : (
            <SwitchRow
              checked={view.enabled}
              // Never "Connected" while the DM has no Bot to talk to (QA P2-2).
              description={!view.enabled ? words.paused : gatewayText(view.gateway, surface)}
              disabled={disabled}
              onCheckedChange={(enabled) => save({ enabled })}
              testId="channels-enabled"
              title="On"
            />
          )}
          {view.workspaceMismatch ? (
            <Row
              control={
                phone ? null : (
                  <Button className={cn(PILL, "bg-control")} data-testid="channels-workspace-repair" disabled={busy} onClick={props.onPairAgain} size="xs" variant="ghost">
                    Pair again
                  </Button>
                )
              }
              description={<span className="text-warning-foreground">{workspaceMismatchText(view.workspaceMismatch)}</span>}
              testId="channels-workspace-mismatch"
              title="Another workspace"
            />
          ) : null}
          <Row
            control={
              <Choice
                choices={[...bots, ...boundBot]}
                disabled={disabled || bots.length === 0}
                label={`The Bot this ${words.place} talks to`}
                onChange={(botId) => save({ botId })}
                placeholder="Pick a Bot"
                testId="channels-detail-bot"
                value={gone ? "" : (view.bot?.botId ?? "")}
              />
            }
            description={
              gone && view.bot ? (
                <span className="text-warning-foreground" data-testid="channels-bot-gone">
                  {`${view.bot.name} was deleted. Pick another Bot for this ${words.place}.`}
                </span>
              ) : surface === "slack" ? (
                "Your DM talks to this Bot, in its chat named Slack."
              ) : (
                `Your ${name} chat talks to this Bot, in its chat named ${name}.`
              )
            }
            testId="channels-bot"
            title="Bot"
          />
          <ReachableRow disabled={disabled} onChange={(reachable) => save({ reachable })} view={view} />
          {view.surface === "telegram" ? (
            <SwitchRow checked={view.files} description={filesLine(filesBot)} disabled={disabled} onCheckedChange={(files) => save({ files })} testId="channels-files" title={filesTitle(filesBot)} />
          ) : null}
          <Row
            control={
              gone ? null : !view.session.armed || reviewHeld ? (
                <Button className={PHONE_TAP} data-testid="channels-continue" disabled={disabled} onClick={() => void startContinue()} size="xs">
                  {view.session.armed ? "Review" : "Continue"}
                </Button>
              ) : null
            }
            description={
              <>
                {line(sessionText(view.session, view.enabled, { surface, gone }))}
                {phone && !view.session.armed ? line(`On a phone, tap the link your Bot sent in ${name}.`) : null}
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
          {view.problems.map((problem) => (
            <p className="px-3 py-2 text-xs text-warning-foreground sm:px-4" data-testid="channels-problem" key={problem}>
              {problem}
            </p>
          ))}
          {note ? (
            <p className={cn("px-3 py-2.5 text-xs sm:px-4", note.tone === "warn" ? "text-destructive-foreground" : "text-muted-foreground")} data-testid="channels-note" role="status">
              {note.text}
            </p>
          ) : phone ? (
            <p className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4">Change these on your computer.</p>
          ) : null}
      </DetailSection>
      {/* The rest folds (UX review): what reaches the chat, then the pairing and the tokens. */}
      <FoldedSettingsSection id={`${surface}-messages`} summary={slackInSlackSummary(view)} targeted={inChatTargeted} title={`In ${name}`}>
          <SwitchRow
            checked={view.notify.all}
            description={`${name} always hears when a message you sent there needs you. On: every notification goes there too.`}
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
                label={`What notifications in ${name} show`}
                onChange={(privacy) => save({ notify: { privacy } })}
                testId="channels-privacy"
                value={view.notify.privacy}
              />
            }
            description={PRIVACY_LINES[view.notify.privacy]}
            title="What they show"
          />
          {/* Locked on in a workspace-approved app: no switch to show (the fold's summary says it's on). */}
          {locked ? null : (
            <SwitchRow
              checked={view.disclaimer}
              description={`"AI-generated by ${view.bot && !gone ? view.bot.name : "your Bot"} · OpenBots" under each reply.`}
              disabled={disabled}
              onCheckedChange={(disclaimer) => save({ disclaimer })}
              testId="channels-disclaimer"
              title="AI-generated line"
            />
          )}
          {surface === "telegram" ? <Row description={PHOTOS_LINE} testId="channels-photos" title="Photos you send" /> : null}
          <Row
            control={
              <Button className={cn(PILL, "bg-control")} data-testid="channels-test" disabled={disabled || !view.enabled} onClick={() => client && void call(() => client.channels.test(surface), () => words.sent)} size="xs" variant="ghost">
                Send a test
              </Button>
            }
            description={words.test}
            title="Test message"
          />
      </FoldedSettingsSection>
      <FoldedSettingsSection id={`${surface}-pairing`} summary={view.surface === "telegram" ? telegramPairingSummary(view) : slackPairingSummary(view)} targeted={pairingTargeted} title="Pairing">
          <Row
            control={
              phone ? null : (
                <Button className={cn(PILL, "bg-control")} data-testid="channels-pair-again" disabled={busy} onClick={props.onPairAgain} size="xs" variant="ghost">
                  {principal ? "Pair again" : "Pair"}
                </Button>
              )
            }
            description={
              principal
                ? [
                    surface === "telegram" ? (principal.userName ? `${principal.userName} (Telegram user ${principal.userId})` : `Telegram user ${principal.userId}`) : `${principal.userId}${principal.teamName ? ` in ${principal.teamName}` : ""}`,
                    pairedDay(principal.pairedAt) ? `since ${pairedDay(principal.pairedAt)}` : null,
                    ...counts,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : words.unpaired
            }
            testId="channels-paired"
            title="Paired with"
          />
          <Row
            description={
              view.tokens ? (
                <span className="font-mono text-[11.5px]" data-testid="channels-fingerprints">
                  {(view.surface === "telegram" ? [view.tokens.bot, view.tokens.username] : [view.tokens.app, view.tokens.bot, view.tokens.teamName]).filter(Boolean).join(" · ")}
                </span>
              ) : (
                "None saved."
              )
            }
            title={words.tokens}
          />
          {phone ? null : <DisconnectRow disabled={busy} onDisconnected={props.onDisconnected} surface={surface} />}
      </FoldedSettingsSection>
      <AlertDialog onOpenChange={(open) => (open || choosing !== null ? undefined : setHeld(null))} open={held !== null}>
        <AlertDialogPopup data-testid="channels-held-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{continueTitle(surface)}</AlertDialogTitle>
            <AlertDialogDescription render={<div />}>{held ? <HeldList messages={held} surface={surface} /> : null}</AlertDialogDescription>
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
