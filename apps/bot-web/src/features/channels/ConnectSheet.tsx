/**
 * Connect Slack (docs/hld/channels.md §5.1; the guide's three steps): 1. create the app from the
 * manifest (profile, Copy, the one-click link, why each scope), 2. paste the two tokens, pick the
 * Bot, tick the transit box, 3. pair: DM the 6-digit code, then confirm the account it came from.
 * T3's wizard over its Dialog on a desktop; the bot-ui Drawer bottom sheet on a phone.
 */
import type { SlackManifest, SlackProfile, SlackView } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Checkbox } from "@open-bots/bot-ui/components/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@open-bots/bot-ui/components/collapsible";
import { Input } from "@open-bots/bot-ui/components/input";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Toggle, ToggleGroup } from "@open-bots/bot-ui/components/toggle-group";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CheckIcon, ChevronRightIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";

import { launcherControlClient } from "../../connection/control";
import { useBotDirectory } from "../../lib/bots";
import { copyText } from "../chat/MessageRows";
import { PHONE_INPUT, PHONE_TAP } from "../connection/ui";
import { BotPicker, ConnectFrame, ConnectSheetShell, defaultBotPick, DoneButton, DoneStep, Field, PairLater, PairStep, usePairingFlow, useSessionState, type PairWords } from "./ConnectShell";
import { channelErrorText, foreignCodeText, FULL_SCOPE_REASONS, pairQuestion, PROFILE_LINES, PROFILE_TITLES, SCOPE_REASONS, SCOPES_LEFT_OUT, TRANSIT_LINE } from "./copy";
import { setSlackView, slackOf, useChannels } from "./store";
import { SwapIcon } from "@open-bots/bot-ui/components/SwapIcon";

export type ConnectStep = 0 | 1 | 2 | 3;
const STEPS = ["Create the app", "Tokens", "Pair"] as const;
const LINES: Readonly<Record<ConnectStep, string>> = {
  0: "Make a Slack app for your DM with a Bot. Slack never needs to reach your computer.",
  1: "Paste the app's two tokens. OpenBots checks them with Slack and keeps them only on this computer.",
  2: "Prove it's your Slack account: send the code to your app.",
  3: "From now on the app answers only you.",
};

// Both picks share the row; on a phone a long name wraps instead of running out of its half.
const TOGGLE = "min-w-0 flex-1 max-md:h-auto touch:min-h-11 max-md:whitespace-normal max-md:py-1.5 max-md:leading-tight";

const PICKER_LABEL = "The Bot this DM talks to";

/** Step 1: the profile, the Bot (with more than one: the app is named after it), the manifest (folded), Copy, the one-click link, why each scope. */
function CreateStep(props: { readonly profile: SlackProfile; readonly onProfile: (profile: SlackProfile) => void; readonly botName: string | null; readonly botId: string | null; readonly onBot: (botId: string) => void }) {
  const directory = useBotDirectory();
  const [manifest, setManifest] = useState<SlackManifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // A copy that failed says so here, inline, where the manifest opens to copy by hand (never a toast that outlives the step).
  const [copyFailed, setCopyFailed] = useState(false);
  const [showManifest, setShowManifest] = useState(false);
  useEffect(() => {
    const client = launcherControlClient();
    if (client === null) return;
    let live = true;
    setManifest(null);
    setError(null);
    void client.channels.manifest(props.profile, props.botName).then((result) => {
      if (!live) return;
      if (result.ok) setManifest(result.value);
      else setError(result.error);
    });
    return () => {
      live = false;
    };
  }, [props.profile, props.botName]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const reasons = props.profile === "full" ? [...SCOPE_REASONS, ...FULL_SCOPE_REASONS] : SCOPE_REASONS;
  return (
    <div className="grid min-w-0 gap-4">
      <div className="grid gap-2">
        <ToggleGroup aria-label="Kind of Slack app" className="w-full" onValueChange={(value) => (value[0] === "full" || value[0] === "locked-down" ? props.onProfile(value[0]) : undefined)} value={[props.profile]}>
          <Toggle className={TOGGLE} data-testid="channels-profile-locked-down" value="locked-down">
            {PROFILE_TITLES["locked-down"]}
          </Toggle>
          <Toggle className={TOGGLE} data-testid="channels-profile-full" value="full">
            {PROFILE_TITLES.full}
          </Toggle>
        </ToggleGroup>
        <p className="text-xs text-muted-foreground">{PROFILE_LINES[props.profile]}</p>
      </div>
      {directory.records.length > 1 ? <BotPicker botId={props.botId} hint="The Slack app is named after it." label={PICKER_LABEL} onChange={props.onBot} testId="channels-create-bot" /> : null}
      <div className="grid min-w-0 gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-foreground">Manifest</span>
          <Button
            className={cn("ms-auto", PHONE_TAP)}
            data-testid="channels-manifest-copy"
            disabled={manifest === null}
            onClick={() =>
              void copyText(manifest?.json ?? "").then((ok) => {
                setCopied(ok);
                setCopyFailed(!ok);
                if (!ok) setShowManifest(true);
              })
            }
            size="xs"
            variant="outline"
          >
            <SwapIcon first={<CopyIcon />} second={<CheckIcon />} shown={copied ? "second" : "first"} />
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
        {copyFailed ? (
          <p className="text-xs text-warning-foreground" data-testid="channels-manifest-copy-failed" role="alert">
            Couldn't copy here. Select the manifest below and copy it yourself.
          </p>
        ) : null}
        <Collapsible onOpenChange={setShowManifest} open={showManifest}>
          <CollapsibleTrigger className="group flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground touch:min-h-11" data-testid="channels-manifest-toggle">
            Show the manifest
            <ChevronRightIcon className="size-3.5 transition-transform group-data-panel-open:rotate-90 motion-reduce:transition-none" />
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <pre className="mt-1 max-h-44 min-w-0 overflow-auto rounded-lg border border-border-soft bg-surface px-3 py-2 font-mono text-11.5 leading-relaxed text-muted-foreground" data-testid="channels-manifest">
              {manifest?.json ?? (error ? null : "…")}
            </pre>
          </CollapsiblePanel>
        </Collapsible>
        {error ? (
          <p className="text-xs text-destructive-foreground" role="alert">
            {error}
          </p>
        ) : null}
        <Button
          className={cn("justify-self-start max-md:w-full", PHONE_TAP)}
          data-testid="channels-create-app"
          disabled={manifest === null}
          render={manifest ? <a href={manifest.createUrl} rel="noopener noreferrer" target="_blank" /> : undefined}
          size="sm"
          // One primary per step (the footer's Next).
          variant="outline"
        >
          Create the app in Slack
          <ExternalLinkIcon />
        </Button>
        <p className="text-xs text-faint">Or on api.slack.com/apps: Create New App › From a manifest, pick your workspace, paste it. Change nothing but the name.</p>
      </div>
      <Collapsible>
        <CollapsibleTrigger className="group flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground touch:min-h-11" data-testid="channels-scopes-toggle">
          Why each scope
          <ChevronRightIcon className="size-3.5 transition-transform group-data-panel-open:rotate-90 motion-reduce:transition-none" />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <dl className="grid gap-1.5 pt-2 text-xs">
            {reasons.map(([scope, why]) => (
              <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-2 max-sm:grid-cols-1 max-sm:gap-0" key={scope}>
                <dt className="font-mono text-foreground">{scope}</dt>
                <dd className="text-muted-foreground">{why}</dd>
              </div>
            ))}
            <p className="pt-1 text-faint">{SCOPES_LEFT_OUT}</p>
          </dl>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}

/** Step 2: the two tokens (write-only), the Bot, the transit box. */
function TokensStep(props: {
  readonly view: SlackView | null;
  readonly appToken: string;
  readonly botToken: string;
  readonly botId: string | null;
  readonly transit: boolean;
  readonly error: string | null;
  readonly onChange: (patch: { readonly appToken?: string; readonly botToken?: string; readonly botId?: string; readonly transit?: boolean }) => void;
}) {
  const saved = props.view?.tokens ?? null;
  const transitId = useId();
  return (
    <div className="grid min-w-0 gap-4">
      <Field hint={saved ? `Saved: ${saved.app}. Paste a new one to replace it.` : "Basic Information › App-Level Tokens › Generate, scope connections:write."} label="App-level token">
        {(id) => (
          <Input
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            className={PHONE_INPUT}
            data-testid="channels-app-token"
            font="mono"
            id={id}
            onChange={(event) => props.onChange({ appToken: event.currentTarget.value })}
            placeholder={saved?.app ?? "xapp-…"}
            spellCheck={false}
            type="password"
            value={props.appToken}
          />
        )}
      </Field>
      <Field hint={saved ? `Saved: ${saved.bot}${saved.teamName ? ` for ${saved.teamName}` : ""}.` : "Once the install is approved: OAuth & Permissions › Bot User OAuth Token."} label="Bot token">
        {(id) => (
          <Input
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            className={PHONE_INPUT}
            data-testid="channels-bot-token"
            font="mono"
            id={id}
            onChange={(event) => props.onChange({ botToken: event.currentTarget.value })}
            placeholder={saved?.bot ?? "xoxb-…"}
            spellCheck={false}
            type="password"
            value={props.botToken}
          />
        )}
      </Field>
      <BotPicker botId={props.botId} hint="Your DM talks to this Bot, in a chat of its own named Slack." label={PICKER_LABEL} onChange={(botId) => props.onChange({ botId })} testId="channels-bot-picker" />
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border-soft bg-surface px-3 py-3 touch:min-h-11" htmlFor={transitId}>
        <Checkbox checked={props.transit} className="mt-0.5" data-testid="channels-transit" id={transitId} onCheckedChange={(checked) => props.onChange({ transit: checked === true })} />
        <span className="text-13 leading-snug text-foreground max-md:text-15">{TRANSIT_LINE}</span>
      </label>
      {props.error ? (
        <p className="text-xs text-destructive-foreground" data-testid="channels-tokens-error" role="alert">
          {props.error}
        </p>
      ) : null}
    </div>
  );
}

const PAIR_WORDS: PairWords = {
  question: pairQuestion,
  candidateLine: "Someone sent the code from this Slack account. Confirm only if it's you.",
  earlier: "You made a code earlier. Send it to your app in Slack if you still have it, or get a new one.",
  fresh: "Get a code to send to your app in Slack.",
  send: "DM this code to your app in Slack",
};
const DONE_LINE = "Send your Bot a message in Slack. It reacts with ⏳ while it works, then replies. Anything that needs you is answered here, in the app.";

/** The flow's state and actions; the layouts below only place them. */
function useConnectFlow(session: number, startAt: ConnectStep, view: SlackView | null, viewKnown: boolean, open: boolean) {
  const directory = useBotDirectory();
  const [step, setStep] = useSessionState<ConnectStep>(session, startAt);
  const [profile, setProfile] = useSessionState<SlackProfile>(session, view?.profile ?? "locked-down");
  const [appToken, setAppToken] = useSessionState(session, "");
  const [botToken, setBotToken] = useSessionState(session, "");
  // A deleted Bot is never the pick (its slug isn't in the list).
  const [botId, setBotId] = useSessionState<string | null>(session, view?.bot && !view.bot.gone ? view.bot.botId : null);
  const [transit, setTransit] = useSessionState(session, view?.transitAccepted ?? false);
  const pair = usePairingFlow("slack", session, view, viewKnown, open, step === 2, () => setStep(3));
  const { setBusy, setError } = pair;
  // The primary Bot (or the only one) is the default pick.
  const pickedBot = botId ?? defaultBotPick(directory.records);
  const botName = useMemo(() => directory.records.find((record) => record.slug === pickedBot)?.spec?.name ?? null, [directory.records, pickedBot]);

  const saveTokens = async () => {
    const client = launcherControlClient();
    if (client === null) return;
    setBusy(true);
    setError(null);
    if (appToken.trim() !== "" || botToken.trim() !== "" || !view?.connected) {
      const saved = await client.channels.saveTokens("slack", { appToken: appToken.trim(), botToken: botToken.trim() });
      if (!saved.ok) {
        setBusy(false);
        return setError(channelErrorText(saved));
      }
      setSlackView(saved.value);
    }
    // On only once paired (the launcher refuses `enabled` before: `not_paired`); pairing runs without it.
    const updated = await client.channels.update("slack", { profile, botId: pickedBot, transitAccepted: true });
    setBusy(false);
    if (!updated.ok) return setError(channelErrorText(updated));
    setSlackView(updated.value);
    setAppToken("");
    setBotToken("");
    setStep(2);
  };
  const tokensReady = (view?.connected === true || (appToken.trim() !== "" && botToken.trim() !== "")) && transit && pickedBot !== null;
  return {
    ...pair,
    step,
    setStep,
    profile,
    setProfile,
    botName,
    tokens: { appToken, botToken, botId: pickedBot, transit },
    onTokens: (patch: { readonly appToken?: string; readonly botToken?: string; readonly botId?: string; readonly transit?: boolean }) => {
      if (patch.appToken !== undefined) setAppToken(patch.appToken);
      if (patch.botToken !== undefined) setBotToken(patch.botToken);
      if (patch.botId !== undefined) setBotId(patch.botId);
      if (patch.transit !== undefined) setTransit(patch.transit);
      setError(null);
    },
    tokensReady,
    saveTokens,
  };
}

type Flow = ReturnType<typeof useConnectFlow>;

function StepBody(props: { readonly flow: Flow; readonly view: SlackView | null }) {
  const { flow } = props;
  if (flow.step === 0) return <CreateStep botId={flow.tokens.botId} botName={flow.botName} onBot={(botId) => flow.onTokens({ botId })} onProfile={flow.setProfile} profile={flow.profile} />;
  if (flow.step === 1) return <TokensStep {...flow.tokens} error={flow.error} onChange={flow.onTokens} view={props.view} />;
  if (flow.step === 2)
    return (
      <PairStep
        busy={flow.busy}
        code={flow.code}
        error={flow.error}
        idle={flow.idle}
        notice={
          props.view?.pairing.foreignAt ? (
            <p className="max-w-xs text-xs text-warning-foreground" data-testid="channels-pair-foreign" role="status">
              {foreignCodeText(props.view.tokens?.teamName ?? null)}
            </p>
          ) : null
        }
        onConfirm={(id) => void flow.confirm(id)}
        onNewCode={() => void flow.newCode()}
        onNotMe={() => void flow.notMe()}
        pairing={props.view?.pairing ?? null}
        waiting={<p className="max-w-xs text-xs text-faint">In Slack, find the app under Apps and send the six digits. Waiting for it…</p>}
        words={PAIR_WORDS}
      />
    );
  return <DoneStep line={DONE_LINE} />;
}

function StepActions(props: { readonly flow: Flow; readonly view: SlackView | null; readonly onClose: () => void; readonly onDone: () => void }) {
  const { flow } = props;
  if (flow.step === 0)
    return (
      <>
        <Button className={PHONE_TAP} onClick={props.onClose} variant="ghost">
          Cancel
        </Button>
        <Button className={PHONE_TAP} data-testid="channels-next" onClick={() => flow.setStep(1)}>
          Next
        </Button>
      </>
    );
  if (flow.step === 1)
    return (
      <>
        <Button className={PHONE_TAP} onClick={() => flow.setStep(0)} variant="ghost">
          Back
        </Button>
        <Button className={PHONE_TAP} busy={flow.busy} data-testid="channels-save-tokens" disabled={!flow.tokensReady} onClick={() => void flow.saveTokens()}>
          {flow.busy ? <Spinner className="size-4" /> : null}
          {flow.busy ? "Checking with Slack…" : "Save and pair"}
        </Button>
      </>
    );
  if (flow.step === 2) return <PairLater onClose={props.onClose} paired={props.view?.principal != null} />;
  return <DoneButton onDone={props.onDone} />;
}

function ConnectFlow(props: { readonly flow: Flow; readonly view: SlackView | null; readonly phone: boolean; readonly onClose: () => void; readonly onDone: () => void }) {
  const { flow, view } = props;
  return (
    <ConnectFrame
      actions={<StepActions flow={flow} onClose={props.onClose} onDone={props.onDone} view={view} />}
      body={<StepBody flow={flow} view={view} />}
      line={LINES[flow.step]}
      phone={props.phone}
      step={flow.step}
      steps={STEPS}
      surface="slack"
      title={flow.step === 3 ? "Slack is connected" : "Connect Slack"}
    />
  );
}

/**
 * The connect sheet. `startAt`: where a half-done setup picks up (tokens saved: 1; Pair again: 2).
 * `session` changes on every open, so each opening starts fresh. The flow's state is held here, above
 * the Dialog/Drawer switch: crossing md keeps the step (QA M2 P3-6).
 */
export function ConnectSheet(props: { readonly open: boolean; readonly session: number; readonly startAt: ConnectStep; readonly phone: boolean; readonly onClose: () => void; readonly onDone: () => void }) {
  // While open, every 2 s: the pairing step watches for the code's DM.
  const channels = useChannels();
  const view = slackOf(channels);
  const flow = useConnectFlow(props.session, props.startAt, view, channels.status !== "loading", props.open);
  return (
    <ConnectSheetShell onClose={props.onClose} open={props.open} phone={props.phone}>
      <ConnectFlow flow={flow} onClose={props.onClose} onDone={props.onDone} phone={props.phone} view={view} />
    </ConnectSheetShell>
  );
}
