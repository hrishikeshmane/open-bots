import { humanizePairingError } from "@open-bots/bot-kit/readiness";
import { CONTROL_LINK_PARAMS, stripPairingSecretsFromUrl } from "@open-bots/t3-adapter";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { t3 } from "../../connection/client";
import { controlFromLink, setLauncherControl } from "../../connection/control";
import { setActiveEnvironment } from "../../connection/hooks";
import { runCommand } from "../../lib/commands";
import { afterPairing } from "./firstRun";
import { refreshLauncher } from "./launcher";
import { launcherCli, PHONE_TAP } from "./ui";

/**
 * /pair?host=<server>&control=<launcher control URL>#token=<code>&controlToken=<token>,
 * the link `openbots pair` prints. Secrets live in the URL fragment, so they
 * never reach bot-web's own server; they are removed from the address bar
 * before the exchange. The launcher control token is saved for the control
 * API (writes outside project roots).
 */
export function PairRoute() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const href = window.location.href;
    window.history.replaceState(null, "", stripPairingSecretsFromUrl(new URL(href)).toString());
    // Kept in memory until the pairing works, then saved for exactly that server.
    const control = controlFromLink(new URL(href));
    void runCommand(t3.servers.pair, { pairingUrl: stripControlToken(href) }).then((result) => {
      if (!result.ok) {
        setError(humanizePairingError(result.error, { pairCommand: launcherCli().pairCommand, kind: "link" }));
        return;
      }
      if (control !== null) setLauncherControl(result.value, control);
      setActiveEnvironment(result.value);
      void refreshLauncher();
      void navigate({ to: afterPairing(), replace: true });
    });
  }, [navigate]);

  return (
    <div className="grid h-dvh place-items-center bg-canvas p-6" data-testid="pair-route">
      <div className="w-full max-w-sm rounded-xl border border-border-soft bg-surface p-6 text-center shadow-card">
        {error ? (
          <>
            <p className="text-sm font-medium text-strong">Could not pair</p>
            <p className="mt-1 text-sm text-muted-foreground" role="alert">
              {error}
            </p>
            <Button className={`mt-4 ${PHONE_TAP}`} render={<Link to="/connect" />} size="sm" variant="outline">
              Enter a code instead
            </Button>
          </>
        ) : (
          <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Spinner /> Pairing with the server…
          </div>
        )}
      </div>
    </div>
  );
}

/** The T3 pairing exchange only needs its own token; never hand it ours. */
function stripControlToken(href: string): string {
  const url = new URL(href);
  const hash = new URLSearchParams(url.hash.slice(1));
  hash.delete(CONTROL_LINK_PARAMS.token);
  url.hash = hash.toString();
  url.searchParams.delete(CONTROL_LINK_PARAMS.token);
  return url.toString();
}
