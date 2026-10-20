/**
 * Apps in one tap (2026-10-20, the owner: "Why do I have to run commands?"). Connect apps always
 * shows the grid; the first Connect or Add sets apps up in the background (`ensureAppsOn`: the
 * launcher installs the pinned Executor release and starts it), one quiet line says how far that
 * is (`AppsSetupLine`), and a computer that can't run apps gets one plain line and "Use another
 * computer" (`UseAnotherComputerDialog`; running them there is coming soon). Adding apps inside
 * OpenBots: the one-tap vendor apps (bot-kit MCP_PRESETS: Add puts the app in and goes straight to
 * its sign-in), the catalog feed when one is set, or a custom MCP server. Adding an app gives it to
 * no Bot: that stays the Bot's Apps page or a chat's card. No command anywhere.
 */
import { addAppErrorText, appsElsewhere, appsSetupLine, customAppUrlProblem, localOriginLine, MCP_PRESETS, NO_PRESET_LINE, remoteHostProblem } from "@open-bots/bot-kit/connectors";
import type { AvailableAppEntry, CatalogApp, ExecutorStatus } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Input } from "@open-bots/bot-ui/components/input";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { ExternalLinkIcon, PlusIcon, SearchIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { addCatalogApp, addCustomApp, connectRemoteComputer, ensureAppsOn, executorDashboardLink, readConnectorCatalog, releaseHeldApp, turnOnApps, useAvailableApps } from "../../lib/connectors";
import { PHONE_INPUT } from "../connection/ui";
import { AppMark, PHONE_TAP, Section, SmallButton } from "./parts";
import { startAppConnect } from "./useConnectFlow";

/**
 * While apps set up: "Setting up apps… 40%". A computer that can't run them (or whose setup failed):
 * one plain line, "Use another computer" and, after a failed download, Try again. Else nothing.
 */
export function AppsSetupLine(props: { readonly status: ExecutorStatus | null }) {
  const [remote, setRemote] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const setting = appsSetupLine(props.status);
  const elsewhere = appsElsewhere(props.status);
  if (setting !== null) {
    return (
      <p className="inline-flex items-center gap-2 px-1 text-xs text-muted-foreground" data-progress={props.status?.turnOn?.progress ?? 0} data-testid="apps-setting-up" role="status">
        <Spinner className="size-3.5" /> {setting}
      </p>
    );
  }
  if (elsewhere === null) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1" data-kind={elsewhere.kind} data-testid="apps-elsewhere">
      <p className="min-w-0 flex-1 text-xs text-muted-foreground max-md:text-[13.5px]" title={elsewhere.detail || undefined}>
        {elsewhere.line}
      </p>
      {elsewhere.retry ? (
        <SmallButton
          data-testid="apps-retry"
          disabled={retrying}
          onClick={() => {
            setRetrying(true);
            void turnOnApps().finally(() => setRetrying(false));
          }}
          variant="ghost"
        >
          {retrying ? <Spinner className="size-3.5" /> : null} Try again
        </SmallButton>
      ) : null}
      <SmallButton className="rounded-full" data-testid="use-another-computer" onClick={() => setRemote(true)} variant="secondary">
        Use another computer
      </SmallButton>
      <UseAnotherComputerDialog onOpenChange={setRemote} open={remote} />
    </div>
  );
}

/** "Use another computer": a host (user@host) and Connect. Running apps there is coming soon; the launcher says so. */
export function UseAnotherComputerDialog(props: { readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const [host, setHost] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ readonly tone: "info" | "error"; readonly text: string } | null>(null);
  const problem = remoteHostProblem(host);
  const close = (open: boolean) => {
    if (busy) return;
    props.onOpenChange(open);
    if (!open) {
      setHost("");
      setTouched(false);
      setAnswer(null);
    }
  };
  const submit = async () => {
    setTouched(true);
    if (problem) return;
    setBusy(true);
    setAnswer(null);
    const result = await connectRemoteComputer(host.trim());
    setBusy(false);
    setAnswer(result.ok ? { tone: "info", text: result.value.message } : { tone: "error", text: result.error });
  };
  const id = useId();
  return (
    <Dialog onOpenChange={close} open={props.open}>
      <DialogPopup className="max-w-md" data-testid="remote-computer-dialog">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-lg">Use another computer</DialogTitle>
            <DialogDescription>Apps run on a computer you sign in to with SSH. Sign-ins stay on that computer.</DialogDescription>
          </DialogHeader>
          <div className={cn("grid gap-1.5 px-6", PHONE_INPUT)}>
            <label className="text-[13px] font-medium text-strong max-md:text-[15px]" htmlFor={id}>
              Computer
            </label>
            <Input autoCapitalize="none" autoComplete="off" data-testid="remote-host" id={id} maxLength={300} onChange={(event) => setHost(event.currentTarget.value)} placeholder="me@desktop.local" spellCheck={false} value={host} />
            {touched && problem ? (
              <p className="text-[12px] text-destructive-foreground max-md:text-[13.5px]" data-testid="remote-host-error">
                {problem}
              </p>
            ) : null}
            {answer ? (
              <p className={cn("text-[13px]", answer.tone === "error" ? "text-destructive-foreground" : "text-muted-foreground")} data-testid="remote-result" role={answer.tone === "error" ? "alert" : "status"}>
                {answer.text}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button disabled={busy} onClick={() => close(false)} type="button" variant="ghost">
              {answer?.tone === "info" ? "Done" : "Cancel"}
            </Button>
            <Button data-testid="remote-connect" disabled={busy} type="submit">
              {busy ? <Spinner className="size-4" /> : null} Connect
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/**
 * One tap from a preset or an added app's tile: apps set up if they aren't, the app added, then
 * straight to its sign-in page (Notion, Linear and Atlassian sign in with OAuth).
 */
async function connectPreset(preset: (typeof MCP_PRESETS)[number]): Promise<{ readonly error: string | null; readonly name?: string; readonly needsAccount?: boolean }> {
  const on = await ensureAppsOn();
  if (!on.ok) return { error: on.error };
  const added = await addCustomApp(preset.name, preset.url);
  if (!added.ok) return { error: addAppErrorText(added) };
  const app: CatalogApp | undefined = (await readConnectorCatalog())?.apps.find((candidate) => candidate.id === added.value.app.id || candidate.slug === added.value.app.slug);
  const requirement = app?.requirements[0]?.name ?? null;
  if (app && requirement && added.value.app.needsAccount) await startAppConnect(app, requirement);
  return { error: null, name: added.value.app.name, needsAccount: added.value.app.needsAccount };
}

/**
 * "Add an app": the one-tap vendor apps (Connect: set up, add, sign in), the catalog feed once apps
 * are on (search once it's long), and Add a custom app. `onAdded(slug)` lets the page point at the
 * new row ("Connect it below"). Shown before apps are set up too: the first tap sets them up.
 */
export function AddApps(props: {
  readonly status: ExecutorStatus;
  readonly existing?: ReadonlyArray<string>;
  readonly onAdded: (name: string, needsAccount: boolean, note?: string) => void;
  /** The page's own search (Connect apps): it filters the catalog too, and this section has no second field. */
  readonly query?: string | undefined;
}) {
  // Adding apps is the computer's (the launcher's routes are admin): a phone isn't offered it.
  const phone = useIsPhoneCredential();
  const on = props.status.configured && props.status.reachable;
  const available = useAvailableApps(!phone && on);
  const listing = "value" in available ? available.value : null;
  const [ownQuery, setQuery] = useState("");
  const query = props.query ?? ownQuery;
  /** The custom app form, open (empty, or filled from a preset). */
  const [custom, setCustom] = useState<{ readonly name: string; readonly url: string } | null>(null);
  const entries = (listing?.entries ?? []).filter((entry) => `${entry.name} ${entry.description} ${entry.category ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  const realExecutor = props.status.mode !== "fake" && on;
  /** The preset being connected (one tap), and a preset's failure. */
  const [connecting, setConnecting] = useState<string | null>(null);
  const [presetError, setPresetError] = useState<{ readonly id: string; readonly text: string } | null>(null);
  const connect = async (preset: (typeof MCP_PRESETS)[number]) => {
    setConnecting(preset.id);
    setPresetError(null);
    const result = await connectPreset(preset);
    setConnecting(null);
    if (result.error !== null) return setPresetError({ id: preset.id, text: result.error });
    if (result.name !== undefined) props.onAdded(result.name, result.needsAccount ?? false);
  };
  // A preset Executor's catalog lists, or one added already, isn't offered twice.
  const taken = new Set([...(listing?.entries ?? []).map((entry) => entry.name.toLowerCase()), ...(props.existing ?? []).map((name) => name.toLowerCase())]);
  const presets = MCP_PRESETS.filter((preset) => !taken.has(preset.name.toLowerCase()) && !taken.has(preset.id) && preset.name.toLowerCase().includes(query.trim().toLowerCase()));
  if (phone) {
    return (
      <p className="px-1 text-sm text-muted-foreground" data-testid="add-apps-phone">
        Add apps from your computer.
      </p>
    );
  }
  return (
    <Section
      actions={
        // Quiet beside the soft Add pills: T3's ghost xs at every width (its ::after keeps a 44px tap on a phone).
        <Button data-testid="add-custom-app" onClick={() => setCustom({ name: "", url: "" })} size="xs" variant="ghost">
          <PlusIcon /> Add a custom app
        </Button>
      }
      grid
      testId="add-apps"
      title="Add an app"
    >
      {props.query === undefined && (listing?.entries.length ?? 0) > 8 ? (
        <label className="col-span-full flex items-center gap-2 py-2.5">
          <SearchIcon aria-hidden="true" className="size-4 text-faint" />
          <input
            aria-label="Search apps"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-foreground outline-none placeholder:text-faint max-md:text-[16px]"
            data-testid="add-apps-search"
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Search apps"
            value={query}
          />
        </label>
      ) : null}
      {!on ? null : listing === null ? (
        available.status === "error" ? (
          <p className="col-span-full py-3 text-[13px] text-destructive-foreground" role="alert">
            {available.error}
          </p>
        ) : (
          <p className="col-span-full inline-flex items-center gap-2 py-3 text-[13px] text-muted-foreground">
            <Spinner className="size-4" /> Loading the catalog
          </p>
        )
      ) : listing.entries.length === 0 ? null : entries.length === 0 ? (
        // The one place the Executor-only apps are explained: when a search finds none (calm-ui §1.7).
        <p className="col-span-full py-3.5 text-xs text-muted-foreground" data-testid="no-preset-line">
          No app matches “{query.trim()}”. {NO_PRESET_LINE}
        </p>
      ) : (
        entries.map((entry) => <CatalogEntryRow entry={entry} key={entry.id} onAdded={props.onAdded} />)
      )}
      {/* One tap: vendor-run MCP servers that sign in with OAuth (bot-kit MCP_PRESETS, each from the vendor's docs). */}
      {presets.map((preset) => (
        <div className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2.5" data-preset={preset.id} data-testid="mcp-preset" key={preset.id}>
          <AppMark className="rounded-xl" slug={preset.id} size={40} />
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-strong">{preset.name}</div>
            <div className="truncate text-xs text-muted-foreground" title={preset.url}>
              Run by {preset.name.split(" ")[0]} · sign in with your account
            </div>
          </div>
          <SmallButton aria-label={`Connect ${preset.name}`} className="rounded-full" data-testid="mcp-preset-connect" disabled={connecting !== null} onClick={() => void connect(preset)} variant="secondary">
            {connecting === preset.id ? <Spinner className="size-3.5" /> : null} {connecting === preset.id ? "Connecting…" : "Connect"}
          </SmallButton>
          {presetError?.id === preset.id ? (
            <p className="col-span-2 col-start-2 text-xs text-destructive-foreground" data-testid="mcp-preset-error" role="alert">
              {presetError.text}
            </p>
          ) : null}
        </div>
      ))}
      {realExecutor ? (
        <div className="col-span-full pt-1">
          <OpenDashboard />
        </div>
      ) : null}
      <CustomAppDialog initial={custom} key={custom === null ? "closed" : `${custom.name}|${custom.url}`} onAdded={props.onAdded} onOpenChange={(open) => (open ? undefined : setCustom(null))} open={custom !== null} />
    </Section>
  );
}

function CatalogEntryRow(props: { readonly entry: AvailableAppEntry; readonly onAdded: (name: string, needsAccount: boolean, note?: string) => void }) {
  const { entry } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    setBusy(true);
    setError(null);
    const result = await addCatalogApp(entry.id);
    setBusy(false);
    if (!result.ok) return setError(addAppErrorText(result));
    props.onAdded(result.value.app.name, result.value.app.needsAccount);
  };
  const signIn = entry.auth[0]?.kind === "oauth2" ? "Sign in" : entry.auth.length > 0 ? "API key" : "No sign-in";
  return (
    <div className="grid grid-cols-[40px_minmax(0,1fr)] items-center gap-3 py-2.5" data-entry={entry.id} data-testid="catalog-entry">
      <AppMark className="rounded-xl" slug={entry.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")} size={40} />
      <div className="grid min-w-0 gap-1">
        <div className="flex min-w-0 items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-strong">{entry.name}</div>
            <div className="truncate text-xs text-muted-foreground" title={entry.description}>
              {[entry.description, signIn].filter(Boolean).join(" · ")}
            </div>
          </div>
          {entry.added ? (
            <span className="shrink-0 text-[12px] text-muted-foreground" data-testid="catalog-entry-added">
              Added
            </span>
          ) : (
            <SmallButton aria-label={`Add ${entry.name}`} className="rounded-full" data-testid="catalog-entry-add" disabled={busy} onClick={() => void add()} variant="secondary">
              {busy ? <Spinner className="size-3.5" /> : null} {busy ? "Adding…" : "Add"}
            </SmallButton>
          )}
        </div>
        {error ? (
          <p className="text-[12px] text-destructive-foreground" data-testid="catalog-entry-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Field(props: { readonly label: string; readonly hint?: ReactNode; readonly error?: string | null; readonly children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label className="text-[13px] font-medium text-strong max-md:text-[15px]" htmlFor={id}>
        {props.label}
      </label>
      {props.children(id)}
      {props.error ? (
        <p className="text-[12px] text-destructive-foreground max-md:text-[13.5px]" data-testid="custom-app-field-error">
          {props.error}
        </p>
      ) : props.hint ? (
        <p className="text-[12px] text-muted-foreground max-md:text-[13.5px]">{props.hint}</p>
      ) : null}
    </div>
  );
}

/** A custom app from an MCP server URL, checked as you type; the launcher checks it again and Executor tries the server. */
function CustomAppDialog(props: {
  readonly open: boolean;
  /** A preset's name and URL (one tap), or empty. */
  readonly initial: { readonly name: string; readonly url: string } | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onAdded: (name: string, needsAccount: boolean, note?: string) => void;
}) {
  const [name, setName] = useState(props.initial?.name ?? "");
  const [url, setUrl] = useState(props.initial?.url ?? "");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<"setup" | "check">("check");
  const [error, setError] = useState<string | null>(null);
  const urlProblem = customAppUrlProblem(url);
  const nameProblem = name.trim().length === 0 ? "Give it a name." : null;
  const close = (open: boolean) => {
    if (busy) return;
    props.onOpenChange(open);
    if (!open) {
      setName("");
      setUrl("");
      setTouched(false);
      setError(null);
    }
  };
  const submit = async () => {
    setTouched(true);
    if (urlProblem || nameProblem) return;
    setBusy(true);
    setError(null);
    // One tap: the first Add sets apps up first (the page shows how far).
    setStage("setup");
    const on = await ensureAppsOn();
    setStage("check");
    if (!on.ok) {
      setBusy(false);
      return setError(on.error);
    }
    const result = await addCustomApp(name, url);
    setBusy(false);
    if (!result.ok) return setError(addAppErrorText(result));
    props.onAdded(result.value.app.name, result.value.app.needsAccount, result.value.localOrigin ? localOriginLine(result.value.localOrigin) : undefined);
    props.onOpenChange(false);
    setName("");
    setUrl("");
    setTouched(false);
  };
  return (
    <Dialog onOpenChange={close} open={props.open}>
      <DialogPopup data-testid="custom-app-dialog">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-lg">Add a custom app</DialogTitle>
            <DialogDescription>
              Any app with an MCP server. OpenBots checks the server first, and you sign in if it needs one. No Bot gets it until you give it access.
            </DialogDescription>
          </DialogHeader>
          <div className={cn("grid gap-4 px-6", PHONE_INPUT)}>
            <Field error={touched ? nameProblem : null} label="Name">
              {(id) => <Input autoComplete="off" data-testid="custom-app-name" id={id} maxLength={120} onChange={(event) => setName(event.currentTarget.value)} placeholder="Team wiki" value={name} />}
            </Field>
            <Field error={touched || url.length > 8 ? urlProblem : null} hint="https://, or http:// for a server on this computer." label="MCP server URL">
              {(id) => (
                <Input
                  autoCapitalize="none"
                  autoComplete="off"
                  data-testid="custom-app-url"
                  id={id}
                  inputMode="url"
                  maxLength={2048}
                  onChange={(event) => setUrl(event.currentTarget.value)}
                  placeholder="https://example.com/mcp"
                  spellCheck={false}
                  value={url}
                />
              )}
            </Field>
            {error ? (
              <p className="text-[13px] text-destructive-foreground" data-testid="custom-app-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button disabled={busy} onClick={() => close(false)} type="button" variant="ghost">
              Cancel
            </Button>
            <Button data-testid="custom-app-submit" disabled={busy} type="submit">
              {busy ? <Spinner className="size-4" /> : null} {busy ? (stage === "setup" ? "Setting up apps…" : "Checking server…") : "Add app"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/**
 * Apps held back from every Bot: Executor made one under a name a Bot's grant uses and OpenBots
 * couldn't remove it. The owner removes it in Executor, then Check again gives the name back.
 */
export function HeldApps(props: { readonly status: ExecutorStatus }) {
  const held = props.status.heldApps ?? [];
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (held.length === 0) return null;
  const check = async (slug: string) => {
    setBusy(slug);
    setError(null);
    const result = await releaseHeldApp(slug);
    setBusy(null);
    if (!result.ok) setError(result.error);
  };
  return (
    <div className="grid gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-[13px] text-destructive-foreground" data-testid="held-apps" role="alert">
      {held.map((app) => (
        <div className="grid gap-1.5" data-slug={app.slug} data-testid="held-app" key={app.slug}>
          <span>
            <span className="font-semibold">Remove “{app.name}” in the apps dashboard.</span> It took the name {app.slug}, which a Bot's grant uses, and OpenBots couldn't remove it. Until you do, no Bot gets {app.slug}.
          </span>
          {app.slug === "*" ? null : (
            <span className="flex flex-wrap items-center gap-2">
              <SmallButton data-testid="held-app-check" disabled={busy !== null} onClick={() => void check(app.slug)} variant="outline">
                {busy === app.slug ? <Spinner className="size-3.5" /> : null} I removed it, check again
              </SmallButton>
              {props.status.mode !== "fake" && props.status.reachable ? <OpenDashboard /> : null}
            </span>
          )}
        </div>
      ))}
      {error ? <span data-testid="held-app-error">{error}</span> : null}
    </div>
  );
}

/** Advanced: Executor's own dashboard (a one-use pairing link), for what OpenBots doesn't do. */
export function OpenDashboard() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    setBusy(true);
    const link = await executorDashboardLink("/apps");
    setBusy(false);
    if (!link.ok) {
      tab?.close();
      return setError(link.error);
    }
    if (tab) tab.location.href = link.value.url;
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
      <span>Advanced:</span>
      <button className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground disabled:opacity-60 max-md:min-h-11" data-testid="open-executor" disabled={busy} onClick={() => void open()} type="button">
        Open the apps dashboard <ExternalLinkIcon aria-hidden="true" className="size-3" />
      </button>
      {error ? <span className="text-destructive-foreground">{error}</span> : null}
    </span>
  );
}
