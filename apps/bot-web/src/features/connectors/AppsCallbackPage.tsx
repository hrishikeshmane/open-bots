/**
 * OpenBots' own sign-in return page (docs/design/apps-v2.md §2.1 step 3), `/apps/callback`, no shell:
 * the service sends the browser here (`?code=…&state=…`, or `?error=…`). It hands its own URL to the
 * launcher (`completeSignIn`: Executor finds the sign-in by its state and finishes it), takes the
 * code out of the address bar, says how it went (the wordmark, the app's icon, one line), tells the
 * Connect apps dialog over BroadcastChannel("openbots:apps"), and closes itself after 1.5 s. A tab
 * that went itself (the popup was blocked) goes back to `/apps?app=<id>`. On a failure: the plain
 * line and Back to OpenBots.
 */
import { signInErrorLine } from "@open-bots/bot-kit/connectors";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { CircleCheckIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { APP_NAME } from "../../app/version";
import { completeSignIn, useConnectorCatalog } from "../../lib/connectors";
import { AppMark } from "./parts";
import { RETURN_KEY, SIGN_IN_CHANNEL, type SignInMessage } from "./useConnectFlow";

type Outcome = { readonly kind: "working" } | { readonly kind: "done"; readonly app: string | null; readonly appName: string | null; readonly account: string } | { readonly kind: "failed"; readonly app: string | null; readonly appName: string | null; readonly line: string; readonly quiet: boolean };

const CLOSE_AFTER_MS = 1_500;

function readReturn(): { readonly app: string; readonly path: string } | null {
  try {
    const raw = window.sessionStorage.getItem(RETURN_KEY);
    window.sessionStorage.removeItem(RETURN_KEY);
    const value = raw === null ? null : (JSON.parse(raw) as { app?: unknown; path?: unknown });
    return typeof value?.app === "string" && typeof value.path === "string" && value.path.startsWith("/apps") ? { app: value.app, path: value.path } : null;
  } catch {
    return null;
  }
}

export function AppsCallbackPage() {
  const [outcome, setOutcome] = useState<Outcome>({ kind: "working" });
  const started = useRef(false);
  const back = useRef<{ readonly app: string; readonly path: string } | null>(null);
  const catalog = useConnectorCatalog();

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const href = window.location.href;
    // The code and state go from the address bar (and history) at once.
    window.history.replaceState(null, "", "/apps/callback");
    back.current = readReturn();
    const tell = (message: SignInMessage) => {
      if (typeof BroadcastChannel === "undefined") return;
      const channel = new BroadcastChannel(SIGN_IN_CHANNEL);
      channel.postMessage(message);
      channel.close();
    };
    void completeSignIn(href).then((result) => {
      if (result.ok) {
        const app = result.value.app ?? null;
        setOutcome({ kind: "done", app, appName: result.value.appName ?? null, account: result.value.account.label });
        if (app !== null) tell({ type: "signed-in", app, account: result.value.account, ...(result.value.connection ? { connection: result.value.connection } : {}) });
        window.setTimeout(() => {
          if (back.current !== null) window.location.replace(back.current.path);
          else window.close();
        }, CLOSE_AFTER_MS);
        return;
      }
      const detail = result.detail ?? {};
      const app = typeof detail.app === "string" ? detail.app : (back.current?.app ?? null);
      const appName = typeof detail.appName === "string" ? detail.appName : null;
      const line = signInErrorLine(result.code, { app: appName ?? "The app", provider: appName ?? "" });
      setOutcome({ kind: "failed", app, appName, line: line.line, quiet: line.quiet === true });
      tell({ type: "sign-in-failed", app, code: result.code, ...(result.raw ? { raw: result.raw } : {}), ...(typeof detail.connection === "string" ? { connection: detail.connection } : {}) });
    });
  }, []);

  // The window's title says it too (a popup's title bar; QA reads it across the page's origin change).
  useEffect(() => {
    document.title = outcome.kind === "working" ? `Connecting… · ${APP_NAME}` : outcome.kind === "done" ? `${outcome.appName ?? "App"} is connected · ${APP_NAME}` : `${outcome.line} · ${APP_NAME}`;
  }, [outcome]);
  const apps = "value" in catalog ? (catalog.value?.apps ?? []) : [];
  const app = outcome.kind === "working" ? null : (apps.find((candidate) => candidate.id === outcome.app) ?? null);
  const name = outcome.kind === "working" ? null : (outcome.appName ?? app?.name ?? null);
  const leave = () => {
    if (back.current !== null) return window.location.replace(back.current.path);
    window.close();
    // A tab the script didn't open stays: go home instead.
    window.setTimeout(() => window.location.replace("/apps"), 200);
  };
  return (
    <main className="grid min-h-dvh place-items-center bg-canvas p-6" data-state={outcome.kind} data-testid="apps-callback">
      <div className="grid w-full max-w-xs justify-items-center gap-4 text-center">
        <p className="text-sm font-semibold tracking-tight text-strong">{APP_NAME}</p>
        {app ? <AppMark className="rounded-xl" icons={app.icons} size={40} slug={app.slug} /> : null}
        {outcome.kind === "working" ? (
          <p className="inline-flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Spinner className="size-4" /> {name ? `Connecting ${name}…` : "Connecting…"}
          </p>
        ) : outcome.kind === "done" ? (
          <div className="grid gap-1" role="status">
            <p className="inline-flex items-center justify-center gap-1.5 text-sm font-medium text-strong">
              <CircleCheckIcon aria-hidden="true" className="enter-pop size-4 text-success" /> {name ? `${name} is connected` : "Connected"}
            </p>
            <p className="text-xs text-muted-foreground" data-testid="apps-callback-account">
              as {outcome.account}
            </p>
            <p className="text-xs text-muted-foreground">You can close this window.</p>
          </div>
        ) : (
          <div className="grid gap-3">
            <p className="text-sm font-medium text-strong">{name ? `${name} didn't connect` : "It didn't connect"}</p>
            <p className={outcome.quiet ? "text-xs text-muted-foreground" : "text-xs text-destructive-foreground"} data-testid="apps-callback-error" role="alert">
              {outcome.line}
            </p>
            <Button className="justify-self-center" data-testid="apps-callback-back" onClick={leave} size="sm" variant="outline">
              Back to {APP_NAME}
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}
