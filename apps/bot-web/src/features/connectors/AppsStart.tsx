/**
 * Apps from nothing, all in the web app (v0.4 M10): Turn on apps (the launcher sets up and
 * starts Executor; a phone is told to do it from the computer), the three steps with the safety
 * model in one line, and adding apps inside OpenBots (Executor's own catalog, or a custom MCP
 * server). Adding an app gives it to no Bot: that stays the Bot's Apps page or a chat's card.
 */
import { addAppErrorText, APPS_INTRO, APPS_SAFETY_LINE, appsHostProblem, appsPower, canTurnOn, CODEX_NO_APPS, CUSTOM_APPS_LINE, customAppUrlProblem, localOriginLine, MCP_PRESETS, NO_PRESET_LINE, type AppsStep } from "@open-bots/bot-kit/connectors";
import type { AvailableAppEntry, ExecutorStatus } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Input } from "@open-bots/bot-ui/components/input";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CheckIcon, ExternalLinkIcon, PlusIcon, SearchIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { launcherCli } from "../../connection/launcherCli";
import { addCatalogApp, addCustomApp, executorDashboardLink, refreshConnectors, releaseHeldApp, turnOnApps, useAvailableApps } from "../../lib/connectors";
import { CommandLine, PHONE_INPUT } from "../connection/ui";
import { AppMark, PHONE_TAP, Section, SmallButton } from "./parts";

/**
 * "Turn on apps", or on a phone "Turn on apps from your computer" (the launcher's route is
 * computer only). Waits while Executor starts (a first start downloads it) and says why it failed.
 */
export function TurnOnApps(props: { readonly status: ExecutorStatus | null; readonly size?: "default" | "sm"; readonly label?: string }) {
  const phone = useIsPhoneCredential();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const power = appsPower(props.status);
  const starting = busy || power === "starting";
  if (phone) {
    return (
      <p className="text-[13px] text-muted-foreground max-md:text-[15px]" data-testid="turn-on-apps-phone">
        Turn on apps from your computer.
      </p>
    );
  }
  // This computer can't run Executor (an old glibc): say so plainly instead of a button that fails.
  const hostProblem = appsHostProblem(props.status);
  if (hostProblem !== null && !starting) {
    return (
      <p className="text-[13px] text-muted-foreground max-md:text-[15px]" data-testid="turn-on-apps-unsupported">
        {hostProblem}.
      </p>
    );
  }
  if (!starting && !canTurnOn(props.status)) return null;
  const run = async () => {
    setBusy(true);
    setError(null);
    const result = await turnOnApps();
    setBusy(false);
    if (!result.ok) setError(addAppErrorText(result));
  };
  const failure = error ?? (power === "failed" ? (props.status?.turnOn?.error ?? null) : null);
  return (
    <div className="grid justify-items-start gap-2">
      <Button className={PHONE_TAP} data-state={starting ? "starting" : power} data-testid="turn-on-apps" disabled={starting} onClick={() => void run()} size={props.size ?? "default"}>
        {starting ? <Spinner className="size-4" /> : null}
        {starting ? "Turning on apps…" : (props.label ?? (power === "off" ? "Turn on apps" : "Start apps again"))}
      </Button>
      {starting ? (
        <p className="text-[12px] text-muted-foreground max-md:text-[13.5px]" data-testid="turn-on-apps-wait" role="status">
          Starting Executor. The first time takes a minute.
        </p>
      ) : failure ? (
        <p className="text-[12px] text-destructive-foreground max-md:text-[13.5px]" data-testid="turn-on-apps-error" role="alert">
          {failure}
        </p>
      ) : null}
    </div>
  );
}

/** The three steps as a short numbered list; done ones get a check, the current one is strong. */
export function AppsSteps(props: { readonly steps: ReadonlyArray<AppsStep>; readonly current: AppsStep["id"] | null; readonly compact?: boolean }) {
  return (
    <ol className={cn("grid gap-3", props.compact && "gap-2.5 sm:grid-cols-3")} data-testid="apps-steps">
      {props.steps.map((step, index) => {
        const current = step.id === props.current;
        return (
          <li className="grid grid-cols-[22px_minmax(0,1fr)] items-start gap-2.5" data-current={current || undefined} data-done={step.done || undefined} data-step={step.id} data-testid="apps-step" key={step.id}>
            <span
              aria-hidden="true"
              className={cn(
                "mt-px grid size-[22px] place-items-center rounded-full text-[11.5px] font-semibold tabular-nums",
                step.done ? "bg-success/12 text-success-foreground" : current ? "bg-strong text-canvas" : "bg-control text-muted-foreground",
              )}
            >
              {step.done ? <CheckIcon className="size-3.5" strokeWidth={2.5} /> : index + 1}
            </span>
            <span className="grid min-w-0 gap-0.5">
              <span className={cn("text-[13.5px] font-medium max-md:text-[15px]", step.done ? "text-muted-foreground" : "text-strong")}>
                {step.title}
                <span className="sr-only">{step.done ? " (done)" : current ? " (next)" : ""}</span>
              </span>
              {props.compact && step.done ? null : <span className="text-[12px] text-muted-foreground max-md:text-[13.5px]">{step.detail}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * This computer can't run Executor (an old glibc): the one way that works, an Executor run elsewhere,
 * as a command to copy and Check again (QA MVP: the steps and five paragraphs, with no action).
 */
function AppsHostProblem(props: { readonly problem: string }) {
  const [checking, setChecking] = useState(false);
  return (
    <section className="grid gap-4 rounded-xl border border-border-soft bg-surface px-6 py-7 shadow-card max-md:px-5" data-testid="apps-start" data-host-problem="">
      <div className="grid max-w-xl gap-2">
        <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-strong">Connect your apps</h2>
        <p className="text-[13.5px] leading-relaxed text-muted-foreground max-md:text-[15px]" data-testid="turn-on-apps-unsupported">
          {props.problem}. Run Executor on a newer system (or as its own user there), then point OpenBots at it:
        </p>
      </div>
      <CommandLine command={`${launcherCli().cli} executor setup --external --url <its URL> --key-file <its key file>`} />
      <div>
        <Button
          className={PHONE_TAP}
          data-testid="apps-check-again"
          disabled={checking}
          onClick={() => {
            setChecking(true);
            void refreshConnectors().finally(() => setChecking(false));
          }}
          size="sm"
          variant="outline"
        >
          {checking ? <Spinner className="size-4" /> : null} Check again
        </Button>
      </div>
    </section>
  );
}

/** Before Executor answers: what apps are, the three steps, the safety line, one button. */
export function AppsStart(props: { readonly status: ExecutorStatus | null; readonly steps: ReadonlyArray<AppsStep>; readonly current: AppsStep["id"] | null }) {
  const phone = useIsPhoneCredential();
  const hostProblem = appsHostProblem(props.status);
  if (hostProblem !== null && !phone && appsPower(props.status) !== "starting") return <AppsHostProblem problem={hostProblem} />;
  return (
    <section className="grid gap-6 rounded-xl border border-border-soft bg-surface px-6 py-7 shadow-card max-md:px-5" data-testid="apps-start">
      <div className="grid max-w-xl gap-2">
        <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-strong">Connect your apps</h2>
        <p className="text-[13.5px] leading-relaxed text-muted-foreground max-md:text-[15px]">{APPS_INTRO}</p>
      </div>
      <AppsSteps current={props.current} steps={props.steps} />
      <p className="text-[12.5px] text-foreground max-md:text-[14px]" data-testid="apps-safety">
        {APPS_SAFETY_LINE}
      </p>
      <TurnOnApps status={props.status} />
      <p className="text-[12px] text-muted-foreground max-md:text-[13px]" data-testid="apps-start-presets">
        {CUSTOM_APPS_LINE} {MCP_PRESETS.map((preset) => preset.name.split(" ")[0]).join(", ")} are one tap. {NO_PRESET_LINE}
      </p>
      <p className="text-[12px] text-faint max-md:text-[13px]" data-testid="apps-codex-note">
        {CODEX_NO_APPS}
      </p>
    </section>
  );
}

/**
 * "Add an app": Executor's own catalog (search once it's long), Add on each, and Add a custom
 * app. `onAdded(slug)` lets the page point at the new row ("Connect it below").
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
  const available = useAvailableApps(!phone);
  const listing = "value" in available ? available.value : null;
  const [ownQuery, setQuery] = useState("");
  const query = props.query ?? ownQuery;
  /** The custom app form, open (empty, or filled from a preset). */
  const [custom, setCustom] = useState<{ readonly name: string; readonly url: string } | null>(null);
  const entries = (listing?.entries ?? []).filter((entry) => `${entry.name} ${entry.description} ${entry.category ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  const realExecutor = props.status.mode !== "fake" && props.status.reachable;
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
      {listing === null ? (
        available.status === "error" ? (
          <p className="col-span-full py-3 text-[13px] text-destructive-foreground" role="alert">
            {available.error}
          </p>
        ) : (
          <p className="col-span-full inline-flex items-center gap-2 py-3 text-[13px] text-muted-foreground">
            <Spinner className="size-4" /> Loading Executor's catalog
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
        <div className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3 py-2.5" data-preset={preset.id} data-testid="mcp-preset" key={preset.id}>
          <AppMark className="rounded-xl" slug={preset.id} size={40} />
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-strong">{preset.name}</div>
            <div className="truncate text-xs text-muted-foreground" title={preset.url}>
              Run by {preset.name.split(" ")[0]} · sign in with your account
            </div>
          </div>
          <SmallButton aria-label={`Add ${preset.name}`} className="rounded-full" data-testid="mcp-preset-add" onClick={() => setCustom({ name: preset.name, url: preset.url })} variant="secondary">
            Add
          </SmallButton>
        </div>
      ))}
      {realExecutor ? (
        <div className="col-span-full pt-1">
          <OpenExecutor />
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
              Any app with an MCP server. Executor checks the server first, and asks you to sign in if it needs one. No Bot gets it until you give it access.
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
              {busy ? <Spinner className="size-4" /> : null} {busy ? "Checking server…" : "Add app"}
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
            <span className="font-semibold">Remove “{app.name}” in Executor.</span> It took the name {app.slug}, which a Bot's grant uses, and OpenBots couldn't remove it. Until you do, no Bot gets {app.slug}.
          </span>
          {app.slug === "*" ? null : (
            <span className="flex flex-wrap items-center gap-2">
              <SmallButton data-testid="held-app-check" disabled={busy !== null} onClick={() => void check(app.slug)} variant="outline">
                {busy === app.slug ? <Spinner className="size-3.5" /> : null} I removed it, check again
              </SmallButton>
              {props.status.mode !== "fake" && props.status.reachable ? <OpenExecutor /> : null}
            </span>
          )}
        </div>
      ))}
      {error ? <span data-testid="held-app-error">{error}</span> : null}
    </div>
  );
}

/** Advanced: Executor's own dashboard (a one-use pairing link), for what OpenBots doesn't do. */
export function OpenExecutor() {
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
        Open Executor <ExternalLinkIcon aria-hidden="true" className="size-3" />
      </button>
      {error ? <span className="text-destructive-foreground">{error}</span> : null}
    </span>
  );
}
