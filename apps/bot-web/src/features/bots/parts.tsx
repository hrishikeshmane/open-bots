/** Small pieces the lifecycle pages share. */
import { appName, describeSchedule, hiddenLabel, revealSegments, type DraftHidden, type RoutinePlan } from "@open-bots/bot-kit/bots";
import type { ConnectorRequirement, RoutineSpec } from "@open-bots/bot-kit/domain";
import { modelCostHints } from "@open-bots/bot-kit/prefs";
import { routineTitle } from "@open-bots/bot-kit/routines";
import { Alert, AlertDescription, AlertTitle } from "@open-bots/bot-ui/components/alert";
import { Button } from "@open-bots/bot-ui/components/button";
import { EmptyState } from "@open-bots/bot-ui/components/empty-state";
import { Kbd } from "@open-bots/bot-ui/components/kbd";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { ModelRef } from "@open-bots/t3-adapter";
import { Link } from "@tanstack/react-router";
import { EraserIcon, PauseIcon, PlugIcon, Repeat2Icon, ShieldAlertIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";

import { formatChord } from "../../app/shell/shortcuts";
import { ConnectBrowser } from "../connection/ConnectBrowser";
import { launcherCli, PASTE_A_LINK, PHONE_SELECT, PHONE_TAP } from "../connection/ui";
import { LAUNCHER_UNREACHABLE, type BotDirectory } from "../../lib/bots";
import { Field } from "./BotForm";
import { sameModel, type useBotProviderChoices } from "./providers";

/** What a page shows until the directory can be used, or null when it can. */
export function DirectoryGate(props: { readonly directory: BotDirectory; readonly children: ReactNode }) {
  const { directory } = props;
  if (directory.status === "no-server") {
    return (
      <Notice
        action={
          <>
            <ConnectBrowser command={launcherCli().pairCommand} />
            <Button className={`rounded-full px-4 ${PHONE_TAP}`} render={<Link to="/connect" />} size="sm" variant="ghost">
              {PASTE_A_LINK}
            </Button>
          </>
        }
        title="Connect this browser"
      >
        This browser isn't connected to OpenBots yet.
      </Notice>
    );
  }
  if (directory.status === "no-control") {
    return (
      <Notice action={<ConnectBrowser command={launcherCli().pairCommand} />} testId="needs-control" title="Connect this browser again">
        To make and change Bots, connect this browser to OpenBots on this computer again.
      </Notice>
    );
  }
  if (directory.status === "error") {
    // Unreachable: it is read again by itself, as soon as the computer answers.
    return directory.error === LAUNCHER_UNREACHABLE ? (
      <Notice title={LAUNCHER_UNREACHABLE}>It may be asleep, or OpenBots isn't running there. This page tries again by itself.</Notice>
    ) : (
      <Notice title="OpenBots didn't answer">
        {directory.error ?? "Something went wrong."} Check that OpenBots is running, then reload.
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

/** A full-page notice in the page's own space: bot-ui's EmptyState (grok-visual-gap §11). */
export function Notice(props: { readonly title: string; readonly children: ReactNode; readonly action?: ReactNode; readonly testId?: string }) {
  return <EmptyState action={props.action} className="py-10" data-testid={props.testId} line={props.children} title={props.title} />;
}

/** Starter routines as they will be created: paused, in the home chat. */
export function RoutineList(props: { readonly routines: ReadonlyArray<RoutineSpec | RoutinePlan>; readonly empty?: string }) {
  if (props.routines.length === 0) return <p className="text-13 text-muted-foreground">{props.empty ?? "No routines."}</p>;
  return (
    <ul className="-mx-2 grid gap-0.5" data-testid="routine-list">
      {props.routines.map((routine) => {
        const id = "id" in routine ? routine.id : routine.key;
        const schedule = "id" in routine ? describeSchedule(routine.schedule) : null;
        return (
          <li className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-start gap-2.5 rounded-lg px-2 py-1.5" key={id}>
            <Repeat2Icon className="mt-0.5 size-4 text-muted-foreground" />
            <div className="min-w-0">
              <div className="truncate text-13 font-medium text-strong max-md:text-15">{routineTitle(routine.title)}</div>
              <div className="line-clamp-2 text-xs text-muted-foreground max-md:text-13">{schedule ? `${schedule} · ${routine.prompt}` : routine.prompt}</div>
            </div>
            <span className="mt-0.5 inline-flex items-center gap-1 rounded-md bg-control px-1.5 py-0.5 text-11 font-medium text-muted-foreground">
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
  if (props.connectors.length === 0) return <p className="text-13 text-muted-foreground">No apps.</p>;
  return (
    <div className="grid gap-2" data-testid="connector-list">
      <ul className="-mx-2 grid gap-0.5">
        {props.connectors.map((connector) => (
          <li className="grid grid-cols-[20px_minmax(0,1fr)] items-start gap-2.5 rounded-lg px-2 py-1.5" key={connector.app}>
            <PlugIcon className="mt-0.5 size-4 text-muted-foreground" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-13 max-md:text-15">
                <span className="font-medium text-strong">{appName(connector.app)}</span>
                {connector.classes.map((cls) => (
                  <span
                    className={cn(
                      "rounded-md px-1.5 py-px text-11 font-medium",
                      cls === "destructive" || cls === "financial" ? "bg-warning-surface text-warning-foreground" : "bg-control text-muted-foreground",
                    )}
                    key={cls}
                  >
                    {CLASS_WORDS[cls] ?? cls}
                  </span>
                ))}
                {connector.optional ? <span className="text-xs text-faint">optional</span> : null}
              </div>
              <div className="text-xs text-muted-foreground max-md:text-13">{connector.reason}</div>
            </div>
          </li>
        ))}
      </ul>
      <p className="text-xs text-faint">{props.note}</p>
    </div>
  );
}

/** The bottom bar of a form page: secondary actions left, the primary on the right with its chord. */
/** `plain`: inside a settings frame's footer bar (SettingsFrameFooter), which is already under the page: no sticky, no blur. */
/** `errorAction`: the one link that does what the error asks (a refusal for room: a Bot to delete), under it. */
export function ActionBar(props: { readonly children: ReactNode; readonly start?: ReactNode; readonly error?: string | null; readonly errorAction?: ReactNode; readonly className?: string; readonly plain?: boolean }) {
  const action = props.error ? (props.errorAction ?? null) : null;
  return (
    <div className={cn(props.plain ? "w-full" : "sticky bottom-0 z-10 -mx-4 mt-6 bg-canvas/92 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 max-md:pb-[calc(env(safe-area-inset-bottom)+12px)]", props.className)}>
      {props.error ? (
        <p className={cn("text-sm text-destructive-foreground", action === null ? "mb-2" : "mb-1")} data-testid="action-error" role="alert">
          {props.error}
        </p>
      ) : null}
      {action !== null ? <div className="-ms-1 mb-2">{action}</div> : null}
      {/* A note too long to sit beside the buttons ("Saved · applies from its next turn" in the
          318px Bot panel) takes a line of its own above them, never a column a word wide (QA a-10). */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5" data-testid="action-bar-row">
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
      You already have a Bot called “{twins[0]}”{twins.length > 1 ? ` (and ${twins.length - 1} more)` : ""}. That's fine, but the sidebar and the palette will show{" "}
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

/** Text as the file has it; invisible characters become visible chips, struck out: the install removes them. */
export function Revealed(props: { readonly text: string; readonly testId?: string }) {
  const segments = useMemo(() => revealSegments(props.text), [props.text]);
  if (props.text.trim() === "") return <p className="text-13 text-faint">Empty.</p>;
  return (
    <pre className="max-h-72 overflow-auto rounded-lg bg-control p-3 font-mono text-12 leading-relaxed whitespace-pre-wrap break-words text-text" data-testid={props.testId}>
      {segments.map((segment, index) =>
        "text" in segment ? (
          segment.text
        ) : (
          <mark
            className="mx-px rounded bg-warning-surface px-1 text-10.5 font-semibold text-warning-foreground line-through decoration-1"
            data-hidden-char=""
            key={index}
            title={`${segment.hidden.name}: removed on install`}
          >
            {hiddenLabel(segment)}
          </mark>
        ),
      )}
    </pre>
  );
}

/** The model a Bot made here runs on (Import's and a draft's): every provider's models, with their cost hints. */
export function RunsOnField(props: { readonly providers: ReturnType<typeof useBotProviderChoices>; readonly model: ModelRef | null; readonly onChange: (model: ModelRef) => void }) {
  const { providers, model } = props;
  return (
    <Field hint={sameModel(model, providers.defaultModel) && providers.defaultNote ? <span data-testid="bot-model-note">{providers.defaultNote}</span> : undefined} label="Runs on">
      {(id) => {
        const items = providers.choices.flatMap((choice) => {
          const hints = modelCostHints(choice.models, { proven: providers.proven });
          return choice.models.map((m) => {
            const hint = hints.get(m.slug) ?? null;
            return { value: `${choice.instanceId}\u0000${m.slug}`, label: `${choice.label} · ${m.name}${hint ? ` (${hint})` : ""}` };
          });
        });
        return (
          <Select
            items={items}
            onValueChange={(value: string | null) => {
              const [instanceId, modelSlug] = (value ?? "").split("\u0000");
              if (instanceId && modelSlug) props.onChange(providers.withStartingEffort({ instanceId, model: modelSlug }));
            }}
            value={model ? `${model.instanceId}\u0000${model.model}` : null}
          >
            <SelectTrigger className={PHONE_SELECT} data-testid="import-model" id={id}>
              <SelectValue placeholder="No model yet" />
            </SelectTrigger>
            <SelectPopup>
              {items.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        );
      }}
    </Field>
  );
}
