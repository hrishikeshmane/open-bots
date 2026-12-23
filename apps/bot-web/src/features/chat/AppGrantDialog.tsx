/**
 * The grant editor for one app, from a chat's app card (docs/hld/connect-from-chat.md): the same
 * app card as Bot settings → Apps (account, classes and what each means), starting from the Bot's
 * saved grant with this app at read only, whatever the Bot asked for. Acting classes need the
 * sandbox (the editor and the launcher both refuse them without it), an imported Bot keeps its
 * ceiling. Opening reads the Bot's grant again first (the editor mounts only then, so no stale
 * toggle shows), and Save writes only this app's entry over the grant as the launcher has it at
 * that moment (`saveAppGrant`: the other apps and their account pins stay; a grant that can't be
 * read changes nothing; connect-from-chat review F1). Not signed in to the app yet: Sign in, in the
 * same dialog. Once saved, the Bot's sessions restart (RC-02) so its next turn starts with the app.
 */
import { CANCEL_FAILED_LINE, accessList, addApp, connectorApp, grantIssues, sameGrant } from "@open-bots/bot-kit/connectors";
import type { CatalogApp, ToolClassName } from "@open-bots/bot-kit/control";
import { PERMISSION_LEVEL_COPY } from "@open-bots/bot-kit/permissions";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { useEffect, useState } from "react";

import { restartBotSessions } from "../../lib/bots/sessions";
import { refreshConnectors, saveAppGrant } from "../../lib/connectors";
import { useBotPermissionLevel } from "../../lib/permissions";
import { GrantCard } from "../connectors/BotAppsPage";
import { PHONE_TAP } from "../connectors/parts";
import { useConnectFlow } from "../connectors/useConnectFlow";
import type { AppChatContext } from "./appChat";

interface DialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly context: AppChatContext;
  readonly app: CatalogApp;
  readonly botName: string;
  /** What the Bot said it needs: shown, never applied. */
  readonly wants: ReadonlyArray<ToolClassName>;
  readonly signedIn: boolean;
  /** Save began, and ended without `onSaved` (it failed): the card's Continue waits in between. */
  readonly onSaving: (saving: boolean) => void;
  readonly onSaved: (report: { readonly waiting: number }) => void;
}

export function AppGrantDialog(props: DialogProps) {
  // Each opening reads the grant again, then mounts a fresh editor over it (its own key).
  const [opening, setOpening] = useState<{ readonly key: number; readonly ready: boolean }>({ key: 0, ready: false });
  useEffect(() => {
    if (!props.open) return;
    let live = true;
    setOpening((current) => ({ key: current.key + 1, ready: false }));
    void refreshConnectors(`bot:${props.context.slug}`).then(() => {
      if (live) setOpening((current) => ({ ...current, ready: true }));
    });
    return () => {
      live = false;
    };
  }, [props.open, props.context.slug]);
  const ready = opening.ready && !props.context.loading;
  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup className="max-w-xl" data-testid="app-grant-dialog">
        {ready && props.context.grantError === null ? (
          <GrantEditorBody key={opening.key} {...props} />
        ) : (
          <div className="grid gap-3 p-6" data-testid="app-grant-checking">
            <DialogTitle className="text-lg">
              Give {props.botName} {props.app.name || connectorApp(props.app.slug).label}
            </DialogTitle>
            <p className="inline-flex items-center gap-2 text-sm text-muted-foreground" role="status">
              {props.context.grantError !== null ? `Couldn't read ${props.botName}'s apps just now: ${props.context.grantError}` : <><Spinner className="size-4" /> Reading {props.botName}'s apps…</>}
            </p>
            <DialogFooter>
              <Button className={PHONE_TAP} onClick={() => props.onOpenChange(false)} type="button" variant="ghost">
                Cancel
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function GrantEditorBody(props: DialogProps) {
  const { context, app } = props;
  // The grant just read, with this app added at read only when it has none.
  const [drafts, setDrafts] = useState(() => addApp(context.saved, app.slug));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requirement = app.requirements[0] ?? null;
  const flow = useConnectFlow(app, requirement?.name ?? null);
  useEffect(() => {
    if (flow.flow.status === "done") void refreshConnectors("catalog");
  }, [flow.flow.status]);

  const draft = drafts.find((entry) => entry.slug === app.slug) ?? null;
  const canAct = context.policy === null || context.policy.nonReadAllowed;
  const level = useBotPermissionLevel(context.slug);
  const issues = grantIssues(drafts, context.ceiling, context.apps, context.policy);
  const blocking = issues.blocking.filter((issue) => issue.slug === app.slug);
  const changed = !sameGrant(drafts, context.saved);
  const label = app.name || connectorApp(app.slug).label;
  const beyondRead = props.wants.filter((cls) => cls !== "read");

  const save = async () => {
    if (draft === null) return;
    setBusy(true);
    setError(null);
    props.onSaving(true);
    // Only this app's entry, over the grant as the launcher has it now.
    const outcome = await saveAppGrant(context.slug, draft);
    if (!outcome.ok) {
      setBusy(false);
      props.onSaving(false);
      setError(outcome.code === "sandbox_required" ? `${outcome.error} Turn off write, send and delete to give read now.` : outcome.error);
      return;
    }
    // The Bot's chat starts a new session for it (quiet threads now, busy ones once quiet).
    const report =
      context.projectId === null
        ? { applied: 0, waiting: 0, background: 0, failed: 0 }
        : await restartBotSessions({ environmentId: context.environmentId, projectId: context.projectId, slug: context.slug, homeThreadId: context.homeThreadId });
    await refreshConnectors(`bot:${context.slug}`);
    setBusy(false);
    props.onSaved({ waiting: report.waiting + report.failed });
  };

  return (
    <>
        <DialogHeader>
          <DialogTitle className="text-lg">
            Give {props.botName} {label}
          </DialogTitle>
          <DialogDescription>
            {level === null ? "Reads run without asking." : `Reads run without asking; ${props.botName} ${PERMISSION_LEVEL_COPY[level].apps}.`}
            {beyondRead.length > 0 ? ` ${props.botName} asked to ${accessList(props.wants)}: turn on what you want; only read is on to start.` : null}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 px-6 pb-2" data-testid="app-grant-editor">
          {draft !== null ? (
            <div className="overflow-hidden rounded-xl surface-edge bg-surface">
              <GrantCard
                app={app}
                busy={busy}
                canAct={canAct}
                ceiling={context.ceiling.enforced ? (context.ceiling.byApp.get(app.slug)?.classes ?? []) : null}
                draft={draft}
                level={level}
                onChange={(next) => setDrafts(next(drafts))}
                onRemove={() => props.onOpenChange(false)}
                paused={false}
                removable={false}
                saved={context.saved.some((entry) => entry.slug === app.slug)}
                signInHere
              />
            </div>
          ) : null}
          {app.state !== "connected" && requirement !== null ? (
            <div className="flex flex-wrap items-center gap-2 text-12.5 text-muted-foreground max-md:text-13.5" data-testid="app-grant-sign-in">
              <span className="min-w-0 flex-1">
                {flow.flow.status === "waiting" && flow.flow.cancelFailed ? CANCEL_FAILED_LINE : flow.flow.status === "done" ? `Signed in${flow.flow.account ? ` as ${flow.flow.account.label}` : ""}.` : `Nobody is signed in to ${label} yet: its tools appear once you are.`}
              </span>
              {flow.flow.status === "starting" || flow.flow.status === "waiting" ? (
                <Button className={PHONE_TAP} onClick={() => void flow.cancel()} size="sm" variant="ghost">
                  <Spinner className="size-3.5" /> {flow.flow.status === "starting" ? "Opening sign-in…" : "Finish signing in in the new tab"}
                </Button>
              ) : flow.flow.status === "done" ? null : (
                <Button className={PHONE_TAP} data-testid="app-grant-sign-in-button" onClick={() => void flow.start()} size="sm" variant="outline">
                  Sign in with {requirement.providerName || label}
                </Button>
              )}
            </div>
          ) : null}
          {flow.flow.status === "failed" ? (
            <p className="text-12.5 text-destructive-foreground" role="alert">
              {flow.flow.error}
            </p>
          ) : null}
          {blocking.map((issue) => (
            <p className="text-12.5 text-destructive-foreground" data-testid="app-grant-issue" key={`${issue.kind}:${issue.slug}`}>
              {issue.message}
            </p>
          ))}
          {error ? (
            <p className="text-12.5 text-destructive-foreground" data-testid="app-grant-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button className={PHONE_TAP} onClick={() => props.onOpenChange(false)} type="button" variant="ghost">
            Cancel
          </Button>
          <Button className={PHONE_TAP} busy={busy} data-testid="app-grant-save" disabled={!changed || blocking.length > 0} onClick={() => void save()} type="button">
            {busy ? <Spinner className="size-4" /> : null}
            {busy ? "Saving…" : `Give ${label}`}
          </Button>
        </DialogFooter>
    </>
  );
}
