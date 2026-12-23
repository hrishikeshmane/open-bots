/**
 * The computer's side of "Connect this browser" (ConnectBrowser.tsx; launcher
 * control/pairingRequests.mjs): while a browser on this computer asks to connect, every
 * signed-in OpenBots on the computer (the OpenBots app's window, a connected browser; never a
 * phone) asks for the code that browser shows. The code is typed, not compared and clicked: a
 * request nobody here made can't be approved by a stray click. Closing the dialog leaves the
 * request waiting; Not now tells the asking browser no.
 *
 * Never about this tab's own request (it asked before it was signed in: ConnectBrowser takes it
 * back), and nothing at all while this browser is signed out: a browser the server no longer
 * accepts approves nobody (qa-fresh Q-06, Q-07).
 */
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Input } from "@open-bots/bot-ui/components/input";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useEffect, useId, useState } from "react";

import { launcherControlClient, useLauncherControl } from "../../connection/control";
import { ownRequestId, withdrawOwnRequest } from "./ConnectBrowser";
import { useActiveServer } from "./health";
import { useCatchingUp, useLauncherTopic } from "../../connection/launcherEvents";
import { browserRequestsTopic } from "../../connection/launcherTopics";
import { PHONE_DIALOG, PHONE_INPUT, PHONE_TAP } from "./ui";

const NONE: ReadonlyArray<never> = [];

export function BrowserRequests() {
  const control = useLauncherControl();
  const { health } = useActiveServer();
  // Signed in here (not signed out, not still finding out): only then may this browser approve another.
  const signedIn = health.state === "connected" || health.state === "syncing";
  const computer = control !== null && !control.device && signedIn;
  const listed = useLauncherTopic(browserRequestsTopic, computer ? true : null, control);
  const own = computer ? ownRequestId() : null;
  // A tab shown again asks for no code until it knows the request still waits; what was typed is kept.
  const catchingUp = useCatchingUp() !== null;
  const requests = (listed.status === "ready" && !catchingUp ? listed.value.requests.filter((request) => request.id !== own) : null) ?? NONE;
  // This tab is signed in now: a request it made before is moot (ConnectBrowser keeps it only while a screen shows it).
  useEffect(() => {
    if (computer) void withdrawOwnRequest();
  }, [computer]);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ readonly tone: "error" | "done"; readonly text: string } | null>(null);
  const id = useId();
  const open = requests.filter((request) => !dismissed.has(request.id));
  const first = open[0] ?? null;
  const shown = first !== null || message?.tone === "done";
  useEffect(() => {
    if (message?.tone !== "done") return;
    const timer = window.setTimeout(() => setMessage(null), 1_800);
    return () => window.clearTimeout(timer);
  }, [message]);
  if (!computer) return null;
  const client = launcherControlClient(control);
  const close = () => {
    setDismissed(new Set([...dismissed, ...requests.map((request) => request.id)]));
    setCode("");
    setMessage(null);
  };
  const connect = async () => {
    if (client === null || code.trim() === "") return;
    setBusy(true);
    const result = await client.browserRequests.approve(code);
    setBusy(false);
    setCode("");
    if (result.ok) return setMessage({ tone: "done", text: `Connected. ${result.value.approved.agent} signs in by itself.` });
    setMessage({ tone: "error", text: result.error });
  };
  const notNow = async () => {
    setBusy(true);
    await client?.browserRequests.declineAll();
    setBusy(false);
    close();
  };
  return (
    <Dialog onOpenChange={(next) => (next ? undefined : close())} open={shown}>
      <DialogPopup className={cn("max-w-md", PHONE_DIALOG)} data-testid="browser-request-dialog">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void connect();
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-lg">{message?.tone === "done" ? "Browser connected" : "Connect a browser?"}</DialogTitle>
            <DialogDescription>
              {message?.tone === "done"
                ? message.text
                : open.length > 1
                  ? `${open.length} browsers on this computer are asking to connect to OpenBots. Type the code shown in the one you're using. If you didn't just ask, choose Not now.`
                  : `A browser on this computer (${first?.agent ?? "a browser"}) is asking to connect to OpenBots. Type the code it shows. If you didn't just ask, choose Not now.`}
            </DialogDescription>
          </DialogHeader>
          {message?.tone === "done" ? null : (
            <div className={cn("grid gap-1.5 px-6", PHONE_INPUT)}>
              <label className="text-13 font-medium text-strong max-md:text-15" htmlFor={id}>
                Code
              </label>
              <Input
                autoCapitalize="characters"
                autoComplete="off"
                autoFocus
                className="font-mono tracking-[0.12em] uppercase"
                data-testid="browser-request-code"
                id={id}
                maxLength={12}
                onChange={(event) => setCode(event.currentTarget.value)}
                placeholder="ABC-123"
                spellCheck={false}
                value={code}
              />
              {message?.tone === "error" ? (
                <p className="text-12.5 text-destructive-foreground max-md:text-13.5" data-testid="browser-request-error" role="alert">
                  {message.text}
                </p>
              ) : null}
            </div>
          )}
          <DialogFooter>
            {message?.tone === "done" ? (
              <Button className={cn("rounded-full", PHONE_TAP)} onClick={close} type="button" variant="ghost">
                Done
              </Button>
            ) : (
              <>
                <Button className={cn("rounded-full", PHONE_TAP)} data-testid="browser-request-decline" disabled={busy} onClick={() => void notNow()} type="button" variant="ghost">
                  Not now
                </Button>
                <Button className={cn("rounded-full", PHONE_TAP)} data-testid="browser-request-connect" disabled={busy || code.trim() === ""} type="submit">
                  {busy ? <Spinner className="size-4" /> : null} Connect
                </Button>
              </>
            )}
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
