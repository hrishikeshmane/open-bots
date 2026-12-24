/**
 * The bots provider's super-user controls, shared by /welcome and /settings:
 * the Bash sandbox requirement (explicit, warned opt-out), the MCP policy
 * (allowed, denied, what got through, what widens it, opt-ins behind a
 * confirmation) and the bots settings.json warnings (permanent drops). Writes
 * go to the launcher's `PUT /v1/bots-provider/options`.
 */
import type { BotsProviderInfo } from "@open-bots/bot-kit/control";
import { mcpServerLabel, mcpWarnings, parseMcpServerNames, reviewOptIns, sandboxState, settingsWarnings, type OptInReview, type ReadinessWarning } from "@open-bots/bot-kit/readiness";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@open-bots/bot-ui/components/alert-dialog";
import { Badge } from "@open-bots/bot-ui/components/badge";
import { Button } from "@open-bots/bot-ui/components/button";
import { Input } from "@open-bots/bot-ui/components/input";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CircleAlertIcon, InfoIcon, OctagonAlertIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { setBotsOptions } from "../connection/launcher";
import { CommandLine, PHONE_HIT, PHONE_INPUT, PHONE_TAP } from "../connection/ui";
import { itemTail } from "./readinessText";

import { appLocale } from "@open-bots/bot-kit/locale";
function Chip(props: { readonly children: string; readonly tone?: "allowed" | "denied" | "optin"; readonly onRemove?: () => void }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-md px-2 font-mono text-11.5 max-md:h-8 max-md:text-12.5",
        props.tone === "denied" ? "bg-control text-muted-foreground line-through decoration-muted-foreground/60" : "bg-control text-foreground",
        props.tone === "optin" && "bg-bot-tint",
      )}
    >
      {props.children}
      {props.onRemove ? (
        <button
          aria-label={`Remove ${props.children}`}
          className="-me-1.5 grid size-5 place-items-center rounded text-muted-foreground hover:text-foreground max-md:-me-2 touch:size-11"
          onClick={props.onRemove}
          type="button"
        >
          <XIcon className="size-3" />
        </button>
      ) : null}
    </span>
  );
}

const SEVERITY_ICON = {
  error: <OctagonAlertIcon className="size-4 text-destructive" />,
  warning: <TriangleAlertIcon className="size-4 text-warning" />,
  info: <InfoIcon className="size-4 text-muted-foreground" />,
} as const;

/** MCP, settings and Codex warnings, most serious first. */
export function WarningList(props: { readonly warnings: ReadonlyArray<ReadinessWarning>; readonly testId?: string; readonly hideItems?: boolean }) {
  if (props.warnings.length === 0) return null;
  return (
    <ul className="grid gap-2" data-testid={props.testId ?? "warning-list"}>
      {props.warnings.map((warning) => (
        <li
          className={cn(
            "grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 rounded-lg border px-3 py-2.5",
            warning.severity === "error" ? "border-destructive/24 bg-error-surface" : warning.severity === "warning" ? "border-warning/24 bg-warning-surface" : "border-border-soft",
          )}
          data-severity={warning.severity}
          data-testid="readiness-warning"
          key={warning.id}
        >
          <span className="mt-px">{SEVERITY_ICON[warning.severity]}</span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 text-13 font-medium break-words text-strong max-md:text-14.5">{warning.title}</span>
              {warning.permanent ? <Badge variant="error">Dropped permanently</Badge> : null}
            </div>
            <p className={cn("mt-0.5 text-12.5 max-md:text-13.5", warning.severity === "info" ? "text-muted-foreground" : "text-foreground/80")}>{warning.detail}</p>
            {warning.items.length > 0 && props.hideItems !== true ? (
              <ul className={cn("mt-1.5 grid gap-0.5 font-mono text-11 max-md:text-12", warning.severity === "info" ? "text-muted-foreground" : "text-foreground/75")}>
                {warning.items.slice(0, 6).map((item) => (
                  <li className="truncate" key={item} title={item}>
                    {itemTail(item)}
                  </li>
                ))}
                {warning.items.length > 6 ? <li>+{warning.items.length - 6} more</li> : null}
              </ul>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Claude's Bash sandbox: availability on the server host and the explicit opt-out. */
export function SandboxPanel(props: { readonly info: BotsProviderInfo | null; /** The check's step, where nothing around the panel shows it. */ readonly commands?: ReadonlyArray<string> }) {
  const { info } = props;
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (info === null) return <p className="text-sm text-muted-foreground">Connect this browser again to see this.</p>;
  const state = sandboxState(info);
  const required = info.sandbox.required;
  const apply = async (sandbox: "required" | "optional") => {
    setBusy(true);
    setError(null);
    const result = await setBotsOptions({ sandbox });
    setBusy(false);
    if (!result.ok) setError(result.error);
  };
  return (
    <div className="grid gap-3" data-sandbox={state} data-testid="sandbox-panel">
      <div className="flex flex-wrap items-center gap-2 text-12.5 text-muted-foreground max-md:text-14">
        <span className="font-medium text-strong">On your computer:</span>
        {!info.sandbox.reported ? (
          <Badge variant="secondary">not reported by this version of OpenBots</Badge>
        ) : info.sandbox.available ? (
          <Badge variant="secondary">bwrap and socat found</Badge>
        ) : info.sandbox.timedOut === true ? (
          <Badge variant="secondary">not checked in time</Badge>
        ) : (
          info.sandbox.missing.map((tool) => (
            <Badge key={tool} variant="secondary">
              {tool === "bwrap" || tool === "socat" ? `${tool} missing` : `${/^[\w-]+/.exec(tool)?.[0] ?? "sandbox"} not usable`}
            </Badge>
          ))
        )}
      </div>
      {info.sandbox.timedOut === true && props.commands?.[0] !== undefined ? <CommandLine className="max-w-lg" command={props.commands[0]} /> : null}
      <label className="flex items-center gap-3 rounded-lg border border-border-soft px-3 py-2.5 max-md:min-h-14 max-md:py-3">
        <span className="min-w-0 flex-1">
          <span className="block text-13 font-medium text-strong max-md:text-15">Require the sandbox</span>
          <span className="block text-12.5 text-muted-foreground max-md:text-13.5">
            {required
              ? "Bots run no commands where the sandbox can't run."
              : info.sandbox.available
                ? "Off, but the sandbox works here, so commands still run in it."
                : "Off: commands run outside the sandbox here. Their permissions still apply; the sandbox's file and network limits don't."}
          </span>
        </span>
        <span className="grid shrink-0 place-items-center touch:size-11">
          <Switch
            aria-label="Require the sandbox"
            checked={required}
            className={PHONE_HIT}
            data-testid="sandbox-required"
            disabled={busy}
            onCheckedChange={(checked) => {
              if (checked) void apply("required");
              else setConfirm(true);
            }}
          />
        </span>
      </label>
      {error ? (
        <p className="text-sm text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}
      <AlertDialog onOpenChange={setConfirm} open={confirm}>
        <AlertDialogPopup data-testid="sandbox-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>Let Bots run without the sandbox?</AlertDialogTitle>
            <AlertDialogDescription>
              {info.sandbox.available
                ? "The sandbox works on this computer, so commands stay in it. Bots would also run commands on computers where it doesn't."
                : `The sandbox can't run here (missing ${info.sandbox.missing.join(", ") || "its tools"}). Without it, Bots' commands run with your full access to files and the network, limited only by their permissions.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button className={PHONE_TAP} variant="ghost" />}>Keep it required</AlertDialogClose>
            <Button
              className={PHONE_TAP}
              data-testid="sandbox-opt-out"
              onClick={() => {
                setConfirm(false);
                void apply("optional");
              }}
              variant="destructive"
            >
              Run without it
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}

/** "Opt Bots in to …?": what the change adds, what deserves a second look, what opting in means. */
function OptInConfirm(props: { readonly review: OptInReview | null; readonly busy: boolean; readonly onCancel: () => void; readonly onConfirm: () => void }) {
  const { review } = props;
  const flagged = review?.added.some((entry) => entry.flags.length > 0) ?? false;
  return (
    <AlertDialog onOpenChange={(open) => (open ? undefined : props.onCancel())} open={review !== null}>
      <AlertDialogPopup data-testid="mcp-optin-confirm">
        <AlertDialogHeader>
          <AlertDialogTitle>
            Let every Bot use {review?.added.length === 1 ? review.added[0]?.name : `${review?.added.length ?? 0} tool servers`}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            Every Bot session will be able to connect to {review?.added.length === 1 ? "it" : "them"} and call {review?.added.length === 1 ? "its" : "their"} tools
            with whatever access the server has. Its tools run without asking. Add only
            servers you would trust with every Bot's data.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="grid gap-1.5 px-6 pb-2" data-testid="mcp-optin-review">
          {review?.added.map((entry) => (
            <li className={cn("rounded-lg border px-3 py-2", entry.flags.length > 0 ? "border-warning/24 bg-warning-surface" : "border-border-soft")} key={entry.name}>
              <span className="font-mono text-12.5 text-strong">{entry.name}</span>
              {entry.flags.length > 0 ? (
                <ul className="mt-0.5 grid gap-0.5 text-12 text-foreground/80">
                  {entry.flags.map((flag) => (
                    <li className="break-words" key={flag}>
                      {flag}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
          {review && review.removed.length > 0 ? (
            <li className="text-12 text-muted-foreground">Removing (denied again): {review.removed.join(", ")}</li>
          ) : null}
        </ul>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button className={PHONE_TAP} variant="ghost" />}>Cancel</AlertDialogClose>
          <Button className={PHONE_TAP} busy={props.busy} data-testid="mcp-optin-confirm-save" onClick={props.onConfirm} variant={flagged ? "destructive" : "default"}>
            {props.busy ? "Saving…" : "Add"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

/** The MCP opt-in editor: names only, sent to the launcher, which allowlists them for every Bot. Adding names asks first. */
function OptInEditor(props: { readonly info: BotsProviderInfo }) {
  const current = props.info.options.userMcpServers;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(current.join(", "));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<OptInReview | null>(null);
  const parsed = parseMcpServerNames(text);
  const save = async (names: ReadonlyArray<string>) => {
    setBusy(true);
    setError(null);
    const result = await setBotsOptions({ userMcpServers: [...names] });
    setBusy(false);
    setReview(null);
    if (!result.ok) setError(result.error);
    else setOpen(false);
  };
  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button
          className={PHONE_TAP}
          data-testid="mcp-optin-edit"
          onClick={() => {
            setText(current.join(", "));
            setOpen(true);
          }}
          size="xs"
          variant="outline"
        >
          {current.length > 0 ? "Edit servers" : "Add a server…"}
        </Button>
        <span className="text-xs text-muted-foreground">For experts: a server you add reaches every Bot.</span>
      </div>
    );
  }
  return (
    <>
    <form
      className="grid gap-2 rounded-lg border border-border-soft p-3"
      data-testid="mcp-optin-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (parsed.invalid.length > 0) return;
        const next = reviewOptIns(props.info, parsed.names);
        // Adding a server asks first; only removing (denying again) saves at once.
        if (next.added.length > 0) setReview(next);
        else void save(parsed.names);
      }}
    >
      <label className="text-13 font-medium text-strong" htmlFor="mcp-optins">
        Tool servers Bots may use
      </label>
      <Input autoFocus className={PHONE_INPUT} id="mcp-optins" onChange={(event) => setText(event.target.value)} placeholder="weather, my-server" spellCheck={false} value={text} />
      <p className="text-xs text-muted-foreground">
        Names as configured for Claude (letters, digits, _ and -). Removing a name denies it again.
      </p>
      {parsed.invalid.length > 0 ? (
        <p className="text-xs text-destructive-foreground" role="alert">
          Not a valid name: {parsed.invalid.join(", ")}
        </p>
      ) : null}
      {parsed.implicit.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          {parsed.implicit.join(" and ")} {parsed.implicit.length === 1 ? "is" : "are"} always allowed; no opt-in needed.
        </p>
      ) : null}
      {error ? (
        <p className="text-xs text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button className={PHONE_TAP} data-testid="mcp-optin-cancel" onClick={() => setOpen(false)} size="xs" type="button" variant="ghost">
          Cancel
        </Button>
        <Button className={PHONE_TAP} busy={busy} data-testid="mcp-optin-save" disabled={parsed.invalid.length > 0} size="xs" type="submit">
          {busy ? "Saving…" : "Review…"}
        </Button>
      </div>
    </form>
    <OptInConfirm busy={busy} onCancel={() => setReview(null)} onConfirm={() => void save(parsed.names)} review={review} />
    </>
  );
}

/** What Bot sessions may connect to, and what got through anyway. */
export function McpPanel(props: { readonly info: BotsProviderInfo | null }) {
  const { info } = props;
  const [error, setError] = useState<string | null>(null);
  if (info === null) return <p className="text-sm text-muted-foreground">Connect this browser again to see this.</p>;
  const optIns = info.options.userMcpServers;
  const remove = async (name: string) => {
    setError(null);
    const result = await setBotsOptions({ userMcpServers: optIns.filter((candidate) => candidate !== name) });
    if (!result.ok) setError(result.error);
  };
  const warnings = mcpWarnings(info);
  return (
    <div className="grid gap-3" data-testid="mcp-panel">
      <div className="grid gap-1.5">
        <div className="text-11.5 font-medium text-muted-foreground max-md:text-12.5">Allowed</div>
        <div className="flex flex-wrap gap-1.5" data-testid="mcp-allowed">
          {info.mcpServers.allowed.map((name) =>
            optIns.includes(name) ? (
              <Chip key={name} onRemove={() => void remove(name)} tone="optin">
                {name}
              </Chip>
            ) : (
              <Chip key={name} tone="allowed">
                {mcpServerLabel(name)}
              </Chip>
            ),
          )}
        </div>
      </div>
      {info.mcpServers.denied.length > 0 ? (
        <div className="grid gap-1.5">
          <div className="text-11.5 font-medium text-muted-foreground max-md:text-12.5">Denied</div>
          <div className="flex flex-wrap gap-1.5" data-testid="mcp-denied">
            {info.mcpServers.denied.map((name) => (
              <Chip key={name} tone="denied">
                {name}
              </Chip>
            ))}
          </div>
        </div>
      ) : null}
      <WarningList testId="mcp-warnings" warnings={warnings} />
      <OptInEditor info={info} />
      {error ? (
        <p className="text-xs text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}
      <p className="flex items-center gap-1.5 text-11.5 text-faint">
        <CircleAlertIcon className="size-3" />
        {info.mcpServers.auditedAt ? `Bots' chats last checked ${new Date(info.mcpServers.auditedAt).toLocaleString(appLocale())}.` : "Not checked yet."} A chat
        already running keeps what it connected until it restarts.
      </p>
    </div>
  );
}

/** The bots settings.json: permanent drops, problems of the last ensure, keys the launcher cannot check. */
export function SettingsFilePanel(props: { readonly info: BotsProviderInfo | null }) {
  const [details, setDetails] = useState(false);
  if (props.info === null) return null;
  const warnings = settingsWarnings(props.info);
  return (
    <div className="grid gap-2" data-testid="settings-file-panel">
      {warnings.length > 0 ? <WarningList hideItems={!details} testId="settings-warnings" warnings={warnings} /> : <p className="text-12.5 text-muted-foreground">No problems the last time it was set up.</p>}
      {/* Paths and names only on request (QA alpha.13, shot 10): plain words first. */}
      <button aria-expanded={details} className={cn("justify-self-start text-12 text-muted-foreground underline-offset-2 hover:text-foreground hover:underline", PHONE_HIT)} data-testid="settings-file-details" onClick={() => setDetails((open) => !open)} type="button">
        {details ? "Hide details" : "Details"}
      </button>
      {details ? (
        <p className="truncate font-mono text-11.5 text-muted-foreground" data-testid="settings-file-path" title={props.info.settingsPath}>
          {props.info.settingsPath}
        </p>
      ) : null}
    </div>
  );
}
