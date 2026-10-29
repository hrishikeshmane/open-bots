import { humanizePairingError } from "@open-bots/bot-kit/readiness";
import { Button } from "@open-bots/bot-ui/components/button";
import { Input } from "@open-bots/bot-ui/components/input";
import { Kbd } from "@open-bots/bot-ui/components/kbd";
import { Label } from "@open-bots/bot-ui/components/label";
import { pairingRefusal } from "@open-bots/t3-adapter";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { t3 } from "../../connection/client";
import { redeemLinkControl, setLauncherControl } from "../../connection/control";
import { setActiveEnvironment } from "../../connection/hooks";
import { runtimeConfigReady } from "../../connection/runtimeConfig";
import { runCommand } from "../../lib/commands";
import { ConnectionNotice } from "./ConnectionNotice";
import { afterPairing } from "./firstRun";
import { refreshLauncher } from "./launcher";
import { parsePairingInput } from "./pairingInput";
import { ServerList } from "./ServerList";
import { CommandLine, launcherCli, PHONE_INPUT, PHONE_TAP } from "./ui";

/** The launcher and the Vite dev server publish a suggested server URL here. */
function useSuggestedServerUrl(): string {
  const [url, setUrl] = useState("http://127.0.0.1:4773");
  useEffect(() => {
    void runtimeConfigReady.then((config) => {
      if (config.defaultServerUrl) setUrl(config.defaultServerUrl);
    });
  }, []);
  return url;
}

/**
 * Pair with a T3 server. bot-web runs on its own origin, so it uses the
 * bearer flow of T3's hosted app: the one-time pairing code is exchanged for
 * a bearer token (POST /oauth/token) and WebSockets use short-lived tickets.
 * One field takes the whole pairing link (it also carries the launcher's
 * control API) or a bare code next to the server URL.
 */
export function ConnectPage() {
  const navigate = useNavigate();
  const suggested = useSuggestedServerUrl();
  const [host, setHost] = useState<string | null>(null);
  const [secret, setSecret] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { pairCommand } = launcherCli();
  const parsed = parsePairingInput(secret, host ?? suggested);
  const shownHost = parsed.kind === "link" ? parsed.host : (host ?? suggested);
  const refusal = parsed.kind === "link" ? pairingRefusal({ pairingUrl: parsed.pairingUrl }) : pairingRefusal({ host: shownHost });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (parsed.kind === "empty") return;
    if (parsed.kind === "invalid") {
      setError(parsed.error);
      return;
    }
    setPending(true);
    setError(null);
    // A link's one-time launcher ticket is swapped first, so a refused one spends no pairing code.
    let control: { readonly url: string; readonly token: string } | null = null;
    if (parsed.kind === "link" && parsed.control) {
      const redeemed = await redeemLinkControl(parsed.control, launcherCli().openCommand);
      if (!redeemed.ok) {
        setPending(false);
        setError(redeemed.error);
        return;
      }
      control = redeemed.control;
    }
    const input = parsed.kind === "link" ? { pairingUrl: parsed.pairingUrl } : { host: parsed.host, pairingCode: parsed.code };
    const result = await runCommand(t3.servers.pair, input);
    setPending(false);
    if (!result.ok) {
      setError(humanizePairingError(result.error, { pairCommand, kind: parsed.kind === "link" ? "link" : "code" }));
      return;
    }
    if (control !== null) setLauncherControl(result.value, control);
    setActiveEnvironment(result.value);
    void refreshLauncher();
    setSecret("");
    void navigate({ to: afterPairing() });
  };

  return (
    <>
      <PageHeader noDetailsToggle subtitle="Pair this browser with an OpenBots server" title="Connect" />
      <PageBody narrow>
        <div className="grid gap-6" data-testid="connect-page">
          <ConnectionNotice />
          <form
            className="grid gap-4 rounded-xl border border-border-soft bg-surface p-5 shadow-card max-md:p-4"
            data-testid="connect-form"
            onSubmit={(event) => void submit(event)}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="pairing-secret">Pairing link or code</Label>
              {/* A link or a code: no capitals, no autocorrect; return connects. */}
              <Input
                autoCapitalize="none"
                autoComplete="one-time-code"
                autoCorrect="off"
                autoFocus
                className={PHONE_INPUT}
                enterKeyHint="go"
                id="pairing-secret"
                onChange={(event) => {
                  setSecret(event.target.value);
                  setError(null);
                }}
                placeholder={`${window.location.origin}/pair?host=…#token=…   or   KA4TZEYL23NP`}
                spellCheck={false}
                value={secret}
              />
              <p className="text-xs text-muted-foreground">
                The link carries the server, a one-time code (15 min) and the launcher's control token. Print one on the server:
              </p>
              <CommandLine className="max-w-md" command={pairCommand} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="server-url">Server URL</Label>
              {/* inputMode, not type="url": a bare host:port is valid here and must not fail form validation. */}
              <Input
                autoCapitalize="none"
                autoCorrect="off"
                className={PHONE_INPUT}
                disabled={parsed.kind === "link"}
                enterKeyHint="go"
                id="server-url"
                inputMode="url"
                onChange={(event) => setHost(event.target.value)}
                placeholder="http://127.0.0.1:4773"
                spellCheck={false}
                value={shownHost}
              />
              <p className="text-xs text-muted-foreground">
                {parsed.kind === "link"
                  ? "Taken from the link."
                  : import.meta.env.DEV
                    ? "Only needed with a bare code. Use the OpenBots server (4773 in dev), never another app's server."
                    : "Only needed with a bare code."}
              </p>
            </div>
            {refusal || error ? (
              <p className="text-sm text-destructive-foreground" data-testid="connect-error" role="alert">
                {refusal ?? error}
              </p>
            ) : null}
            <div className="flex items-center justify-end gap-3">
              <span className="text-xs text-faint max-md:hidden">
                <Kbd>Enter</Kbd> to connect
              </span>
              <Button className={PHONE_TAP} data-testid="connect-submit" disabled={pending || parsed.kind === "empty" || refusal !== null} type="submit">
                {pending ? "Connecting…" : "Connect"}
              </Button>
            </div>
          </form>
          <section className="grid gap-2">
            <h2 className="px-1 text-[11.5px] font-medium text-faint">Saved servers</h2>
            <ServerList empty={<p className="px-1 text-sm text-muted-foreground">None yet. This browser remembers every server it pairs with.</p>} />
          </section>
        </div>
      </PageBody>
    </>
  );
}
