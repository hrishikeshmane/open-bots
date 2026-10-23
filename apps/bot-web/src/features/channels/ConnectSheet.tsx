/**
 * Connect Slack (docs/hld/channels.md §5.1; the guide's three steps): 1. create the app from the
 * manifest (profile, Copy, the one-click link, why each scope), 2. paste the two tokens, pick the
 * Bot, tick the transit box, 3. pair: DM the 6-digit code, then confirm the account it came from.
 * T3's wizard over its Dialog on a desktop; the bot-ui Drawer bottom sheet on a phone.
 */
import type { ChannelPairingCode, SlackManifest, SlackProfile, SlackView } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Checkbox } from "@open-bots/bot-ui/components/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@open-bots/bot-ui/components/collapsible";
import { Dialog } from "@open-bots/bot-ui/components/dialog";
import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { Input } from "@open-bots/bot-ui/components/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Toggle, ToggleGroup } from "@open-bots/bot-ui/components/toggle-group";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup, WizardSteps } from "@open-bots/bot-ui/components/wizard";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CheckIcon, ChevronRightIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";

import { launcherControlClient } from "../../connection/control";
import { useBotDirectory } from "../../lib/bots";
import { toast } from "~/lib/toast";

import { copyText } from "../chat/MessageRows";
import { PHONE_INPUT, PHONE_SELECT, PHONE_TAP } from "../connection/ui";
import { channelErrorText, FULL_SCOPE_REASONS, pairOpening, pairQuestion, PROFILE_LINES, PROFILE_TITLES, SCOPE_REASONS, SCOPES_LEFT_OUT, TRANSIT_LINE } from "./copy";
import { refreshChannels, setSlackView, slackOf, useChannels } from "./store";

export type ConnectStep = 0 | 1 | 2 | 3;
const STEPS = ["Create the app", "Tokens", "Pair"] as const;
const LINES: Readonly<Record<ConnectStep, string>> = {
  0: "Make a Slack app for your DM with a Bot. Slack never needs to reach your computer.",
  1: "Paste the app's two tokens. OpenBots checks them with Slack and keeps them only on this computer.",
  2: "Prove it's your Slack account: send the code to your app.",
  3: "From now on the app answers only you.",
};

function useCountdown(expiresAt: string | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (expiresAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  const at = Date.parse(expiresAt ?? "");
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

function Field(props: { readonly label: string; readonly hint: ReactNode; readonly children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-1.5">
      <label className="text-xs font-medium text-foreground" htmlFor={id}>
        {props.label}
      </label>
      {props.children(id)}
      <p className="text-xs text-muted-foreground/80">{props.hint}</p>
    </div>
  );
}

// Both picks share the row; on a phone a long name wraps instead of running out of its half.
const TOGGLE = "min-w-0 flex-1 max-md:h-auto max-md:min-h-11 max-md:whitespace-normal max-md:py-1.5 max-md:leading-tight";

/** Step 1: the profile, the manifest, Copy, the one-click link, why each scope. */
function CreateStep(props: { readonly profile: SlackProfile; readonly onProfile: (profile: SlackProfile) => void; readonly botName: string | null }) {
  const [manifest, setManifest] = useState<SlackManifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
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
                if (!ok) toast({ type: "error", title: "Couldn't copy here", description: "Select the manifest below and copy it yourself." });
              })
            }
            size="xs"
            variant="outline"
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
        <pre className="max-h-44 min-w-0 overflow-auto rounded-lg border border-border-soft bg-surface px-3 py-2 font-mono text-[11.5px] leading-relaxed text-muted-foreground" data-testid="channels-manifest">
          {manifest?.json ?? (error ? null : "…")}
        </pre>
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
        >
          Create the app in Slack
          <ExternalLinkIcon />
        </Button>
        <p className="text-xs text-muted-foreground/80">Or on api.slack.com/apps: Create New App › From a manifest, pick your workspace, paste it. Change nothing but the name.</p>
      </div>
      <Collapsible>
        <CollapsibleTrigger className="group flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground max-md:min-h-11" data-testid="channels-scopes-toggle">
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
            <p className="pt-1 text-muted-foreground/80">{SCOPES_LEFT_OUT}</p>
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
  const directory = useBotDirectory();
  const saved = props.view?.tokens ?? null;
  const transitId = useId();
  const bots = directory.records.map((record) => ({ id: record.slug, name: record.spec?.name ?? record.slug }));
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
      <div className="grid min-w-0 gap-1.5">
        <span className="text-xs font-medium text-foreground">Bot</span>
        <Select onValueChange={(value) => (typeof value === "string" ? props.onChange({ botId: value }) : undefined)} value={props.botId ?? ""}>
          <SelectTrigger aria-label="The Bot this DM talks to" className={cn("w-full", PHONE_SELECT)} data-testid="channels-bot-picker" size="sm">
            <SelectValue>{(value: string) => bots.find((bot) => bot.id === value)?.name ?? (bots.length === 0 ? "No Bots yet" : "Pick a Bot")}</SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {bots.map((bot) => (
              <SelectItem key={bot.id} value={bot.id}>
                {bot.name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <p className="text-xs text-muted-foreground/80">Your DM talks to this Bot, in a chat of its own named Slack.</p>
      </div>
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border-soft bg-surface px-3 py-3 max-md:min-h-11" htmlFor={transitId}>
        <Checkbox checked={props.transit} className="mt-0.5" data-testid="channels-transit" id={transitId} onCheckedChange={(checked) => props.onChange({ transit: checked === true })} />
        <span className="text-[13px] leading-snug text-foreground max-md:text-[15px]">{TRANSIT_LINE}</span>
      </label>
      {props.error ? (
        <p className="text-xs text-destructive-foreground" data-testid="channels-tokens-error" role="alert">
          {props.error}
        </p>
      ) : null}
    </div>
  );
}

/** Step 3: the code, then "Pair with U04ABCDK2 in Acme?". */
function PairStep(props: {
  readonly view: SlackView | null;
  readonly code: ChannelPairingCode | null;
  /** No code in hand and none being made: one from before is open (its digits aren't shown again), or making one failed. */
  readonly idle: boolean;
  readonly error: string | null;
  readonly busy: boolean;
  readonly onConfirm: (userId: string) => void;
  readonly onNotMe: () => void;
  readonly onNewCode: () => void;
}) {
  const pairing = props.view?.pairing ?? null;
  const left = useCountdown(props.code?.expiresAt ?? (props.idle && pairing?.state === "open" ? pairing.expiresAt : null));
  const candidate = pairing?.state === "candidate" ? pairing.candidate : null;
  const burned = pairing?.state === "burned";
  const expired = !burned && candidate === null && (pairing?.state === "expired" || left === 0);
  if (candidate !== null) {
    return (
      <div className="grid justify-items-center gap-4 py-2 text-center enter-rise" data-testid="channels-pair-candidate">
        <p className="text-[17px] font-semibold text-strong">{pairQuestion(candidate)}</p>
        <p className="max-w-xs text-sm text-muted-foreground">Someone sent the code from this Slack account. Confirm only if it's you.</p>
        <div className="flex w-full justify-center gap-2 max-md:grid">
          <Button className={PHONE_TAP} data-testid="channels-pair-not-me" disabled={props.busy} onClick={props.onNotMe} variant="outline">
            Not me
          </Button>
          <Button className={PHONE_TAP} data-testid="channels-pair-confirm" disabled={props.busy} onClick={() => props.onConfirm(candidate.userId)}>
            Confirm
          </Button>
        </div>
      </div>
    );
  }
  const minutes = left === null ? 0 : Math.floor(left / 60_000);
  const seconds = left === null ? 0 : Math.floor((left % 60_000) / 1000);
  // Reopened while a code from before is still open: it works if they have it; the digits aren't shown again.
  if (props.code === null && props.idle && !expired && !burned) {
    const earlier = pairing?.state === "open";
    return (
      <div className="grid justify-items-center gap-3 py-2 text-center" data-testid="channels-pair-earlier">
        <p className="max-w-xs text-sm text-muted-foreground">{earlier ? "You made a code earlier. Send it to your app in Slack if you still have it, or get a new one." : "Get a code to send to your app in Slack."}</p>
        {earlier && left !== null ? (
          <p className="text-xs text-faint tabular-nums" role="status">
            {`Expires in ${minutes}:${String(seconds).padStart(2, "0")}`}
          </p>
        ) : null}
        <Button className={PHONE_TAP} data-testid="channels-pair-new-code" disabled={props.busy} onClick={props.onNewCode} size="sm" variant="outline">
          Get a new code
        </Button>
        {props.error ? (
          <p className="text-xs text-destructive-foreground" role="alert">
            {props.error}
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <div className="grid justify-items-center gap-3 py-2 text-center">
      <p className="text-sm text-muted-foreground">DM this code to your app in Slack</p>
      <p className={cn("font-mono text-[34px] font-semibold tracking-[0.18em] text-strong tabular-nums transition-opacity", (expired || burned) && "opacity-30")} data-testid="channels-pair-code">
        {props.code?.code ?? <Spinner className="size-5" />}
      </p>
      <p className={cn("text-xs tabular-nums", expired || burned ? "text-warning-foreground" : "text-faint")} role="status">
        {burned
          ? "Too many wrong codes. Make a new one."
          : expired
            ? "This code ran out. Make a new one."
            : props.code
              ? `One use · expires in ${minutes}:${String(seconds).padStart(2, "0")}`
              : "Making a code…"}
      </p>
      {expired || burned ? (
        <Button className={PHONE_TAP} data-testid="channels-pair-new-code" disabled={props.busy} onClick={props.onNewCode} size="sm" variant="outline">
          New code
        </Button>
      ) : (
        <p className="max-w-xs text-xs text-muted-foreground/80">In Slack, find the app under Apps and send the six digits. Waiting for it…</p>
      )}
      {props.error ? (
        <p className="text-xs text-destructive-foreground" role="alert">
          {props.error}
        </p>
      ) : null}
    </div>
  );
}

function DoneStep() {
  return (
    <div className="grid justify-items-center gap-2 py-3 text-center enter-rise" data-testid="channels-pair-done">
      <span className="grid size-10 place-items-center rounded-full bg-control text-strong">
        <CheckIcon className="size-5" />
      </span>
      <p className="text-[17px] font-semibold text-strong">Paired</p>
      <p className="max-w-xs text-sm text-muted-foreground">Send your Bot a message in Slack. It reacts with ⏳ while it works, then replies. Anything that needs you is answered here, in the app.</p>
    </div>
  );
}

/** The flow's state and actions; the layouts below only place them. */
function useConnectFlow(startAt: ConnectStep, view: SlackView | null, viewKnown: boolean, open: boolean) {
  const directory = useBotDirectory();
  const [step, setStep] = useState<ConnectStep>(startAt);
  const [profile, setProfile] = useState<SlackProfile>(view?.profile ?? "locked-down");
  const [appToken, setAppToken] = useState("");
  const [botToken, setBotToken] = useState("");
  const [botId, setBotId] = useState<string | null>(view?.bot?.botId ?? null);
  const [transit, setTransit] = useState(view?.transitAccepted ?? false);
  const [code, setCode] = useState<ChannelPairingCode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The only Bot is the default pick.
  const pickedBot = botId ?? (directory.records.length === 1 ? (directory.records[0]?.slug ?? null) : null);
  const botName = useMemo(() => directory.records.find((record) => record.slug === pickedBot)?.spec?.name ?? null, [directory.records, pickedBot]);

  const newCode = async () => {
    const client = launcherControlClient();
    if (client === null) return;
    setBusy(true);
    setError(null);
    const result = await client.channels.startPairing("slack");
    setBusy(false);
    if (result.ok) setCode(result.value);
    else setError(channelErrorText(result));
    void refreshChannels();
  };
  // Step 3 picks up what is under way (a candidate to confirm, a code still open), else makes a
  // fresh code. Decided once per sheet, when the launcher's view is known.
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (!open || step !== 2 || opened || code !== null || busy || !viewKnown) return;
    setOpened(true);
    const action = pairOpening(view?.pairing ?? null, Date.now());
    if (action === "mint") void newCode();
    if (action !== "keep") return;
    // An older launcher still hands the open code back; a newer one doesn't (the step offers a new one).
    const client = launcherControlClient();
    if (client === null) return;
    void client.channels.pairing("slack").then((result) => {
      if (result.ok && result.value.code !== null && result.value.expiresAt !== null) setCode({ code: result.value.code, expiresAt: result.value.expiresAt });
    });
  }, [open, step, viewKnown, code, busy, opened]);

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
  const confirm = async (userId: string) => {
    const client = launcherControlClient();
    if (client === null) return;
    setBusy(true);
    setError(null);
    const result = await client.channels.confirmPairing("slack", userId);
    if (!result.ok) {
      setBusy(false);
      return setError(channelErrorText(result));
    }
    setSlackView(result.value);
    // A first pairing turns it on (Pair again keeps a pause as it was).
    if (!result.value.enabled && (view?.principal ?? null) === null) {
      const on = await client.channels.update("slack", { enabled: true });
      if (on.ok) setSlackView(on.value);
    }
    setBusy(false);
    setStep(3);
  };
  const notMe = async () => {
    const client = launcherControlClient();
    if (client === null) return;
    setBusy(true);
    const result = await client.channels.cancelPairing("slack");
    setBusy(false);
    if (result.ok) setSlackView(result.value);
    setCode(null);
    void newCode();
  };
  const tokensReady = (view?.connected === true || (appToken.trim() !== "" && botToken.trim() !== "")) && transit && pickedBot !== null;
  return {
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
    code,
    // Nothing being made and none in hand: the step offers a new code.
    idle: opened && code === null && !busy,
    newCode,
    confirm,
    notMe,
    error,
    busy,
  };
}

type Flow = ReturnType<typeof useConnectFlow>;

function StepBody(props: { readonly flow: Flow; readonly view: SlackView | null }) {
  const { flow } = props;
  if (flow.step === 0) return <CreateStep botName={flow.botName} onProfile={flow.setProfile} profile={flow.profile} />;
  if (flow.step === 1) return <TokensStep {...flow.tokens} error={flow.error} onChange={flow.onTokens} view={props.view} />;
  if (flow.step === 2) return <PairStep busy={flow.busy} code={flow.code} error={flow.error} idle={flow.idle} onConfirm={(id) => void flow.confirm(id)} onNewCode={() => void flow.newCode()} onNotMe={() => void flow.notMe()} view={props.view} />;
  return <DoneStep />;
}

function StepActions(props: { readonly flow: Flow; readonly view: SlackView | null; readonly onClose: () => void; readonly onDone: () => void }) {
  const { flow } = props;
  const back = (to: ConnectStep) => (
    <Button className={PHONE_TAP} onClick={() => flow.setStep(to)} variant="ghost">
      Back
    </Button>
  );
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
        {back(0)}
        <Button className={PHONE_TAP} data-testid="channels-save-tokens" disabled={!flow.tokensReady || flow.busy} onClick={() => void flow.saveTokens()}>
          {flow.busy ? <Spinner className="size-4" /> : null}
          {flow.busy ? "Checking with Slack…" : "Save and pair"}
        </Button>
      </>
    );
  if (flow.step === 2)
    return (
      <Button className={PHONE_TAP} onClick={props.onClose} variant="ghost">
        {props.view?.principal ? "Keep the current pairing" : "Pair later"}
      </Button>
    );
  return (
    <Button className={PHONE_TAP} data-testid="channels-connect-done" onClick={props.onDone}>
      Done
    </Button>
  );
}

function ConnectFlow(props: { readonly open: boolean; readonly phone: boolean; readonly startAt: ConnectStep; readonly onClose: () => void; readonly onDone: () => void }) {
  // While open, every 2 s: the pairing step watches for the code's DM.
  const channels = useChannels(props.open ? 2_000 : null);
  const view = slackOf(channels);
  const flow = useConnectFlow(props.startAt, view, channels.status !== "loading", props.open);
  const current = Math.min(flow.step, 2);
  const title = flow.step === 3 ? "Slack is connected" : "Connect Slack";
  const stepName = (
    <p className="text-[13px] font-medium text-muted-foreground sm:hidden" data-testid="channels-step-name">
      Step {current + 1} of 3: {STEPS[current]}
    </p>
  );
  if (props.phone) {
    return (
      <DrawerPopup className="max-h-[92dvh] pb-[calc(env(safe-area-inset-bottom)+12px)]" data-step={flow.step} data-testid="channels-connect-sheet" side="bottom">
        <DrawerHandle />
        <DrawerContent className="grid content-start gap-4 px-5 pt-3 pb-2">
          <div className="grid gap-1">
            <DrawerTitle className="text-[17px] font-semibold text-strong">{title}</DrawerTitle>
            {flow.step < 3 ? stepName : null}
            <p className="text-[15px] text-muted-foreground">{LINES[flow.step]}</p>
          </div>
          <StepBody flow={flow} view={view} />
          {/* The step's own button first (ConsentSheet's order), the way out under it. */}
          <div className="flex flex-col-reverse gap-2 pt-1 [&>*]:w-full">
            <StepActions flow={flow} onClose={props.onClose} onDone={props.onDone} view={view} />
          </div>
        </DrawerContent>
      </DrawerPopup>
    );
  }
  return (
    <WizardPopup bottomStickOnMobile={false} data-step={flow.step} data-testid="channels-connect-sheet">
      <WizardHeader description={LINES[flow.step]} title={title}>
        {flow.step < 3 ? <WizardSteps currentStep={current} steps={STEPS} /> : null}
        {flow.step < 3 ? stepName : null}
      </WizardHeader>
      <WizardPanel>
        <StepBody flow={flow} view={view} />
      </WizardPanel>
      <WizardFooter>
        <StepActions flow={flow} onClose={props.onClose} onDone={props.onDone} view={view} />
      </WizardFooter>
    </WizardPopup>
  );
}

/**
 * The connect sheet. `startAt`: where a half-done setup picks up (tokens saved: 1; Pair again: 2).
 * `session` changes on every open, so each opening starts fresh.
 */
export function ConnectSheet(props: { readonly open: boolean; readonly session: number; readonly startAt: ConnectStep; readonly phone: boolean; readonly onClose: () => void; readonly onDone: () => void }) {
  // Mounted while closed too, so the sheet leaves with its content (it reads, never polls, then).
  const flow = <ConnectFlow key={props.session} onClose={props.onClose} onDone={props.onDone} open={props.open} phone={props.phone} startAt={props.startAt} />;
  if (props.phone) {
    return (
      <Drawer onOpenChange={(next) => (next ? undefined : props.onClose())} open={props.open} swipeDirection="down">
        {flow}
      </Drawer>
    );
  }
  return (
    // A tap outside never throws away pasted tokens (T3's wizard: disablePointerDismissal); Esc closes.
    <Dialog disablePointerDismissal onOpenChange={(next) => (next ? undefined : props.onClose())} open={props.open}>
      {flow}
    </Dialog>
  );
}
