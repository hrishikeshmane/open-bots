/** Pieces the connectors pages and the details section share. */
import type { ConnectorAppKind } from "@open-bots/bot-kit/chat";
import { APPS_PORT_LINE, appsHostProblem, CLASS_LABEL, CLASS_ORDER, classLabel, connectorApp } from "@open-bots/bot-kit/connectors";
import { iconFor } from "@open-bots/bot-kit/connectors";
import type { AppIcon, ConnectorsOverview, ExecutorStatus, ToolClassName } from "@open-bots/bot-kit/control";
import { useTheme } from "@open-bots/bot-ui/hooks/useTheme";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@open-bots/bot-ui/components/empty";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { AppTile } from "@open-bots/bot-ui/chat/AppTile";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { ShieldAlertIcon } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";


/** F4's phone sizes: small buttons grow to a 44px tap target on phones. */
export { PHONE_TAP } from "../connection/ui";
/** A switch's touch area grows to 44px on coarse pointers (F3's pattern), its look unchanged. */
export const SWITCH_HIT = "relative pointer-coarse:after:absolute pointer-coarse:after:-inset-3.5";
/** A text link in a small line: a 44px tall target on phones. */
export const LINK_TAP = "touch:inline-flex touch:min-h-11 touch:items-center";
import { useLauncherControl } from "../../connection/control";
import { setUnsandboxedConnectors, type Loadable } from "../../lib/connectors";
import { useAppIconSrc } from "../../lib/connectors/icons";

/**
 * An own icon's tile, by the variant it shows: a feed's dark icon is a light glyph drawn for a dark
 * surface, so it gets T3's `bg-card` (dark in dark; a dark-only icon in light keeps a dark tile);
 * a light or unthemed icon keeps white, so a dark glyph stays readable in dark too.
 */
export function ownIconTileClass(icon: AppIcon): string {
  return icon.theme === "dark" ? "bg-card light:bg-neutral-900 dark:ring-1 dark:ring-border-soft" : "bg-white dark:ring-1 dark:ring-border-soft";
}

/**
 * The app's icon: its own (the catalog's, from our origin; an installed app's `data:` image) for
 * the theme, in a tile with a hairline ring in dark (apps-v2 §6), else bot-ui's brand tile from its slug.
 */
export function AppMark(props: { readonly slug: string; readonly size?: 14 | 16 | 20 | 32 | 40 | 44 | 48; readonly className?: string | undefined; readonly icons?: ReadonlyArray<AppIcon> | undefined }) {
  const { resolved } = useTheme();
  const icon = iconFor(props.icons ?? [], resolved === "dark" ? "dark" : "light");
  const src = useAppIconSrc(icon?.url ?? null);
  const size = props.size ?? 20;
  if (src !== null && icon !== null) {
    return (
      <span aria-hidden="true" className={cn("grid shrink-0 place-items-center overflow-hidden", ownIconTileClass(icon), props.className)} data-icon="own" data-icon-theme={icon.theme ?? "none"} style={{ width: size, height: size }}>
        <img alt="" className="size-[72%] object-contain" decoding="async" draggable={false} src={src} />
      </span>
    );
  }
  return <AppTile app={connectorApp(props.slug)} className={props.className} size={size === 48 ? 40 : size} />;
}

/** A face that left goes when its fade ends; this is only the backstop (no transition ran). */
const FACE_EXIT_BACKSTOP_MS = 1_000;

/**
 * A state that changes in place (a card's Connect, Cancel, Connected; its line): every face sits in
 * one grid cell, so nothing beside it moves. A new face fades in while the one before fades out
 * over it (later in the DOM, inert), with a 2px blur so two lines of words never read as one
 * (Emil). Opacity and a small blur only, nothing moves, so reduced motion keeps it as is. Nothing
 * fades on the first render, and an entrance inside the leaving copy (Connected's ✓) never replays.
 * `face` names the state: a change inside the same face (new words) shows at once.
 */
export function Crossfade(props: { readonly face: string; readonly children: ReactNode; readonly className?: string; readonly faceClassName?: string }) {
  const [shown, setShown] = useState<{ readonly face: string; readonly node: ReactNode; readonly leaving: { readonly face: string; readonly node: ReactNode } | null; readonly moved: boolean }>({ face: props.face, node: props.children, leaving: null, moved: false });
  if (shown.face !== props.face) setShown({ face: props.face, node: props.children, leaving: { face: shown.face, node: shown.node }, moved: true });
  const leaving = shown.leaving;
  const drop = useCallback(() => setShown((current) => (current.leaving === leaving ? { ...current, leaving: null } : current)), [leaving]);
  useEffect(() => {
    if (leaving === null) return;
    const timer = setTimeout(drop, FACE_EXIT_BACKSTOP_MS);
    return () => clearTimeout(timer);
  }, [leaving, drop]);
  return (
    <span className={cn("grid *:[grid-area:1/1]", props.className)}>
      <span className={cn(shown.moved && "enter-fade", props.faceClassName)} data-face={props.face} key={props.face}>
        {props.children}
      </span>
      {leaving !== null && leaving.face !== props.face ? (
        <span aria-hidden="true" className={cn("pointer-events-none opacity-0 blur-[2px] transition-[opacity,filter] duration-(--duration-exit) ease-(--ease-out) starting:opacity-100 starting:blur-none **:transition-none", props.faceClassName)} data-face-leaving={leaving.face} inert key={`out:${leaving.face}`} onTransitionEnd={(event) => (event.target === event.currentTarget ? drop() : undefined)}>
          {leaving.node}
        </span>
      ) : null}
    </span>
  );
}

/** Class chips in the "Can access" line's words; with the app's `kind`, its own ("Post" in Slack). */
export function ClassChips(props: { readonly classes: ReadonlyArray<ToolClassName>; readonly className?: string; readonly kind?: ConnectorAppKind | undefined }) {
  const classes = CLASS_ORDER.filter((cls) => props.classes.includes(cls));
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", props.className)} data-testid="class-chips">
      {classes.map((cls) => (
        <span
          className={cn(
            "rounded-md px-1.5 py-px text-11 font-medium whitespace-nowrap",
            cls === "read" ? "bg-control text-muted-foreground" : cls === "write" ? "bg-control text-foreground" : "bg-warning-surface text-warning-foreground",
          )}
          data-class={cls}
          key={cls}
        >
          {props.kind === undefined ? CLASS_LABEL[cls] : classLabel(cls, props.kind)}
        </span>
      ))}
    </span>
  );
}

/** One class as a chip (the audit's class column). */
export function ClassChip(props: { readonly cls: ToolClassName | null }) {
  if (props.cls === null) return null;
  return <ClassChips classes={[props.cls]} />;
}

export function Notice(props: { readonly title: string; readonly children: ReactNode; readonly action?: ReactNode; readonly testId?: string }) {
  return (
    <Empty className="rounded-xl border border-border-soft bg-surface py-10 shadow-card" data-testid={props.testId}>
      <EmptyHeader>
        <EmptyTitle className="text-15 font-semibold text-strong">{props.title}</EmptyTitle>
        <EmptyDescription className="text-13">{props.children}</EmptyDescription>
      </EmptyHeader>
      {props.action ? <div className="mt-4 grid w-full max-w-md gap-2">{props.action}</div> : null}
    </Empty>
  );
}

/** A titled card of rows, like Settings. */
export function Section(props: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
  readonly testId?: string;
  /** Grok's apps grid (calm-ui §1.7): two columns of tiles on the page itself, no card around them. */
  readonly grid?: boolean;
}) {
  if (props.grid) {
    return (
      <section className="grid gap-1.5" data-testid={props.testId}>
        <div className="flex items-center gap-3 px-1">
          <h2 className="min-w-0 flex-1 text-sm text-foreground/70">{props.title}</h2>
          {props.actions}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 sm:grid-cols-2">{props.children}</div>
      </section>
    );
  }
  return (
    <section className="grid gap-2" data-testid={props.testId}>
      <div className="flex items-end gap-3 px-1 max-sm:flex-col max-sm:items-stretch max-sm:gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-13 font-semibold text-strong max-md:text-15">{props.title}</h2>
          {props.description ? <p className="text-12 text-muted-foreground max-md:text-13.5">{props.description}</p> : null}
        </div>
        {props.actions}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] divide-y divide-border-soft overflow-hidden rounded-xl border border-border-soft bg-surface shadow-card">{props.children}</div>
    </section>
  );
}

/**
 * What a connectors page shows until Executor can be used: the pairing hint without a launcher
 * token; until Executor is set up (or while it sets up), `notConfigured` (Connect apps: the grid,
 * whose first Connect sets apps up). Children render when it is configured (down or not: pages show that themselves).
 *
 * Both are drawn in the one wrapper, so a page that draws the same thing for both (Connect apps)
 * is not thrown away when apps become ready, with what a person typed there. And once the children
 * have been shown they stay, also when apps stop or start again, for the same reason (a Bot's
 * unsaved choices). Another computer is another page, whatever is known of it already: a key typed
 * for one computer is never left on screen for another.
 */
export function ExecutorGate(props: GateProps) {
  const control = useLauncherControl();
  return <Gate key={control === null ? "" : `${control.environmentId} ${control.url}`} {...props} />;
}

interface GateProps {
  readonly executor: Loadable<ExecutorStatus>;
  readonly notConfigured: (status: ExecutorStatus) => ReactNode;
  readonly children: (status: ExecutorStatus) => ReactNode;
}

function Gate(props: GateProps) {
  const { executor } = props;
  const [opened, setOpened] = useState(false);
  const known = "value" in executor ? executor.value : null;
  // Not set up, or the launcher is getting apps ready now.
  const ready = known !== null && known.configured && !(known.turnOn?.state === "starting" && !known.reachable);
  if (ready && !opened) setOpened(true);
  if (executor.status === "no-control") {
    return (
      <Notice testId="connectors-needs-control" title="Open OpenBots from your computer">
        Apps are connected by OpenBots on your computer. Open OpenBots there (it opens with a fresh link), then come back.
      </Notice>
    );
  }
  if (known === null) {
    if (executor.status === "error") {
      return (
        <Notice testId="connectors-error" title="OpenBots on your computer didn't answer">
          {executor.httpStatus === 404 ? "OpenBots on your computer is too old for apps. Update it, then open it again." : executor.error}
        </Notice>
      );
    }
    return (
      <p className="inline-flex items-center gap-2 px-1 text-sm text-muted-foreground" data-testid="connectors-loading">
        <Spinner className="size-4" /> Checking apps
      </p>
    );
  }
  const setup = !ready && !opened;
  return (
    <div className="contents" data-testid={setup ? "connectors-setup" : undefined}>
      {setup ? props.notConfigured(known) : props.children(known)}
    </div>
  );
}

/**
 * What needs fixing about apps, in words (never a command), for Settings › Advanced › Apps only:
 * Connect apps and a Bot's Apps page show none of it. A computer that can't run apps is
 * AppsSetupLine's ("Use another computer"), and a managed Executor that's down starts again by
 * itself (Connect apps), so neither shows here.
 */
export function appsProblems(status: ExecutorStatus): ReadonlyArray<string> {
  const problems: Array<string> = [];
  if (!status.reachable && status.mode === "external") problems.push(`Your apps server at ${status.url?.replace(/^https?:\/\//, "") ?? "its address"} isn't answering. Start it again on its computer.`);
  else if (!status.reachable && status.mode === "managed" && appsHostProblem(status) === null && status.turnOn?.state === "failed" && status.turnOn.reason === "start") problems.push(`Apps didn't start${status.turnOn.error ? `: ${status.turnOn.error}` : "."}`);
  else if (!status.reachable && status.mode === "managed" && status.turnOn?.state === "failed" && status.turnOn.reason === "port") problems.push(status.turnOn.error ? `Apps can't start: ${status.turnOn.error}.` : APPS_PORT_LINE);
  if (status.keyFile && !status.keyFile.ok) problems.push(`The apps key file ${status.keyFile.problem}.`);
  if (status.protection && !status.protection.ok) problems.push("Bots could read your apps' keys: run Set up under Settings › Models and usage › Claude to rewrite the bots settings.");
  for (const finding of status.findings.filter((item) => item.level === "warn")) problems.push(finding.message);
  for (const problem of status.problems) problems.push(problem);
  return problems;
}

export function ExecutorProblems(props: { readonly status: ExecutorStatus }) {
  const problems = appsProblems(props.status);
  if (problems.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-warning-foreground" data-testid="executor-problems" role="status">
      {problems.map((problem) => (
        <span key={problem}>{problem}</span>
      ))}
    </div>
  );
}

export function SmallButton(props: React.ComponentProps<typeof Button>) {
  return <Button size="xs" {...props} className={cn("touch:h-11 max-md:px-4 max-md:text-15", props.className)} />;
}

type SandboxPolicy = NonNullable<ConnectorsOverview["policy"]>;

/** The sandbox is on the host but set to optional: the remedy is requiring it again, not installing anything. */
const optionalOnly = (policy: Pick<SandboxPolicy, "available" | "required">) => policy.available === true && policy.required === false;

/** "until …": what brings acting apps back on this host. */
function sandboxRemedy(policy: SandboxPolicy): string {
  const escapes = policy.escapes ?? [];
  if (escapes.length > 0) return `${escapes.join(", ")} ${escapes.length === 1 ? "is" : "are"} removed from the bots settings.json (they run commands outside the sandbox)`;
  if (optionalOnly(policy)) return "the sandbox is set back to required (Settings › Computer › Sandbox and tools)";
  if ((policy.missing ?? []).some((entry) => entry !== "bwrap" && entry !== "socat")) return "the sandbox is ready (Settings › Computer › Sandbox and tools)";
  const missing = policy.missing && policy.missing.length > 0 ? policy.missing.join(" and ") : "bubblewrap and socat";
  return `${missing} ${policy.missing?.length === 1 ? "is" : "are"} on the computer your Bots live on`;
}

/**
 * Bash runs without the sandbox on this server (or it is not required): say what that means for
 * apps. Read-only (no opt-in), with "Allow anyway…"; or allowed anyway, with the same warning and a
 * way back. A paused Bot gets nothing at all, reads included: its grant can act.
 */
export function SandboxNotice(props: { readonly policy: SandboxPolicy; readonly botName?: string; readonly paused?: boolean }) {
  const { policy } = props;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (policy.sandboxed) return null;
  const stop = async () => {
    setBusy(true);
    await setUnsandboxedConnectors(false);
    setBusy(false);
  };
  return (
    <div className="grid gap-2 rounded-xl border border-warning/30 bg-warning-surface px-4 py-3 text-13 text-warning-foreground" data-state={policy.nonReadAllowed ? "allowed" : "read-only"} data-testid="sandbox-notice" role="status">
      <div className="flex items-start gap-2.5">
        <ShieldAlertIcon className="mt-0.5 size-4 shrink-0" />
        <div className="grid min-w-0 gap-1">
          <span className="font-semibold">
            {policy.nonReadAllowed
              ? "Apps may act without the sandbox"
              : props.paused
                ? "Apps are paused: the sandbox is off"
                : `Apps are read-only here: ${(policy.escapes?.length ?? 0) > 0 ? "the sandbox has exceptions" : optionalOnly(policy) ? "the sandbox is not required" : policy.required === true ? "the sandbox isn't ready" : "Bash runs without the sandbox"}`}
          </span>
          <span data-testid="sandbox-warning">{policy.warning}</span>
          <span className="text-12.5 opacity-90" data-testid="sandbox-remedy">
            {policy.nonReadAllowed
              ? `You allowed apps that send, change or delete anyway. Turn this off once ${optionalOnly(policy) ? "the sandbox is required again (Settings › Computer › Sandbox and tools)" : "the sandbox works on the computer your Bots live on"}.`
              : props.paused
                ? "Its saved grant can send, change or delete, so all its apps are paused, reads included, until you make it read-only or allow it anyway."
                : `${props.botName ?? "A Bot"} can read, but not send, change or delete, until ${sandboxRemedy(policy)}.`}
          </span>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 ps-6.5">
        {policy.nonReadAllowed ? (
          <SmallButton busy={busy} data-testid="disallow-unsandboxed" onClick={() => void stop()} variant="outline">
            {busy ? <Spinner className="size-3.5" /> : null} Stop allowing
          </SmallButton>
        ) : (
          <SmallButton data-testid="allow-unsandboxed" onClick={() => setOpen(true)} variant="outline">
            Allow anyway…
          </SmallButton>
        )}
      </div>
      <AllowUnsandboxedDialog onOpenChange={setOpen} open={open} policy={policy} />
    </div>
  );
}

/** The opt-in's own confirm: the warning, what it means, and a deliberate "Allow anyway". */
export function AllowUnsandboxedDialog(props: { readonly policy: Pick<SandboxPolicy, "warning" | "confirm" | "available" | "required" | "escapes">; readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    const result = await setUnsandboxedConnectors(true, props.policy.confirm);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    props.onOpenChange(false);
  };
  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup data-testid="allow-unsandboxed-dialog">
        <DialogHeader>
          <DialogTitle className="text-lg">Let apps send, change or delete without the sandbox?</DialogTitle>
          <DialogDescription>
            {props.policy.warning} Without the sandbox, every command runs as you. A command could read the key behind every connected app
            and use it directly, past any grant.{" "}
            {(props.policy.escapes?.length ?? 0) > 0
              ? `Removing ${props.policy.escapes?.join(", ")} from the bots settings.json avoids this.`
              : optionalOnly(props.policy)
                ? "Setting the sandbox back to required (Settings › Computer › Sandbox and tools) avoids this."
                : "Installing bubblewrap and socat on the computer your Bots live on avoids this."}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="px-6 text-13 text-destructive-foreground" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button onClick={() => props.onOpenChange(false)} type="button" variant="ghost">
            Cancel
          </Button>
          <Button busy={busy} data-testid="confirm-allow-unsandboxed" onClick={() => void run()} variant="destructive">
            {busy ? <Spinner className="size-4" /> : null} Allow anyway
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
