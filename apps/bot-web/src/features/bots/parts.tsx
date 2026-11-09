/** Small pieces the lifecycle pages share. */
import { appName, describeSchedule, type DraftHidden, type RoutinePlan } from "@open-bots/bot-kit/bots";
import type { ConnectorRequirement, RoutineSpec } from "@open-bots/bot-kit/domain";
import { routineTitle } from "@open-bots/bot-kit/routines";
import { Alert, AlertDescription, AlertTitle } from "@open-bots/bot-ui/components/alert";
import { Button } from "@open-bots/bot-ui/components/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@open-bots/bot-ui/components/empty";
import { Kbd } from "@open-bots/bot-ui/components/kbd";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { EraserIcon, PauseIcon, PlugIcon, Repeat2Icon, ShieldAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { formatChord } from "../../app/shell/shortcuts";
import { launcherCli, PHONE_TAP } from "../connection/ui";
import { LAUNCHER_UNREACHABLE, type BotDirectory } from "../../lib/bots";

/** What a page shows until the directory can be used, or null when it can. */
export function DirectoryGate(props: { readonly directory: BotDirectory; readonly children: ReactNode }) {
  const { directory } = props;
  if (directory.status === "no-server") {
    return (
      <Notice action={<Button className={PHONE_TAP} render={<Link to="/connect" />} size="sm">Connect a server</Button>} title="No server yet">
        Bots live on an OpenBots server you control. Pair this browser with it first: on the server,{" "}
        <code className="font-mono text-xs">{launcherCli().openCommand}</code> opens a paired link.
      </Notice>
    );
  }
  if (directory.status === "no-control") {
    return (
      <Notice title="Pair with the launcher" testId="needs-control">
        Creating, hiding and deleting Bots goes through the OpenBots launcher on the server. Open a fresh pairing link from{" "}
        <code className="font-mono text-xs">{launcherCli().pairCommand}</code> (it carries the launcher's token), then come back.
      </Notice>
    );
  }
  if (directory.status === "error") {
    // Unreachable: it is read again by itself, as soon as the computer answers.
    return directory.error === LAUNCHER_UNREACHABLE ? (
      <Notice title={LAUNCHER_UNREACHABLE}>It may be asleep, or OpenBots isn't running there. This page tries again by itself.</Notice>
    ) : (
      <Notice title="The launcher didn't answer">
        {directory.error ?? "Unknown error."} Check that the OpenBots launcher is running, then reload.
      </Notice>
    );
  }
  if (directory.status === "loading" && directory.root === null) {
    return (
      <p className="inline-flex items-center gap-2 text-sm text-muted-foreground" data-testid="bots-loading">
        <Spinner className="size-4" /> Loading Bots
      </p>
    );
  }
  return <>{props.children}</>;
}

export function Notice(props: { readonly title: string; readonly children: ReactNode; readonly action?: ReactNode; readonly testId?: string }) {
  return (
    // A full-page notice in the page's own space, with no card around it (grok-visual-gap §11).
    <Empty className="py-10" data-testid={props.testId}>
      <EmptyHeader>
        <EmptyTitle className="text-[15px] font-semibold text-strong">{props.title}</EmptyTitle>
        <EmptyDescription className="text-[13px]">{props.children}</EmptyDescription>
      </EmptyHeader>
      {props.action ? <div className="mt-4">{props.action}</div> : null}
    </Empty>
  );
}

/** Starter routines as they will be created: paused, in the home chat. */
export function RoutineList(props: { readonly routines: ReadonlyArray<RoutineSpec | RoutinePlan>; readonly empty?: string }) {
  if (props.routines.length === 0) return <p className="text-[13px] text-muted-foreground">{props.empty ?? "No routines."}</p>;
  return (
    <ul className="-mx-2 grid gap-0.5" data-testid="routine-list">
      {props.routines.map((routine) => {
        const id = "id" in routine ? routine.id : routine.key;
        const schedule = "id" in routine ? describeSchedule(routine.schedule) : null;
        return (
          <li className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-start gap-2.5 rounded-lg px-2 py-1.5" key={id}>
            <Repeat2Icon className="mt-0.5 size-4 text-muted-foreground" />
            <div className="min-w-0">
              <div className="truncate text-[13px] font-medium text-strong max-md:text-[15px]">{routineTitle(routine.title)}</div>
              <div className="line-clamp-2 text-xs text-muted-foreground max-md:text-[13px]">{schedule ? `${schedule} · ${routine.prompt}` : routine.prompt}</div>
            </div>
            <span className="mt-0.5 inline-flex items-center gap-1 rounded-md bg-control px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              <PauseIcon className="size-3" /> Paused
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const CLASS_WORDS: Readonly<Record<string, string>> = {
  read: "read",
  write: "write",
  outbound: "send",
  destructive: "delete",
  financial: "money",
};

/** Connectors a Bot asks for: text only, nothing is connected or granted here. */
export function ConnectorList(props: { readonly connectors: ReadonlyArray<ConnectorRequirement>; readonly note: string }) {
  if (props.connectors.length === 0) return <p className="text-[13px] text-muted-foreground">No apps.</p>;
  return (
    <div className="grid gap-2" data-testid="connector-list">
      <ul className="-mx-2 grid gap-0.5">
        {props.connectors.map((connector) => (
          <li className="grid grid-cols-[20px_minmax(0,1fr)] items-start gap-2.5 rounded-lg px-2 py-1.5" key={connector.app}>
            <PlugIcon className="mt-0.5 size-4 text-muted-foreground" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-[13px] max-md:text-[15px]">
                <span className="font-medium text-strong">{appName(connector.app)}</span>
                {connector.classes.map((cls) => (
                  <span
                    className={cn(
                      "rounded-md px-1.5 py-px text-[11px] font-medium",
                      cls === "destructive" || cls === "financial" ? "bg-warning-surface text-warning-foreground" : "bg-control text-muted-foreground",
                    )}
                    key={cls}
                  >
                    {CLASS_WORDS[cls] ?? cls}
                  </span>
                ))}
                {connector.optional ? <span className="text-xs text-faint">optional</span> : null}
              </div>
              <div className="text-xs text-muted-foreground max-md:text-[13px]">{connector.reason}</div>
            </div>
          </li>
        ))}
      </ul>
      <p className="text-xs text-faint">{props.note}</p>
    </div>
  );
}

/** The bottom bar of a form page: secondary actions left, the primary on the right with its chord. */
export function ActionBar(props: { readonly children: ReactNode; readonly start?: ReactNode; readonly error?: string | null; readonly className?: string }) {
  return (
    <div className={cn("sticky bottom-0 z-10 -mx-4 mt-6 bg-canvas/92 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 max-md:pb-[calc(env(safe-area-inset-bottom)+12px)]", props.className)}>
      {props.error ? (
        <p className="mb-2 text-sm text-destructive-foreground" data-testid="action-error" role="alert">
          {props.error}
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        {props.start}
        <div className="ms-auto flex items-center gap-2">{props.children}</div>
      </div>
    </div>
  );
}

export const ChordHint = (props: { readonly chord: string; readonly className?: string }) => (
  <Kbd className={cn("ms-1 hidden opacity-70 sm:inline-flex", props.className)}>{formatChord(props.chord)}</Kbd>
);

/** ⌘↩ / Ctrl+Enter, the save chord of every form page. */
export const isSubmitChord = (event: KeyboardEvent | React.KeyboardEvent) => event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey;

/** The Name field's hint when another Bot reads the same (allowed: each gets its own folder), or undefined. */
export function sameNameHint(twins: ReadonlyArray<string>): ReactNode {
  if (twins.length === 0) return undefined;
  return (
    <span className="text-warning-foreground" data-testid="bot-name-twin">
      You already have a Bot called “{twins[0]}”{twins.length > 1 ? ` (and ${twins.length - 1} more)` : ""}. That's fine, but the roster and the palette will show{" "}
      {twins.length === 1 ? "both" : "them all"} by this name.
    </span>
  );
}

/**
 * Invisible characters (tag "ASCII smuggling", bidi controls, zero-width…) in the form's fields
 * or in the persona files on disk: the Bot would read text the owner can't see. Saving removes
 * them; the button does it in one click (on Edit it also saves, which rewrites the files).
 */
export function HiddenCharsAlert(props: {
  readonly fields: ReadonlyArray<DraftHidden>;
  /** Persona files on disk that hold hidden characters (Edit). */
  readonly files?: ReadonlyArray<string>;
  readonly onRemove: () => void;
  readonly busy?: boolean;
  /** The button also saves (Edit), so the files are rewritten. */
  readonly saves?: boolean;
  readonly className?: string;
}) {
  const files = props.files ?? [];
  if (props.fields.length === 0 && files.length === 0) return null;
  const count = props.fields.reduce((sum, field) => sum + field.count, 0);
  return (
    <Alert className={props.className} data-testid="hidden-chars" variant="error">
      <ShieldAlertIcon />
      <AlertTitle>
        {count > 0 ? `${count} hidden character${count === 1 ? "" : "s"}: ` : "Hidden characters: "}the Bot would read text you can't see
      </AlertTitle>
      <AlertDescription>
        <ul className="grid gap-0.5" data-testid="hidden-chars-list">
          {props.fields.map((field) => (
            <li key={field.field}>
              <span className="font-medium">{field.label}</span>: {field.count} ({field.names.slice(0, 3).join(", ")}
              {field.names.length > 3 ? ", …" : ""})
            </li>
          ))}
          {files.length > 0 ? (
            <li>
              <span className="font-medium">In the files on disk</span>: {files.join(", ")}
            </li>
          ) : null}
        </ul>
        <p className="mt-1">
          Tag characters can spell out instructions, direction controls reorder what you read. {props.saves ? "Saving" : "Creating the Bot"} removes
          them anyway.
        </p>
        <Button
          className={cn("mt-2 w-fit", PHONE_TAP)}
          data-testid="remove-hidden-chars"
          disabled={props.busy}
          onClick={props.onRemove}
          size="sm"
          type="button"
          variant="outline"
        >
          <EraserIcon /> {props.saves ? "Remove hidden characters and save" : "Remove hidden characters"}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
