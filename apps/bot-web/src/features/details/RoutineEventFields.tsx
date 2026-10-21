/**
 * The routine dialog's "When something happens in…" fields: which connected app (only GitHub,
 * Linear and Sentry apps connected through Connect apps), then a few plain fields per app. The
 * sentence under them is the routine's trigger as its row will say it.
 */
import { checkEventDraft, EVENT_APP_NAMES, GITHUB_KINDS, LINEAR_KINDS, triggerLine, type EventDraft, type EventSource } from "@open-bots/bot-kit/events";
import { Input } from "@open-bots/bot-ui/components/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useId, type ReactNode } from "react";

import { PHONE_INPUT } from "../connection/ui";

function Row(props: { readonly label: string; readonly htmlFor?: string; readonly error?: string | undefined; readonly children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <label className="text-[12.5px] font-medium text-strong max-md:text-sm" htmlFor={props.htmlFor}>
        {props.label}
      </label>
      {props.children}
      {props.error ? (
        <p className="text-xs text-error-foreground max-md:text-[13px]" role="alert">
          {props.error}
        </p>
      ) : null}
    </div>
  );
}

export function RoutineEventFields(props: {
  readonly draft: EventDraft;
  readonly sources: ReadonlyArray<EventSource>;
  readonly onChange: (patch: Partial<EventDraft>) => void;
  readonly submitted: boolean;
  /** The saved trigger's app, when it is no longer connected. */
  readonly missingApp?: string | null;
}) {
  const { draft, sources } = props;
  const ids = { repo: useId(), label: useId(), team: useId(), project: useId() };
  const check = checkEventDraft(draft);
  const errors = props.submitted ? check.errors : {};
  return (
    <div className="grid gap-3" data-app={draft.app} data-testid="routine-event">
      {sources.length > 0 ? (
        <Row label="In">
          <Select
            onValueChange={(value) => {
              const source = sources.find((candidate) => candidate.appId === value);
              if (source) props.onChange({ appId: source.appId, app: source.app });
            }}
            value={draft.appId}
          >
            <SelectTrigger aria-label="App" className="max-md:min-h-11" data-testid="routine-event-app" size="sm">
              <SelectValue>{sources.find((source) => source.appId === draft.appId)?.name ?? "Pick an app"}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {sources.map((source) => (
                <SelectItem key={source.appId} value={source.appId}>
                  {source.name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </Row>
      ) : null}
      {props.missingApp ? (
        <p className="text-xs text-warning-foreground max-md:text-[13px]" data-testid="routine-event-disconnected">
          {props.missingApp} isn't connected now, so this routine waits. Connect it again in Connect apps.
        </p>
      ) : null}
      {draft.app === "github" ? (
        <>
          <Row error={errors.repo} htmlFor={ids.repo} label="Repository">
            <Input className={PHONE_INPUT} data-testid="routine-event-repo" id={ids.repo} onChange={(event) => props.onChange({ repo: event.target.value })} placeholder="owner/repo" spellCheck={false} value={draft.repo} />
          </Row>
          <Row label="What">
            <Select onValueChange={(value) => props.onChange({ githubKind: value as EventDraft["githubKind"] })} value={draft.githubKind}>
              <SelectTrigger aria-label="What happens" className="max-md:min-h-11" data-testid="routine-event-kind" size="sm">
                <SelectValue>{GITHUB_KINDS.find(([kind]) => kind === draft.githubKind)?.[1]}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {GITHUB_KINDS.map(([kind, label]) => (
                  <SelectItem key={kind} value={kind}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </Row>
          {draft.githubKind !== "review" ? (
            <Row error={errors.label} htmlFor={ids.label} label="Label (optional)">
              <Input className={PHONE_INPUT} data-testid="routine-event-label" id={ids.label} onChange={(event) => props.onChange({ label: event.target.value })} placeholder="bug" spellCheck={false} value={draft.label} />
            </Row>
          ) : null}
        </>
      ) : draft.app === "linear" ? (
        <>
          <Row error={errors.team} htmlFor={ids.team} label="Team">
            <Input className={PHONE_INPUT} data-testid="routine-event-team" id={ids.team} onChange={(event) => props.onChange({ team: event.target.value })} placeholder="ENG" spellCheck={false} value={draft.team} />
          </Row>
          <Row label="What">
            <Select onValueChange={(value) => props.onChange({ linearKind: value as EventDraft["linearKind"] })} value={draft.linearKind}>
              <SelectTrigger aria-label="What happens" className="max-md:min-h-11" data-testid="routine-event-kind" size="sm">
                <SelectValue>{LINEAR_KINDS.find(([kind]) => kind === draft.linearKind)?.[1]}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {LINEAR_KINDS.map(([kind, label]) => (
                  <SelectItem key={kind} value={kind}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </Row>
        </>
      ) : (
        <Row error={errors.project} htmlFor={ids.project} label="Project">
          <Input className={PHONE_INPUT} data-testid="routine-event-project" id={ids.project} onChange={(event) => props.onChange({ project: event.target.value })} placeholder="web" spellCheck={false} value={draft.project} />
        </Row>
      )}
      <div className="grid gap-0.5">
        <p aria-live="polite" className={cn("text-[13px] max-md:text-sm", check.ok ? "text-strong" : "text-muted-foreground")} data-testid="routine-sentence">
          {check.ok ? triggerLine(check.filter) : `When something happens in ${EVENT_APP_NAMES[draft.app]}`}
        </p>
        <p className="text-xs text-muted-foreground max-md:text-[13px]">Checked every 2 minutes. Each run counts toward the day's automatic runs.</p>
      </div>
    </div>
  );
}
