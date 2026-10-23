/**
 * What Slack's and Telegram's connect sheets share (ConnectSheet.tsx, TelegramConnectSheet.tsx):
 * the shell (T3's wizard over its Dialog on a desktop, the bot-ui Drawer bottom sheet on a phone,
 * with the step header), the Bot picker, the pairing step (the code and its countdown, the confirm
 * card with Not me, "You made a code earlier", a contested code's Start over) and the done step.
 * Each sheet brings its own steps and words; the surface is a prop.
 */
import type { ChannelPairingCode, ChannelSurface, ChannelView, ChannelViewBase } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog } from "@open-bots/bot-ui/components/dialog";
import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup, WizardSteps } from "@open-bots/bot-ui/components/wizard";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CheckIcon } from "lucide-react";
import { useCallback, useEffect, useId, useState, type ReactNode, type SetStateAction } from "react";

import { launcherControlClient } from "../../connection/control";
import { primarySlugOf, useBotDirectory } from "../../lib/bots";
import { PHONE_SELECT, PHONE_TAP } from "../connection/ui";
import { channelErrorText, CONTESTED_LINE, pairContested, pairOpening } from "./copy";
import { refreshChannels, setChannelView } from "./store";

/**
 * `useState` for one opening of a sheet: back to `initial` when `session` changes (each opening starts
 * fresh), kept otherwise. It lives above the Dialog/Drawer switch, so a phone turning past md (the
 * sheet becomes a drawer, or a dialog) keeps the step and what was typed (QA M2 P3-6). A late write
 * from an earlier opening is ignored.
 */
export function useSessionState<T>(session: number, initial: T): [T, (next: SetStateAction<T>) => void] {
  const [slot, setSlot] = useState<{ readonly session: number; readonly value: T }>({ session, value: initial });
  const value = slot.session === session ? slot.value : initial;
  const set = useCallback(
    (next: SetStateAction<T>) =>
      setSlot((current) => {
        // A late write from an earlier opening (an answer that came after a reopen) leaves this one alone.
        if (current.session > session) return current;
        const base = current.session === session ? current.value : initial;
        return { session, value: typeof next === "function" ? (next as (previous: T) => T)(base) : next };
      }),
    // `initial` is read only for a session's first write: its identity doesn't matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session],
  );
  return [value, set];
}

/** The Bot a sheet picks before anyone chooses: the primary Bot, else the only one, else none (design note M2). */
export function defaultBotPick(records: Parameters<typeof primarySlugOf>[0]): string | null {
  return primarySlugOf(records) ?? (records.length === 1 ? (records[0]?.slug ?? null) : null);
}

export function useCountdown(expiresAt: string | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (expiresAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  const at = Date.parse(expiresAt ?? "");
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

/** "9:05" from milliseconds left. */
const clock = (left: number | null) => {
  const ms = left ?? 0;
  return `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0")}`;
};

export function Field(props: { readonly label: string; readonly hint: ReactNode; readonly children: (id: string) => ReactNode }) {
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

/** The Bot the DM (or chat) talks to. `label`: the picker's accessible name. */
export function BotPicker(props: { readonly botId: string | null; readonly onChange: (botId: string) => void; readonly testId: string; readonly hint: string; readonly label: string }) {
  const directory = useBotDirectory();
  const bots = directory.records.map((record) => ({ id: record.slug, name: record.spec?.name ?? record.slug }));
  return (
    <div className="grid min-w-0 gap-1.5">
      <span className="text-xs font-medium text-foreground">Bot</span>
      <Select onValueChange={(value) => (typeof value === "string" ? props.onChange(value) : undefined)} value={props.botId ?? ""}>
        <SelectTrigger aria-label={props.label} className={cn("w-full", PHONE_SELECT)} data-testid={props.testId} size="sm">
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
      <p className="text-xs text-muted-foreground/80">{props.hint}</p>
      {/* Save waits for a Bot: say so rather than leave it disabled without a word (design note M2). */}
      {props.botId === null && bots.length > 0 ? (
        <p className="text-xs text-warning-foreground" data-testid={`${props.testId}-needed`}>
          Pick a Bot to go on.
        </p>
      ) : null}
    </div>
  );
}

/** A surface's words on the pairing step. */
export interface PairWords {
  /** "Pair with U04ABCDK2 in Acme?" */
  readonly question: (candidate: NonNullable<ChannelViewBase["pairing"]["candidate"]>) => string;
  /** Under the question: "Someone sent the code from this Slack account. Confirm only if it's you." */
  readonly candidateLine: string;
  /** Reopened with a code from before still open. */
  readonly earlier: string;
  /** No code, and none open. */
  readonly fresh: string;
  /** Above the code: "DM this code to your app in Slack". */
  readonly send: string;
}

/**
 * The pairing step: the code, then the confirm card. `waiting`: what shows under the code while it
 * waits (Slack's how-to; Telegram's Open in Telegram and the /start fallback). `beside`: next to
 * the code (Telegram's QR on a desktop). `earlierAction`: on the "You made a code earlier" view.
 * `notice`: a warning under the code (a code from another workspace).
 */
export function PairStep(props: {
  readonly pairing: ChannelViewBase["pairing"] | null;
  readonly code: ChannelPairingCode | null;
  /** No code in hand and none being made: one from before is open (its digits aren't shown again), or making one failed. */
  readonly idle: boolean;
  readonly error: string | null;
  readonly busy: boolean;
  readonly words: PairWords;
  readonly waiting: ReactNode;
  readonly beside?: ReactNode;
  readonly earlierAction?: ReactNode;
  readonly notice?: ReactNode;
  readonly onConfirm: (userId: string) => void;
  readonly onNotMe: () => void;
  readonly onNewCode: () => void;
}) {
  const pairing = props.pairing;
  const left = useCountdown(props.code?.expiresAt ?? (props.idle && pairing?.state === "open" ? pairing.expiresAt : null));
  const candidate = pairing?.state === "candidate" ? pairing.candidate : null;
  const burned = pairing?.state === "burned";
  const contested = pairContested(pairing, props.code);
  const expired = !burned && !contested && candidate === null && (pairing?.state === "expired" || left === 0);
  const errorLine = props.error ? (
    <p className="text-xs text-destructive-foreground" role="alert">
      {props.error}
    </p>
  ) : null;
  // A right code came from a second account while one waited: neither is confirmed; a new code starts over.
  if (contested) {
    return (
      <div className="grid justify-items-center gap-3 py-2 text-center enter-rise" data-testid="channels-pair-contested">
        <p className="max-w-xs text-sm text-muted-foreground" role="status">
          {CONTESTED_LINE}
        </p>
        <Button className={PHONE_TAP} data-testid="channels-pair-start-over" disabled={props.busy} onClick={props.onNewCode}>
          {props.busy ? <Spinner className="size-4" /> : null}
          Start over
        </Button>
        {errorLine}
      </div>
    );
  }
  if (candidate !== null) {
    return (
      <div className="grid justify-items-center gap-4 py-2 text-center enter-rise" data-testid="channels-pair-candidate">
        <p className="text-[17px] font-semibold text-strong">{props.words.question(candidate)}</p>
        <p className="max-w-xs text-sm text-muted-foreground">{props.words.candidateLine}</p>
        <div className="flex w-full justify-center gap-2 max-md:grid">
          <Button className={PHONE_TAP} data-testid="channels-pair-not-me" disabled={props.busy} onClick={props.onNotMe} variant="outline">
            Not me
          </Button>
          <Button className={PHONE_TAP} data-testid="channels-pair-confirm" disabled={props.busy} onClick={() => props.onConfirm(candidate.userId)}>
            Confirm
          </Button>
        </div>
        {errorLine}
      </div>
    );
  }
  // Reopened while a code from before is still open: it works if they have it; the digits aren't shown again.
  if (props.code === null && props.idle && !expired && !burned) {
    const earlier = pairing?.state === "open";
    return (
      <div className="grid justify-items-center gap-3 py-2 text-center" data-testid="channels-pair-earlier">
        <p className="max-w-xs text-sm text-muted-foreground">{earlier ? props.words.earlier : props.words.fresh}</p>
        {earlier && left !== null ? (
          <p className="text-xs text-faint tabular-nums" role="status">
            {`Expires in ${clock(left)}`}
          </p>
        ) : null}
        {earlier ? props.earlierAction : null}
        <Button className={PHONE_TAP} data-testid="channels-pair-new-code" disabled={props.busy} onClick={props.onNewCode} size="sm" variant="outline">
          Get a new code
        </Button>
        {errorLine}
      </div>
    );
  }
  const live = props.code !== null && !expired && !burned;
  const column = (
    <div className="grid justify-items-center gap-3">
      <p className="text-sm text-muted-foreground">{props.words.send}</p>
      <p className={cn("font-mono text-[34px] font-semibold tracking-[0.18em] text-strong tabular-nums transition-opacity", (expired || burned) && "opacity-30")} data-testid="channels-pair-code">
        {props.code?.code ?? <Spinner className="size-5" />}
      </p>
      <p className={cn("text-xs tabular-nums", expired || burned ? "text-warning-foreground" : "text-faint")} role="status">
        {burned ? "Too many wrong codes. Make a new one." : expired ? "This code ran out. Make a new one." : props.code ? `One use · expires in ${clock(left)}` : "Making a code…"}
      </p>
      {expired || burned ? (
        <Button className={PHONE_TAP} data-testid="channels-pair-new-code" disabled={props.busy} onClick={props.onNewCode} size="sm" variant="outline">
          New code
        </Button>
      ) : (
        props.waiting
      )}
      {!expired && !burned ? props.notice : null}
      {errorLine}
    </div>
  );
  return (
    <div className="py-2 text-center">
      {live && props.beside ? (
        <div className="grid items-center justify-center gap-6 md:grid-cols-[auto_minmax(0,1fr)]">
          {props.beside}
          {column}
        </div>
      ) : (
        column
      )}
    </div>
  );
}

export function DoneStep(props: { readonly line: string }) {
  return (
    <div className="grid justify-items-center gap-2 py-3 text-center enter-rise" data-testid="channels-pair-done">
      <span className="grid size-10 place-items-center rounded-full bg-control text-strong">
        <CheckIcon className="size-5" />
      </span>
      <p className="text-[17px] font-semibold text-strong">Paired</p>
      <p className="max-w-xs text-sm text-muted-foreground">{props.line}</p>
    </div>
  );
}

/**
 * One step's frame: the title, the step header ("Step 1 of 3: …" on a phone, the steps on a
 * desktop) and its line, the step's body, its buttons. `step` past the last of `steps`: done (no
 * step header).
 */
export function ConnectFrame(props: {
  readonly surface: ChannelSurface;
  readonly phone: boolean;
  readonly step: number;
  readonly steps: ReadonlyArray<string>;
  readonly title: string;
  readonly line: string;
  readonly body: ReactNode;
  readonly actions: ReactNode;
}) {
  const current = Math.min(props.step, props.steps.length - 1);
  const stepping = props.step < props.steps.length;
  const stepName = (
    <p className="text-[13px] font-medium text-muted-foreground sm:hidden" data-testid="channels-step-name">
      Step {current + 1} of {props.steps.length}: {props.steps[current]}
    </p>
  );
  // Slack's sheet had no data-surface (M1): kept so for its tests and shots.
  const surface = props.surface === "slack" ? undefined : props.surface;
  if (props.phone) {
    return (
      <DrawerPopup className="max-h-[92dvh] pb-[calc(env(safe-area-inset-bottom)+12px)]" data-step={props.step} data-surface={surface} data-testid="channels-connect-sheet" side="bottom">
        <DrawerHandle />
        <DrawerContent className="grid content-start gap-4 px-5 pt-3 pb-2">
          <div className="grid gap-1">
            <DrawerTitle className="text-[17px] font-semibold text-strong">{props.title}</DrawerTitle>
            {stepping ? stepName : null}
            <p className="text-[15px] text-muted-foreground">{props.line}</p>
          </div>
          {props.body}
          {/* The step's own button first (ConsentSheet's order), the way out under it. */}
          <div className="flex flex-col-reverse gap-2 pt-1 [&>*]:w-full">{props.actions}</div>
        </DrawerContent>
      </DrawerPopup>
    );
  }
  return (
    <WizardPopup bottomStickOnMobile={false} data-step={props.step} data-surface={surface} data-testid="channels-connect-sheet">
      <WizardHeader description={props.line} title={props.title}>
        {stepping ? <WizardSteps currentStep={current} steps={props.steps} /> : null}
        {stepping ? stepName : null}
      </WizardHeader>
      <WizardPanel>{props.body}</WizardPanel>
      <WizardFooter>{props.actions}</WizardFooter>
    </WizardPopup>
  );
}

/**
 * The sheet around a flow: a Dialog on a desktop (a tap outside never throws away a pasted token,
 * T3's wizard: disablePointerDismissal; Esc closes), a Drawer on a phone. The flow is mounted while
 * closed too, so the sheet leaves with its content.
 */
export function ConnectSheetShell(props: { readonly open: boolean; readonly phone: boolean; readonly onClose: () => void; readonly children: ReactNode }) {
  if (props.phone) {
    return (
      <Drawer onOpenChange={(next) => (next ? undefined : props.onClose())} open={props.open} swipeDirection="down">
        {props.children}
      </Drawer>
    );
  }
  return (
    <Dialog disablePointerDismissal onOpenChange={(next) => (next ? undefined : props.onClose())} open={props.open}>
      {props.children}
    </Dialog>
  );
}

/** The pairing step's way out: keep the pairing there is, or pair later. */
export function PairLater(props: { readonly paired: boolean; readonly onClose: () => void }) {
  return (
    <Button className={PHONE_TAP} onClick={props.onClose} variant="ghost">
      {props.paired ? "Keep the current pairing" : "Pair later"}
    </Button>
  );
}

/** The done step's button. */
export function DoneButton(props: { readonly onDone: () => void }) {
  return (
    <Button className={PHONE_TAP} data-testid="channels-connect-done" onClick={props.onDone}>
      Done
    </Button>
  );
}

/**
 * The pairing's state and actions, both surfaces': the code in hand, a new one, Confirm, Not me;
 * and the busy flag and the error line the sheet's other steps share. `pairing`: the pairing step
 * is on screen (it picks up what is under way once per sheet, when the launcher's view is known: a
 * candidate to confirm, a contested code to start over, a code still open; else a fresh code).
 */
export function usePairingFlow(surface: ChannelSurface, session: number, view: ChannelView | null, viewKnown: boolean, open: boolean, pairing: boolean, onPaired: () => void) {
  const [code, setCode] = useSessionState<ChannelPairingCode | null>(session, null);
  const [error, setError] = useSessionState<string | null>(session, null);
  const [busy, setBusy] = useSessionState(session, false);
  const newCode = async () => {
    const client = launcherControlClient();
    if (client === null) return;
    setBusy(true);
    setError(null);
    const result = await client.channels.startPairing(surface);
    setBusy(false);
    if (result.ok) setCode(result.value);
    else setError(channelErrorText(result, surface));
    void refreshChannels();
  };
  const [opened, setOpened] = useSessionState(session, false);
  useEffect(() => {
    if (!open || !pairing || opened || code !== null || busy || !viewKnown) return;
    setOpened(true);
    const action = pairOpening(view?.pairing ?? null, Date.now());
    if (action === "mint") void newCode();
    if (action !== "keep") return;
    // An older launcher still hands the open code back; a newer one doesn't (the step offers a new one).
    const client = launcherControlClient();
    if (client === null) return;
    void client.channels.pairing(surface).then((result) => {
      if (result.ok && result.value.code !== null && result.value.expiresAt !== null) setCode({ code: result.value.code, expiresAt: result.value.expiresAt });
    });
  }, [open, pairing, viewKnown, code, busy, opened, session]);
  const confirm = async (userId: string) => {
    const client = launcherControlClient();
    if (client === null) return;
    setBusy(true);
    setError(null);
    const result = await client.channels.confirmPairing(surface, userId);
    if (!result.ok) {
      setBusy(false);
      // Contested meanwhile: the next read shows Start over.
      if (result.code === "pairing_contested") void refreshChannels();
      return setError(channelErrorText(result, surface));
    }
    setChannelView(result.value);
    // A first pairing turns it on (Pair again keeps a pause as it was).
    if (!result.value.enabled && (view?.principal ?? null) === null) {
      const on = await client.channels.update(surface, { enabled: true });
      if (on.ok) setChannelView(on.value);
    }
    setBusy(false);
    onPaired();
  };
  const notMe = async () => {
    const client = launcherControlClient();
    if (client === null) return;
    setBusy(true);
    const result = await client.channels.cancelPairing(surface);
    setBusy(false);
    if (result.ok) setChannelView(result.value);
    setCode(null);
    void newCode();
  };
  return {
    code,
    // Nothing being made and none in hand: the step offers a new code.
    idle: opened && code === null && !busy,
    newCode,
    confirm,
    notMe,
    error,
    setError,
    busy,
    setBusy,
  };
}
