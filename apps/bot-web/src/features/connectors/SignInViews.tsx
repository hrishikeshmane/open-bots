/**
 * Two views of Connect apps for signing in without a browser page of ours (docs/design/apps-v2.md §2):
 *
 *   KeyFormView        a key or credentials: one field per field of the app's method (secrets as
 *                      password inputs), where to find it, that it stays on this computer; Connect
 *                      checks it with the service first ("Checking…"), and a key it couldn't check
 *                      may go anyway. With a browser sign-in too: Sign in · Use a key (sign-in first).
 *   SignInKeyView      Google's (or Microsoft's) one-time sign-in key: a guided card of three steps
 *                      (T3's SettingsGroup rows): make it in the console, add this redirect address
 *                      (copy), paste the Client ID and secret; Save and sign in goes on to the
 *                      browser sign-in. Google's redirect_uri_mismatch reopens it at step 2.
 */
import { REDIRECT_MISMATCH_LINE, SIGN_IN_KEY_COPY, signInMethods } from "@open-bots/bot-kit/connectors";
import type { CatalogApp } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@open-bots/bot-ui/components/collapsible";
import { Input } from "@open-bots/bot-ui/components/input";
import { SettingsGroup } from "@open-bots/bot-ui/components/SettingsGroup";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Toggle, ToggleGroup } from "@open-bots/bot-ui/components/toggle-group";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { ChevronRightIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { cancelConnect, saveSignInKey, useConnectorCatalog, useSignInKeys } from "../../lib/connectors";
import { PHONE_INPUT } from "../connection/ui";
import { popView } from "./dialogStore";
import { AppMark } from "./parts";
import { openSignInPopup, readFlow, setFlowFailed, startAppConnect, submitAppKey, useConnectFlow } from "./useConnectFlow";

function Field(props: { readonly label: string; readonly hint?: ReactNode; readonly error?: string | null; readonly children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label className="text-13 font-medium text-strong max-md:text-15" htmlFor={id}>
        {props.label}
      </label>
      {props.children(id)}
      {props.error ? (
        <p className="text-12 text-destructive-foreground max-md:text-13.5" data-testid="field-error">
          {props.error}
        </p>
      ) : props.hint ? (
        <p className="text-12 text-muted-foreground max-md:text-13.5">{props.hint}</p>
      ) : null}
    </div>
  );
}

/**
 * The app a view is about, from the catalog (null while it loads). Apps that stop or start again
 * are listed as none for a moment: the app last seen stays, and with it the form being filled in.
 */
function useApp(appId: string | null): CatalogApp | null {
  const catalog = useConnectorCatalog();
  const listed = "value" in catalog ? (catalog.value?.apps.find((app) => app.id === appId) ?? null) : null;
  const [seen, setSeen] = useState<CatalogApp | null>(null);
  if (listed !== null && listed !== seen) setSeen(listed);
  return listed ?? (seen?.id === appId ? seen : null);
}

/** A field's label inside a sentence: "Token" is "token"; "API key" and "Client ID" keep their capitals. */
const inSentence = (label: string) => (/^[A-Z][a-z]/.test(label) ? label[0]!.toLowerCase() + label.slice(1) : label);

export function KeyFormView(props: { readonly appId: string }) {
  const app = useApp(props.appId);
  const requirement = app?.requirements[0] ?? null;
  const { flow, start, cancel } = useConnectFlow(app, requirement?.name ?? null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ readonly line: string; readonly anyway: boolean } | null>(null);
  const [touched, setTouched] = useState(false);
  if (app === null || flow.status !== "fields") {
    return flow.status === "done" ? (
      <p className="px-1 text-sm text-success-foreground" data-testid="key-form-done" role="status">
        {app?.name ?? "The app"} is connected{flow.account ? ` as ${flow.account.label}` : ""}.
      </p>
    ) : (
      <p className="inline-flex items-center gap-2 px-1 text-sm text-muted-foreground">
        <Spinner className="size-4" /> Loading
      </p>
    );
  }
  const methods = signInMethods(requirement);
  const browser = methods.find((method) => method.type === "oauth2" && method.grant !== "client_credentials") ?? null;
  const missing = flow.fields.filter((field) => field.required && (values[field.name] ?? "").trim().length === 0);
  const submit = async (check: boolean) => {
    setTouched(true);
    if (missing.length > 0) return;
    setBusy(true);
    setProblem(null);
    const outcome = await submitAppKey(app, Object.fromEntries(flow.fields.map((field) => [field.name, values[field.name] ?? ""])), { check });
    setBusy(false);
    if (outcome.status === "failed") return setProblem({ line: outcome.error, anyway: outcome.action === "connect-anyway" });
    popView();
  };
  return (
    <form
      className="grid gap-5"
      data-testid="key-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(true);
      }}
    >
      <div className="flex items-center gap-3">
        <AppMark className="rounded-xl" icons={app.icons} size={40} slug={app.slug} />
        <div className="min-w-0">
          <h3 className="truncate text-base font-semibold text-strong">Connect {app.name}</h3>
          <p className="text-xs text-muted-foreground">Get this from your {flow.providerName} account settings.</p>
        </div>
      </div>
      {browser ? (
        <ToggleGroup
          aria-label="How to connect"
          onValueChange={(value) => {
            if (value[0] !== "browser") return;
            void cancel().then(() => start(flow.account ? { method: browser.method, account: flow.account } : { method: browser.method }));
          }}
          value={["key"]}
          variant="pill"
        >
          <Toggle data-testid="key-form-browser" value="browser">
            Sign in
          </Toggle>
          <Toggle data-testid="key-form-key" value="key">
            Use a key
          </Toggle>
        </ToggleGroup>
      ) : null}
      <div className={cn("grid gap-4", PHONE_INPUT)}>
        {flow.fields.map((field) => (
          <Field error={touched && missing.includes(field) ? `Paste the ${inSentence(field.label)}.` : null} hint={field.hint} key={field.name} label={field.label}>
            {(id) => (
              <Input
                autoCapitalize="none"
                autoComplete="off"
                data-field={field.name}
                data-testid="key-field"
                id={id}
                onChange={(event) => setValues({ ...values, [field.name]: event.currentTarget.value })}
                spellCheck={false}
                type={field.secret ? "password" : "text"}
                value={values[field.name] ?? ""}
              />
            )}
          </Field>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">It stays on this computer. Bots never see it.</p>
      {problem ? (
        <p className="text-13 text-destructive-foreground" data-testid="key-form-error" role="alert">
          {problem.line}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        {problem?.anyway ? (
          <Button data-testid="key-form-anyway" disabled={busy} onClick={() => void submit(false)} type="button" variant="ghost">
            Connect anyway
          </Button>
        ) : null}
        <Button data-testid="key-form-connect" disabled={busy} type="submit">
          {busy ? <Spinner className="size-4" /> : null} {busy ? "Checking…" : "Connect"}
        </Button>
      </div>
    </form>
  );
}

function Step(props: { readonly n: 1 | 2 | 3; readonly title: string; readonly current: boolean; readonly children: ReactNode; readonly id?: string }) {
  return (
    <div className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3 px-3 py-3.5 sm:px-4" data-current={props.current || undefined} data-step={props.n} data-testid="sign-in-key-step" id={props.id}>
      <span className={cn("grid size-6 place-items-center rounded-full text-xs font-semibold", props.current ? "bg-primary text-primary-foreground" : "bg-control text-muted-foreground")}>{props.n}</span>
      <div className="grid min-w-0 gap-2">
        <h4 className="pt-0.5 text-sm font-medium text-strong">{props.title}</h4>
        {props.children}
      </div>
    </div>
  );
}

export function SignInKeyView(props: { readonly family: "google" | "microsoft"; readonly appId: string | null; readonly step?: 1 | 2 | 3 }) {
  const copy = SIGN_IN_KEY_COPY[props.family];
  const app = useApp(props.appId);
  const keys = useSignInKeys();
  const stored = ("value" in keys ? (keys.value?.keys ?? []) : []).find((key) => key.family === props.family) ?? null;
  const flow = props.appId === null ? null : readFlow(props.appId);
  // The exact return address: the sign-in that asked for the key says it; else this tab's own.
  const redirectUri = flow?.status === "needs-key" ? flow.redirectUri : `${window.location.origin}/apps/callback`;
  const mismatch = props.step === 2;
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copyAddress = async () => {
    await navigator.clipboard.writeText(redirectUri).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1_500);
  };
  const save = async () => {
    if (clientId.trim().length === 0 || (props.family === "google" && clientSecret.trim().length === 0)) return setError("Paste the Client ID and Client secret.");
    setBusy(true);
    setError(null);
    // The window opens now, during the click; the sign-in goes on in it once the key is saved.
    const requirement = app?.requirements[0] ?? null;
    const popup = app !== null && requirement !== null ? openSignInPopup(requirement.providerName) : null;
    const saved = await saveSignInKey(props.family, clientId, clientSecret);
    if (!saved.ok) {
      popup?.close();
      setBusy(false);
      return setError(saved.error);
    }
    setBusy(false);
    if (app === null || requirement === null) return popView();
    const account = flow?.status === "needs-key" ? flow.account : null;
    if (flow?.status === "needs-key") void cancelConnect(flow.connection);
    popView();
    await startAppConnect(app, requirement.name, { popup, ...(account ? { account } : {}) }).catch(() => setFlowFailed(app.id, "failed"));
  };
  return (
    <div className="grid gap-4" data-family={props.family} data-testid="sign-in-key">
      <div className="flex items-center gap-3">
        {app ? <AppMark className="rounded-xl" icons={app.icons} size={40} slug={app.slug} /> : null}
        <h3 className="min-w-0 text-base font-semibold text-strong">{copy.title}</h3>
      </div>
      {stored ? (
        <p className="text-xs text-muted-foreground" data-testid="sign-in-key-stored">
          A key is saved ({stored.clientId.slice(0, 12)}…). Saving another replaces it.
        </p>
      ) : null}
      <SettingsGroup>
        <Step current={!mismatch} n={1} title={props.family === "google" ? "Make a sign-in key in Google Cloud" : "Make a sign-in key in Microsoft Entra"}>
          <div className="flex flex-wrap items-center gap-2">
            <Button data-testid="sign-in-key-console" render={<a href={copy.console} rel="noopener noreferrer" target="_blank" />} size="sm" variant="outline">
              {copy.consoleLabel} <ExternalLinkIcon className="size-3.5 opacity-70" />
            </Button>
          </div>
          <Collapsible>
            <CollapsibleTrigger className="group/how inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" data-testid="sign-in-key-how">
              <ChevronRightIcon className="size-3.5 transition-transform group-data-[panel-open]/how:rotate-90 motion-reduce:transition-none" /> Show me how
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <ol className="mt-1.5 grid list-decimal gap-1 ps-5 text-xs text-muted-foreground">
                {copy.howTo.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ol>
            </CollapsiblePanel>
          </Collapsible>
        </Step>
        <Step current={mismatch} id="sign-in-key-address" n={2} title="Add this redirect address">
          {mismatch ? (
            <p className="text-xs text-warning-foreground" data-testid="sign-in-key-mismatch" role="alert">
              {REDIRECT_MISMATCH_LINE}
            </p>
          ) : null}
          <div className="flex items-center gap-2">
            <Input className="font-mono text-xs" data-testid="sign-in-key-redirect" readOnly value={redirectUri} />
            <Button data-testid="sign-in-key-copy" onClick={() => void copyAddress()} size="sm" variant="outline">
              <CopyIcon className="size-3.5" /> {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </Step>
        <Step current={false} n={3} title="Paste the Client ID and Client secret">
          <form
            className={cn("grid gap-3", PHONE_INPUT)}
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <Field label="Client ID">{(id) => <Input autoComplete="off" data-testid="sign-in-key-client-id" id={id} onChange={(event) => setClientId(event.currentTarget.value)} spellCheck={false} value={clientId} />}</Field>
            <Field label="Client secret">{(id) => <Input autoComplete="off" data-testid="sign-in-key-client-secret" id={id} onChange={(event) => setClientSecret(event.currentTarget.value)} spellCheck={false} type="password" value={clientSecret} />}</Field>
            {error ? (
              <p className="text-13 text-destructive-foreground" data-testid="sign-in-key-error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="flex justify-end">
              <Button busy={busy} data-testid="sign-in-key-save" type="submit">
                {busy ? <Spinner className="size-4" /> : null} {app ? "Save and sign in" : "Save"}
              </Button>
            </div>
          </form>
        </Step>
      </SettingsGroup>
      <p className="text-xs text-muted-foreground">{copy.footer}</p>
    </div>
  );
}
