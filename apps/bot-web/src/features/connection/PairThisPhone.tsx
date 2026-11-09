/**
 * Pairing a phone over remote access (docs/hld/phone-loop.md §7.7): the code from the computer's
 * Add a phone (or `openbots pair --phone`), a Paste button, the computer's name from this
 * origin's /openbots.json. Then the push opt-in: "Get a push when a Bot needs you".
 *
 *   <PairThisPhone code onPaired />   the form (the /pair/phone page, and an unpaired installed app)
 *   <PhonePushOptIn onDone />          the next screen
 */
import { Button } from "@open-bots/bot-ui/components/button";
import { Input } from "@open-bots/bot-ui/components/input";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { BellRingIcon, CheckIcon, ClipboardPasteIcon, SmartphoneIcon } from "lucide-react";
import { useState } from "react";

import { remoteConfig } from "../../connection/runtimeConfig";
import { pairThisPhone } from "../../lib/devices";
import { usePush } from "../../lib/push";
import { deviceSupport, enableDevicePush, testDevicePush, thisDevice } from "../../lib/webpush";

const TAP = "h-12 w-full touch-manipulation text-[16px]";

export function PairThisPhone(props: { readonly code?: string; readonly onPaired: (environmentId: string) => void }) {
  const [code, setCode] = useState(props.code ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = remoteConfig()?.name ?? null;
  const canPaste = typeof navigator !== "undefined" && typeof navigator.clipboard?.readText === "function";
  const pair = async () => {
    setBusy(true);
    setError(null);
    const result = await pairThisPhone(code);
    setBusy(false);
    if (result.ok) props.onPaired(result.environmentId);
    else setError(result.error);
  };
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      setCode(text.trim().slice(0, 40));
      setError(null);
    } catch {
      setError("The phone didn't allow pasting here: type the code instead.");
    }
  };
  return (
    <form
      className="grid w-full max-w-xs gap-4 text-center"
      data-testid="pair-this-phone"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void pair();
      }}
    >
      <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-control text-muted-foreground [&_svg]:size-6">
        <SmartphoneIcon />
      </span>
      <div className="grid gap-1.5">
        <h1 className="text-[20px] font-semibold text-strong">Connect this phone</h1>
        <p className="text-[15px] leading-relaxed text-muted-foreground">
          {name ? (
            <>
              With <span className="font-medium text-strong">{name}</span>. On that computer, open Settings › Computer › Add a phone, then enter its code.
            </>
          ) : (
            "On your computer, open Settings › Computer › Add a phone, then enter its code."
          )}
        </p>
      </div>
      <div className="flex gap-2">
        <Input
          aria-label="Code from your computer"
          autoCapitalize="characters"
          autoComplete="one-time-code"
          autoCorrect="off"
          className="h-12 flex-1 font-mono text-[18px] tracking-[0.08em] [&_[data-slot=input]]:h-12 [&_[data-slot=input]]:text-center"
          data-testid="pair-phone-code"
          onChange={(event) => setCode(event.currentTarget.value)}
          placeholder="ABCD-EFGH-JKLM"
          spellCheck={false}
          value={code}
        />
        {canPaste ? (
          <Button aria-label="Paste the code" className="h-12 w-12 touch-manipulation" onClick={() => void paste()} size="icon" type="button" variant="outline">
            <ClipboardPasteIcon />
          </Button>
        ) : null}
      </div>
      {error ? (
        <p className="text-[14px] text-destructive-foreground" data-testid="pair-phone-error" role="alert">
          {error}
        </p>
      ) : null}
      <Button className={TAP} data-testid="pair-phone-submit" disabled={busy || code.trim() === ""} type="submit">
        {busy ? <Spinner /> : null}
        {busy ? "Connecting…" : "Connect this phone"}
      </Button>
    </form>
  );
}

/** Right after pairing: one tap for the permission prompt and the subscription, then a test push. */
export function PhonePushOptIn(props: { readonly onDone: () => void }) {
  const push = usePush();
  const info = "value" in push ? push.value : null;
  const mine = thisDevice(info);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ readonly text: string; readonly tone: "ok" | "warn" } | null>(null);
  const support = deviceSupport();
  const enable = async () => {
    setBusy(true);
    setMessage(null);
    const result = await enableDevicePush();
    setBusy(false);
    setMessage(result.ok ? null : { text: result.error, tone: "warn" });
  };
  const test = async () => {
    if (mine === null) return;
    setBusy(true);
    const result = await testDevicePush(mine.id);
    setBusy(false);
    setMessage(result.ok ? { text: "Sent. It should arrive in a few seconds.", tone: "ok" } : { text: result.error, tone: "warn" });
  };
  return (
    <div className="grid w-full max-w-xs gap-4 text-center enter-rise" data-testid="phone-push-opt-in">
      <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-control text-muted-foreground [&_svg]:size-6">{mine ? <CheckIcon /> : <BellRingIcon />}</span>
      <div className="grid gap-1.5">
        <h1 className="text-[20px] font-semibold text-strong">{mine ? "Pushes are on" : "This phone is connected"}</h1>
        <p className="text-[15px] leading-relaxed text-muted-foreground">
          {mine ? "Your Bots can reach this phone, even with OpenBots closed. Pushes never carry message text." : "Get a push when a Bot needs you: an approval or a question. You answer in the app, never from the lock screen."}
        </p>
      </div>
      {message ? (
        <p className={cn("text-[14px]", message.tone === "ok" ? "text-success-foreground" : "text-destructive-foreground")} data-testid="phone-push-message" role={message.tone === "ok" ? "status" : "alert"}>
          {message.text}
        </p>
      ) : null}
      {mine ? (
        <Button className={TAP} data-testid="phone-push-test" disabled={busy} onClick={() => void test()} variant="outline">
          Send a test
        </Button>
      ) : support === "ok" ? (
        <Button className={TAP} data-testid="phone-push-enable" disabled={busy} onClick={() => void enable()}>
          {busy ? <Spinner /> : null}
          Get a push when a Bot needs you
        </Button>
      ) : (
        <p className="text-[14px] text-muted-foreground" data-testid="phone-push-unsupported">
          {support === "ios-install" ? "Add OpenBots to your Home Screen to get pushes on an iPhone." : "This browser can't get pushes. You can still use your Bots here."}
        </p>
      )}
      <Button className={TAP} data-testid="phone-push-done" onClick={props.onDone} variant={mine ? "default" : "ghost"}>
        {mine ? "Open OpenBots" : "Not now"}
      </Button>
    </div>
  );
}
