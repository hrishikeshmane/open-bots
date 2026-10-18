/**
 * /pair/phone#code=ABCD-EFGH-JKLM: the link Add a phone shows as a QR code (docs/hld/phone-loop.md
 * §7.7). The fragment never reaches a server; it is stripped from the address bar at once. Only
 * the code comes from the link: the computer's addresses come from this origin's /openbots.json.
 *
 *   - not on the remote address: say where to open it;
 *   - iPhone, not installed yet: "Add OpenBots to your Home Screen first" with the code to copy
 *     (Safari and the Home Screen app don't share storage, so the code crosses by the clipboard);
 *   - otherwise: Pair this phone, then the push opt-in.
 */
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { useNavigate } from "@tanstack/react-router";
import { CopyIcon, ShareIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { readLauncherControl } from "../../connection/control";
import { remoteConfig, runtimeConfigReady } from "../../connection/runtimeConfig";
import { NOT_REMOTE } from "../../lib/devices";
import { PairThisPhone, PhonePushOptIn } from "./PairThisPhone";

/** The code a pairing link's fragment carries, or "". */
export function codeFromHash(hash: string): string {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  return (params.get("code") ?? "").trim().slice(0, 40);
}

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia?.("(display-mode: standalone)").matches === true || (navigator as { standalone?: boolean }).standalone === true;

type Step = "loading" | "not-remote" | "install-first" | "pair" | "push";

export function PairPhoneRoute() {
  const navigate = useNavigate();
  const code = useRef<string | null>(null);
  const [step, setStep] = useState<Step>("loading");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (code.current !== null) return;
    code.current = codeFromHash(window.location.hash);
    // The code stays in memory only: out of the address bar and the history at once.
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    void runtimeConfigReady.then(() => {
      if (remoteConfig() === null) return setStep("not-remote");
      if (readLauncherControl()?.device === true) return setStep("push");
      setStep(isIos() && !standalone() ? "install-first" : "pair");
    });
  }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code.current ?? "");
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="grid min-h-dvh place-items-center bg-canvas px-6 py-10 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))]" data-step={step} data-testid="pair-phone-route">
      {step === "loading" ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> Opening…
        </div>
      ) : step === "not-remote" ? (
        <p className="max-w-xs text-center text-[15px] text-muted-foreground" data-testid="pair-phone-not-remote" role="alert">
          {NOT_REMOTE}
        </p>
      ) : step === "install-first" ? (
        <div className="grid w-full max-w-xs gap-4 text-center" data-testid="pair-phone-install-first">
          <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-control text-muted-foreground [&_svg]:size-6">
            <ShareIcon />
          </span>
          <h1 className="text-[20px] font-semibold text-strong">Add OpenBots to your Home Screen first</h1>
          <p className="text-[15px] leading-relaxed text-muted-foreground">Tap Share, then Add to Home Screen, then open it from there. Pushes reach an iPhone only through the Home Screen app.</p>
          {code.current ? (
            <>
              <p className="font-mono text-[22px] font-semibold tracking-[0.12em] text-strong" data-testid="pair-phone-code-shown">
                {code.current}
              </p>
              <Button className="h-12 w-full touch-manipulation text-[16px]" data-testid="pair-phone-copy" onClick={() => void copy()} variant="outline">
                <CopyIcon />
                {copied ? "Copied" : "Copy code"}
              </Button>
              <p className="text-[13px] text-faint">The app asks for it when it opens. It works once, for 10 minutes.</p>
            </>
          ) : null}
        </div>
      ) : step === "pair" ? (
        <PairThisPhone code={code.current ?? ""} onPaired={() => setStep("push")} />
      ) : (
        <PhonePushOptIn onDone={() => void navigate({ to: "/", replace: true })} />
      )}
    </div>
  );
}
