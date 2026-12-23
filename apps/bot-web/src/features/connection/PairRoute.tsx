import { humanizePairingError } from "@open-bots/bot-kit/readiness";
import { CONTROL_LINK_PARAMS, stripPairingSecretsFromUrl } from "@open-bots/t3-adapter";
import { redeemPairingTicket } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { EmptyState } from "@open-bots/bot-ui/components/empty-state";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { t3 } from "../../connection/client";
import { controlFromLink, redeemLinkControl, setLauncherControl } from "../../connection/control";
import { setActiveEnvironment } from "../../connection/hooks";
import { needsKey, whilePairing } from "../../connection/serverPort";
import { runCommand } from "../../lib/commands";
import { withdrawOwnRequest } from "./ConnectBrowser";
import { afterPairing } from "./firstRun";
import { refreshLauncher } from "./launcher";
import { CommandLine, launcherCli, PHONE_TAP } from "./ui";

/** How a refusal names the command, which the page then shows in a block to copy (qa-fresh Q-26). */
const BELOW = "the command below";

/** A failed step's quiet second try waits this long (a dropped connection, a server still starting). */
const RETRY_MS = 700;
const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** The pairing as the page shows it: under way, or stopped with one sentence and what can be done. */
type Phase = { readonly kind: "pairing" } | { readonly kind: "failed"; readonly message: string; readonly retry: boolean; readonly command: string | null };

/**
 * /pair?host=<server>&control=<launcher control URL>#token=<code>&controlTicket=<ticket>,
 * the link `openbots pair` prints. Secrets live in the URL fragment, so they
 * never reach bot-web's own server; they are removed from the address bar
 * before the exchange. The launcher's one-time ticket (60 s) is swapped for its control token,
 * which is saved for the control API (writes outside project roots).
 *
 * A step that fails without an answer (the connection dropped, the server still starting) is tried
 * once more, quietly. If it fails again the page says so in one sentence, with Try again when the
 * same link can still work (the swapped token is kept, so a second try spends nothing twice), else
 * the way to a fresh one: the command, in a block to copy, and Enter a code instead.
 *
 * Signed in, this tab takes back a code request it made before the link (it showed "Connect this
 * browser" first): nobody is then asked to approve this browser (qa-fresh Q-07).
 */
export function PairRoute() {
  const navigate = useNavigate();
  const [phase, setPhase] = useState<Phase>({ kind: "pairing" });
  const href = useRef<string | null>(null);
  const control = useRef<{ readonly url: string; readonly token: string } | null>(null);

  const attempt = useCallback(async () => {
    const link = href.current;
    if (link === null) return;
    setPhase({ kind: "pairing" });
    // Kept in memory until the pairing works, then saved for exactly that server. A ticket (60 s,
    // one use) is swapped for the launcher token first, so a refused one spends no pairing code.
    const linked = controlFromLink(new URL(link));
    if (linked !== null && control.current === null) {
      let unanswered = false;
      const redeem: typeof redeemPairingTicket = async (url, ticket) => {
        let result = await redeemPairingTicket(url, ticket);
        if (!result.ok && result.status === 0) {
          await sleep(RETRY_MS);
          result = await redeemPairingTicket(url, ticket);
        }
        unanswered = !result.ok && result.status === 0;
        return result;
      };
      const redeemed = await redeemLinkControl(linked, BELOW, redeem);
      if (!redeemed.ok) {
        setPhase(unanswered ? { kind: "failed", message: "OpenBots didn't answer. Check that it's running, then try again.", retry: true, command: null } : failed(redeemed.error, false));
        return;
      }
      control.current = redeemed.control;
    }
    const pairingUrl = stripControlToken(link);
    if (needsKey(new URL(link).searchParams.get("host") ?? link, control.current)) {
      setPhase(failed("This link connects only your chats, and a browser on this computer needs its Bots too. Run the command below for a full link.", false));
      return;
    }
    const pair = () => whilePairing(control.current, () => runCommand(t3.servers.pair, { pairingUrl }));
    let result = await pair();
    if (!result.ok && !codeRejected(result.error)) {
      await sleep(RETRY_MS);
      result = await pair();
    }
    if (!result.ok) {
      setPhase(failed(humanizePairingError(result.error, { pairCommand: BELOW, kind: "link" }), !codeRejected(result.error)));
      return;
    }
    if (control.current !== null) setLauncherControl(result.value, control.current);
    setActiveEnvironment(result.value);
    void withdrawOwnRequest();
    void refreshLauncher();
    void navigate({ to: afterPairing(), replace: true });
  }, [navigate]);

  useEffect(() => {
    // The link in the address bar: its secrets leave the bar, then it is tried.
    const take = () => {
      const url = new URL(window.location.href);
      href.current = url.toString();
      control.current = null;
      window.history.replaceState(null, "", stripPairingSecretsFromUrl(url).toString());
      void attempt();
    };
    if (href.current === null) take();
    // A fresh link pasted over this page changes only the part after # (no reload): try that one.
    const onHashChange = () => {
      const url = new URL(window.location.href);
      if (stripPairingSecretsFromUrl(url).toString() !== url.toString()) take();
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [attempt]);

  return (
    <div className="grid h-dvh place-items-center bg-canvas p-6" data-testid="pair-route">
      {phase.kind === "failed" ? (
        <EmptyState
          action={
            <div className="grid w-full max-w-sm justify-items-center gap-3">
              {phase.command !== null ? <CommandLine className="w-full text-left" command={phase.command} /> : null}
              {phase.retry ? (
                <Button className={`rounded-full px-4 ${PHONE_TAP}`} data-testid="pair-retry" onClick={() => void attempt()} size="sm">
                  Try again
                </Button>
              ) : (
                <Button className={`rounded-full px-4 ${PHONE_TAP}`} data-testid="pair-enter-code" render={<Link to="/connect" />} size="sm" variant={phase.command !== null ? "ghost" : "default"}>
                  Enter a code instead
                </Button>
              )}
            </div>
          }
          className="max-w-md flex-none"
          data-testid="pair-failed"
          line={<span role="alert">{phase.message}</span>}
          title="Couldn't connect"
        />
      ) : (
        <p className="flex items-center gap-2 text-14 text-muted-foreground" data-testid="pair-pending">
          <Spinner className="size-4" /> Connecting to OpenBots…
        </p>
      )}
    </div>
  );
}

/** A refusal as the page shows it: the command it names goes in the block under it. */
function failed(message: string, retry: boolean): Phase {
  return { kind: "failed", message, retry, command: message.includes(BELOW) ? launcherCli().pairCommand : null };
}

/** The code itself was refused (wrong, expired, used): trying the same link again can't help. */
const codeRejected = (error: string) => /\b401\b|unauthori[sz]ed|invalid_credential|invalid_grant|credential is invalid|revoked|expired|already used/i.test(error);

/** The T3 pairing exchange only needs its own token; never hand it our ticket or token. */
function stripControlToken(href: string): string {
  const url = new URL(href);
  const hash = new URLSearchParams(url.hash.slice(1));
  for (const key of [CONTROL_LINK_PARAMS.token, CONTROL_LINK_PARAMS.ticket]) {
    hash.delete(key);
    url.searchParams.delete(key);
  }
  url.hash = hash.toString();
  return url.toString();
}
