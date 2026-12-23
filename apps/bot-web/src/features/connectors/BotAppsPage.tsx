/**
 * `/bots/$slug/apps`: what a Bot may do in which app. Pick an app, the account, and how far it may
 * go: read runs without asking; write, send and share, and delete each need a toggle (then the
 * Bot's permission level says which of them ask); moving money is off for now; each tool can be turned off for this Bot. Save applies
 * it through the launcher (allowlist, rules bundle, the Bot folder's .mcp.json, the managed rules);
 * Remove revokes one app at once.
 * `?setup=1` (after creating a Bot from a template) starts with its suggested apps.
 */
import {
  ACTING_CLASSES,
  actingClasses,
  addApp,
  CLASS_LABEL,
  classConsequence,
  connectorApp,
  connectorSupport,
  DENIED_CLASSES_V1,
  draftFromAllowlist,
  grantCeiling,
  grantIssues,
  removeApp,
  sameGrant,
  setAccount,
  setClass,
  setToolOff,
  suggestedApps,
  toolSwitches,
  type GrantDraft,
} from "@open-bots/bot-kit/connectors";
import type { CatalogApp, GrantResult, ToolClassName } from "@open-bots/bot-kit/control";
import type { PermissionLevel } from "@open-bots/bot-kit/permissions";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { CheckIcon, LockIcon, PlusIcon, SparklesIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { botPath } from "../../app/shell/selection";
import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useServerInfo } from "../../connection/hooks";
import { runtimeConfig } from "../../connection/runtimeConfig";
import { useBotRecord } from "../../lib/bots";
import { revokeBotGrants, saveBotGrants, useBotConnectors, useConnectorCatalog, useConnectorsOverview, useExecutor } from "../../lib/connectors";
import { useBotPermissionLevel } from "../../lib/permissions";
import { AppsSetupLine } from "./AppsSetup";
import { AllowUnsandboxedDialog, AppMark, ClassChips, ExecutorGate, Notice, PHONE_TAP, SandboxNotice, Section, SmallButton, SWITCH_HIT } from "./parts";
import { ToolSwitches } from "./ToolSwitches";

const devBuild = () => import.meta.env.DEV || runtimeConfig().allowAnyBotProvider === true;
const GRANT_ROWS: ReadonlyArray<ToolClassName> = ["read", "write", "outbound", "destructive", "financial"];

export function BotAppsPage() {
  const { slug } = useParams({ strict: false }) as { slug: string };
  const search = useSearch({ strict: false }) as { setup?: string | number | boolean; add?: string };
  const { directory, record } = useBotRecord(slug);
  const executor = useExecutor();
  const name = record?.spec?.name ?? slug;
  const info = useServerInfo(directory.environmentId);
  const instanceId = record?.state?.providerInstanceId ?? null;
  const driver = info?.providers.find((provider) => provider.instanceId === instanceId)?.driver ?? null;
  const support = connectorSupport({ driver, instanceId, dev: devBuild() });
  return (
    <>
      <PageHeader
        actions={
          <Button className={PHONE_TAP} data-testid="apps-back" render={<Link params={{ slug }} to="/bots/$slug" />} size="sm" variant="ghost">
            {search.setup ? "Skip for now" : "Back to chat"}
          </Button>
        }
        noDetailsToggle
        subtitle={`What ${name} may do in your apps`}
        title={`${name} · Apps`}
      />
      <PageBody>
        {directory.status === "no-control" ? (
          <Notice action={<Button className={`rounded-full px-4 ${PHONE_TAP}`} render={<Link to="/connect" />} size="sm">Connect again</Button>} testId="apps-needs-control" title="Connect this browser again">
            Connect this browser again to see this Bot's apps.
          </Notice>
        ) : record === null ? (
          directory.status === "loading" ? (
            <p className="inline-flex items-center gap-2 px-1 text-sm text-muted-foreground">
              <Spinner className="size-4" /> Loading
            </p>
          ) : (
            <Notice title="No such Bot">There is no Bot named {slug} on this server.</Notice>
          )
        ) : !support.ok ? (
          <Notice
            action={
              <Button className={PHONE_TAP} render={<Link params={{ slug }} to="/bots/$slug/edit" />} size="sm" variant="outline">
                Edit {name}
              </Button>
            }
            testId="apps-claude-only"
            title={support.reason}
          >
            Codex's sandbox restricts writes but not reads, so a Codex Bot could read the key that opens every connected account. Apps work with Bots that
            run on Claude.
          </Notice>
        ) : (
          <ExecutorGate
            executor={executor}
            notConfigured={(off) => (
              <div className="grid gap-3">
                <AppsSetupLine status={off} />
                <Notice
                  action={
                    <Button className={PHONE_TAP} data-testid="bot-apps-connect" render={<Link to="/apps" />} size="sm" variant="outline">
                      Connect apps
                    </Button>
                  }
                  testId="bot-apps-none"
                  title="No apps connected yet"
                >
                  Connect an app first, then give {name} only what it needs.
                </Notice>
              </div>
            )}
          >
            {(status) => (
              <>
                {/* Apps' diagnostics are Settings › Advanced › Apps, never here. */}
                <AppsSetupLine status={status} />
                <GrantEditor add={typeof search.add === "string" ? search.add : null} botName={name} setup={Boolean(search.setup)} slug={slug} spec={record.spec} state={record.state} />
              </>
            )}
          </ExecutorGate>
        )}
      </PageBody>
    </>
  );
}

function GrantEditor(props: {
  /** Connect apps' "Give to a Bot": this app starts in the editor, read only, unsaved. */
  readonly add?: string | null;
  readonly slug: string;
  readonly botName: string;
  readonly setup: boolean;
  readonly spec: Parameters<typeof grantCeiling>[0];
  readonly state: Parameters<typeof grantCeiling>[1];
}) {
  const navigate = useNavigate();
  const connectors = useBotConnectors(props.slug);
  const catalog = useConnectorCatalog();
  const apps = "value" in catalog ? (catalog.value?.apps ?? null) : null;
  const saved = useMemo(() => draftFromAllowlist("value" in connectors ? (connectors.value?.allowlist ?? null) : null), [connectors]);
  const [drafts, setDrafts] = useState<ReadonlyArray<GrantDraft> | null>(null);
  const current = drafts ?? saved;
  const dirty = drafts !== null && !sameGrant(drafts, saved);
  const ceiling = useMemo(() => grantCeiling(props.spec, props.state), [props.spec, props.state]);
  // Acting classes (write, send, delete) need Bash in the sandbox, or the explicit opt-in.
  const overview = useConnectorsOverview();
  const policy = "value" in overview ? (overview.value?.policy ?? null) : null;
  const paused = "value" in overview ? (overview.value?.bots.find((bot) => bot.botId === props.slug)?.paused ?? null) : null;
  const canAct = policy === null || policy.nonReadAllowed;
  const level = useBotPermissionLevel(props.slug);
  const issues = grantIssues(current, ceiling, apps, policy);
  const sandboxIssues = issues.blocking.filter((issue) => issue.kind === "needs-sandbox");
  const suggestions = suggestedApps(props.spec, apps, current);
  const [busy, setBusy] = useState<"save" | "revoke" | string | null>(null);
  const [error, setError] = useState<{ readonly text: string; readonly code?: string } | null>(null);
  const [allowOpen, setAllowOpen] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [result, setResult] = useState<{ readonly kind: "saved" | "revoked"; readonly value?: GrantResult } | null>(null);
  const loaded = connectors.status === "ready" || (connectors.status === "error" && connectors.httpStatus === 404);

  // Give to a Bot (Connect apps' detail): the app joins the draft once the saved grant is read.
  const added = useRef(false);
  useEffect(() => {
    if (added.current || !props.add || !loaded || current.some((draft) => draft.slug === props.add)) return;
    added.current = true;
    setDrafts(addApp(current, props.add));
  }, [props.add, loaded, current]);

  // A save elsewhere (another tab) shows up once nothing is being edited.
  useEffect(() => {
    if (drafts !== null && sameGrant(drafts, saved)) setDrafts(null);
  }, [saved, drafts]);

  /** Choices made so far: one made while a save is under way stays, and that save's "Saved" isn't said of it. */
  const edits = useRef(0);
  const edit = (next: ReadonlyArray<GrantDraft>) => {
    edits.current += 1;
    setResult(null);
    setError(null);
    setDrafts(next);
  };

  const apply = async (next: ReadonlyArray<GrantDraft>, kind: "save" | string) => {
    const at = edits.current;
    setBusy(kind);
    setError(null);
    // The grant shows here before its save is done (the launcher's stream): the last one's "Saved" goes now.
    setResult(null);
    const outcome = await saveBotGrants(props.slug, next);
    setBusy(null);
    if (!outcome.ok) return setError({ text: outcome.error, ...(outcome.code === undefined ? {} : { code: outcome.code }) });
    if (edits.current === at) setResult("snapshot" in outcome.value ? { kind: "saved", value: outcome.value } : { kind: "revoked" });
    return true;
  };

  /** Turns off what needs the sandbox in the apps that have it (reads keep working). */
  const makeReadOnly = (slugs: ReadonlyArray<string>) => {
    let next = current;
    for (const slug of slugs) for (const cls of ACTING_CLASSES) next = setClass(next, slug, cls, false);
    edit(next);
  };

  const save = async () => {
    if ((await apply(current, "save")) === true) {
      setDrafts((now) => (now !== null && sameGrant(now, current) ? null : now));
      if (props.setup) void navigate({ to: botPath(props.slug) });
    }
  };

  /** One click: the app goes at once (from what is saved; other unsaved edits stay). */
  const remove = async (slug: string) => {
    if ((await apply(removeApp(saved, slug), slug)) === true) setDrafts((now) => (now === null ? null : removeApp(now, slug)));
  };

  const revokeAll = async () => {
    setBusy("revoke");
    setError(null);
    setResult(null);
    const outcome = await revokeBotGrants(props.slug);
    setBusy(null);
    if (!outcome.ok) return setError({ text: outcome.error });
    setDrafts(null);
    setResult({ kind: "revoked" });
  };

  const addable = (apps ?? []).filter((app) => !current.some((draft) => draft.slug === app.slug) && (!ceiling.enforced || ceiling.byApp.has(app.slug)));

  if (!loaded) {
    return (
      <p className="inline-flex items-center gap-2 px-1 text-sm text-muted-foreground">
        <Spinner className="size-4" /> Loading {props.botName}'s apps
      </p>
    );
  }

  return (
    <div className="grid gap-7" data-testid="grant-editor">
      {policy !== null ? <SandboxNotice botName={props.botName} paused={paused === "sandbox"} policy={policy} /> : null}
      {paused === "mcp_json_changed" ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-13 text-destructive-foreground" data-testid="apps-paused" role="status">
          {props.botName}'s .mcp.json was edited outside OpenBots, so its apps don't start. Save its apps again to put back the reviewed entry.
        </div>
      ) : paused === "app_held" ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-13 text-destructive-foreground" data-paused="app_held" data-testid="apps-paused" role="status">
          <span className="font-semibold">Paused: another app took one of its apps' names.</span> None of its apps run until you remove that app in Connect apps (it says which).
        </div>
      ) : paused === "above_ceiling" ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-13 text-destructive-foreground" data-paused="above_ceiling" data-testid="apps-paused" role="status">
          <span className="font-semibold">Paused: above this Bot's allowed apps.</span> Its saved grant has more than its spec now allows, so none of its apps run, reads
          included. Remove what it didn't ask for and save.
        </div>
      ) : null}
      {suggestions.some((suggestion) => !suggestion.granted) && (props.setup || saved.length === 0) ? (
        <Section
          description={props.setup ? `${props.botName} works best with these. Add the ones you want, then save; you can change this any time.` : "What this Bot's template suggests."}
          testId="suggested-apps"
          title={props.setup ? "Connect apps" : "Suggested apps"}
        >
          {suggestions
            .filter((suggestion) => !suggestion.granted)
            .map((suggestion) => (
              <div className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-start gap-3 px-4 py-3" data-app={suggestion.slug} data-testid="suggested-app" key={suggestion.slug}>
                <AppMark className="mt-0.5" icons={suggestion.app?.icons} slug={suggestion.slug} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-13.5 font-medium text-strong max-md:text-15">
                    {suggestion.label}
                    {suggestion.optional ? <span className="text-11.5 font-normal text-faint">optional</span> : null}
                  </div>
                  <div className="text-12 text-muted-foreground max-md:text-13.5">{suggestion.reason}</div>
                  {/* What Add turns on, before it does. */}
                  <ClassChips className="mt-1" classes={suggestion.classes} />
                  {!canAct && actingClasses(suggestion.classes).length > 0 ? (
                    <div className="mt-1 text-12 text-faint" data-testid="suggested-read-only">
                      {actingClasses(suggestion.classes)
                        .map((cls) => CLASS_LABEL[cls])
                        .join(", ")}{" "}
                      needs the sandbox: Add gives read only.
                    </div>
                  ) : null}
                  {suggestion.app === null ? (
                    <div className="mt-1 text-12 text-faint">Not added yet: add it on Connect apps first.</div>
                  ) : suggestion.app.state !== "connected" ? (
                    <div className="mt-1 text-12 text-faint">
                      Not connected yet:{" "}
                      <Link className="underline underline-offset-2" to="/apps">
                        connect it
                      </Link>
                      , its tools appear then.
                    </div>
                  ) : null}
                </div>
                <SmallButton
                  data-testid="add-suggested"
                  disabled={suggestion.app === null}
                  onClick={() => {
                    let next = addApp(current, suggestion.slug);
                    // Without the sandbox (and no opt-in), only what may run: reads.
                    for (const cls of suggestion.classes) if (canAct || !ACTING_CLASSES.includes(cls)) next = setClass(next, suggestion.slug, cls, true);
                    edit(next);
                  }}
                  variant="outline"
                >
                  <PlusIcon /> Add
                </SmallButton>
              </div>
            ))}
        </Section>
      ) : null}

      <Section
        actions={
          addable.length > 0 ? (
            <Menu>
              <MenuTrigger render={<SmallButton data-testid="add-app" variant="outline" />}>
                <PlusIcon /> Add an app
              </MenuTrigger>
              <MenuPopup align="end">
                {addable.map((app) => (
                  <MenuItem data-app={app.slug} data-testid="add-app-item" key={app.slug} onClick={() => edit(addApp(current, app.slug))}>
                    <AppMark icons={app.icons} size={16} slug={app.slug} /> {app.name}
                    {app.state !== "connected" ? <span className="ms-auto ps-3 text-11.5 text-faint">not connected</span> : null}
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
          ) : null
        }
        description={ceiling.enforced ? `Imported Bot: at most what it asked for (${[...ceiling.byApp.keys()].map((slug) => connectorApp(slug).label).join(", ") || "no apps"}).` : "Reads run without asking. Anything else asks you every time, with Allow once or Deny."}
        testId="granted-apps"
        title={`${props.botName}'s apps`}
      >
        {current.length === 0 ? (
          <div className="px-4 py-6 text-center text-13 text-muted-foreground" data-testid="no-grants">
            No apps yet. {props.botName} can't reach Gmail, Calendar or anything else until you add an app here.
          </div>
        ) : (
          current.map((draft) => (
            <GrantCard
              app={apps?.find((app) => app.slug === draft.slug) ?? null}
              busy={busy === draft.slug}
              canRemove={busy === null}
              canAct={canAct}
              ceiling={ceiling.enforced ? (ceiling.byApp.get(draft.slug)?.classes ?? []) : null}
              paused={paused !== null && saved.some((entry) => entry.slug === draft.slug)}
              draft={draft}
              key={draft.slug}
              level={level}
              onChange={(next) => edit(next(current))}
              onRemove={() => {
                const isSaved = saved.some((entry) => entry.slug === draft.slug);
                if (isSaved) void remove(draft.slug);
                else edit(removeApp(current, draft.slug));
              }}
              saved={saved.some((entry) => entry.slug === draft.slug)}
            />
          ))
        )}
      </Section>

      {issues.notes.length > 0 || issues.blocking.length > 0 ? (
        <ul className="grid gap-1 px-1 text-12.5" data-testid="grant-issues">
          {sandboxIssues.length > 0 ? (
            <li className="flex flex-wrap items-center gap-x-2 gap-y-1 text-destructive-foreground" data-testid="needs-sandbox">
              <span>
                {sandboxIssues[0]?.message} {sandboxIssues.map((issue) => connectorApp(issue.slug).label).join(", ")} can't send, change or delete here yet.
              </span>
              <SmallButton data-testid="make-read-only" onClick={() => makeReadOnly(sandboxIssues.map((issue) => issue.slug))} variant="outline">
                Make it read-only
              </SmallButton>
            </li>
          ) : null}
          {issues.blocking
            .filter((issue) => issue.kind !== "needs-sandbox")
            .map((issue) => (
              <li className="text-destructive-foreground" key={`${issue.kind}:${issue.slug}`}>
                {issue.message}
              </li>
            ))}
          {issues.notes.map((issue) => (
            <li className="text-muted-foreground" key={`${issue.kind}:${issue.slug}`}>
              {issue.message}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center gap-3 border-t border-border-soft bg-canvas/95 px-4 py-3 backdrop-blur-sm sm:-mx-6 sm:px-6" data-testid="grant-actions">
        <div className="min-w-0 flex-1 text-12.5 text-muted-foreground" role="status">
          {error ? (
            <span className="text-destructive-foreground" data-code={error.code} data-testid="grant-error">
              {error.text}
              {error.code === "sandbox_required" && policy !== null ? (
                <>
                  {" "}
                  <button className="underline underline-offset-2" onClick={() => setAllowOpen(true)} type="button">
                    Allow anyway…
                  </button>
                </>
              ) : null}
            </span>
          ) : result?.kind === "saved" ? (
            <span data-testid="grant-saved">
              Saved: {result.value?.tools.read ?? 0} read tool{result.value?.tools.read === 1 ? "" : "s"}, {result.value?.tools.ask ?? 0} that ask. New chats get them. A chat
              already running stops using apps at once and gets the new ones after 30 idle minutes, or when OpenBots restarts.
            </span>
          ) : result?.kind === "revoked" ? (
            <span data-testid="grant-revoked">Revoked. New conversations get no apps; one already running is refused from its next call.</span>
          ) : dirty ? (
            <span data-testid="grant-dirty">
              Saving applies to new conversations; one already running loses its apps until its session restarts (30 idle min or a server restart).
            </span>
          ) : null}
        </div>
        {saved.length > 0 ? (
          <Button className={PHONE_TAP} data-testid="revoke-all" disabled={busy !== null} onClick={() => setConfirmRevoke(true)} size="sm" variant="ghost-destructive">
            {busy === "revoke" ? <Spinner className="size-4" /> : null} Remove all apps
          </Button>
        ) : null}
        <Button className={PHONE_TAP} busy={busy === "save"} data-testid="save-grants" disabled={busy !== null || !dirty || issues.blocking.length > 0} onClick={() => void save()} size="sm">
          {busy === "save" ? <Spinner className="size-4" /> : null}
          {busy === "save" ? "Saving…" : "Save"}
        </Button>
      </div>
      {policy !== null ? <AllowUnsandboxedDialog onOpenChange={setAllowOpen} open={allowOpen} policy={policy} /> : null}
      {/* It takes the apps from a running conversation at once, so it asks first (C-006). */}
      <Dialog onOpenChange={setConfirmRevoke} open={confirmRevoke}>
        <DialogPopup data-testid="revoke-all-dialog">
          <DialogHeader>
            <DialogTitle className="text-lg">Remove all of {props.botName}'s apps?</DialogTitle>
            <DialogDescription>
              {props.botName} loses {saved.map((entry) => connectorApp(entry.slug).label).join(", ")} for new conversations, and a conversation already running is refused
              from its next call. The accounts stay connected, and the activity log is kept.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button className={PHONE_TAP} onClick={() => setConfirmRevoke(false)} type="button" variant="ghost">
              Cancel
            </Button>
            <Button
              className={PHONE_TAP}
              data-testid="confirm-revoke-all"
              onClick={() => {
                setConfirmRevoke(false);
                void revokeAll();
              }}
              variant="destructive"
            >
              Remove all apps
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}

/** One app of a grant: account, classes (what each means), each tool's switch, Remove. Also the chat's app dialog (`removable: false`). */
export function GrantCard(props: {
  readonly draft: GrantDraft;
  readonly app: CatalogApp | null;
  /** Imported Bots: the classes the spec allows (null: no limit). */
  readonly ceiling: ReadonlyArray<ToolClassName> | null;
  readonly saved: boolean;
  /** Its save or its removal is under way: nothing on it changes until that is done. */
  readonly busy: boolean;
  /** False while another app is being saved or removed: one at a time (each writes the whole grant). */
  readonly canRemove?: boolean;
  /** Acting classes may be turned on (the sandbox, or the opt-in). */
  readonly canAct: boolean;
  /** The saved grant is paused (the launcher starts none of its apps, reads included). */
  readonly paused: boolean;
  /** The Bot's permission level (which classes ask first), null until it is read. */
  readonly level: PermissionLevel | null;
  readonly onChange: (next: (drafts: ReadonlyArray<GrantDraft>) => ReadonlyArray<GrantDraft>) => void;
  readonly onRemove: () => void;
  /** Without a Remove button (the chat's app dialog: Cancel there). */
  readonly removable?: boolean;
  /** "Not connected" links (to Connect apps) left out: the chat's dialog signs in itself. */
  readonly signInHere?: boolean;
}) {
  const { draft, app } = props;
  const look = connectorApp(draft.slug);
  const name = app?.name ?? look.label;
  const accounts = app?.accounts ?? [];
  const overview = useConnectorsOverview();
  const everyBot = "value" in overview ? (overview.value?.toolsOff?.[draft.slug] ?? []) : [];
  return (
    <div className="grid gap-2 px-4 py-3.5" data-app={draft.slug} data-testid="grant-card">
      <div className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 sm:grid-cols-[28px_minmax(0,1fr)_auto_auto]">
        <AppMark icons={app?.icons} slug={draft.slug} />
        <div className="min-w-0">
          <div className="truncate text-14 font-semibold text-strong max-md:text-15.5">{name}</div>
          <div className="truncate text-12 text-muted-foreground">
            {app === null ? "Not added yet" : app.state === "connected" ? `${app.tools.length} ${app.tools.length === 1 ? "tool" : "tools"}` : "Not connected yet"}
            {props.saved ? null : " · not saved"}
          </div>
        </div>
        {accounts.length > 0 ? (
          <Select
            disabled={props.busy}
            onValueChange={(value) => {
              if (typeof value === "string") props.onChange((drafts) => setAccount(drafts, draft.slug, value === "any" ? null : value));
            }}
            value={draft.account ?? "any"}
          >
            <SelectTrigger
              aria-label={`${name} account`}
              className="w-64 touch:min-h-11 max-sm:order-last max-sm:col-span-3 max-sm:w-full"
              data-testid="grant-account"
              size="sm"
              // A long address truncates here: the full one on hover, and wrapped in the list (C-008).
              title={draft.account === undefined ? (accounts[0]?.label ?? undefined) : (accounts.find((account) => account.id === draft.account)?.label ?? draft.account)}
            >
              {/* "signed-in" vs "pinned": signing in with another account later switches an unpinned grant. */}
              <SelectValue>{(value: string) => (value === "any" ? `${accounts[0]?.label ?? "Account"} · signed-in` : `${accounts.find((account) => account.id === value)?.label ?? value} · pinned`)}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem className="break-all whitespace-normal" value="any">
                Whichever account is signed in (now {accounts[0]?.label ?? "none"})
              </SelectItem>
              {accounts.map((account) => (
                <SelectItem className="break-all whitespace-normal" key={account.id} value={account.id}>
                  Only {account.label} (pinned)
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : null}
        {props.removable === false ? null : (
          <SmallButton className={accounts.length > 0 ? undefined : "col-start-3 sm:col-start-4"} data-testid="remove-app" disabled={props.busy || props.canRemove === false} onClick={props.onRemove} variant="ghost-destructive">
            {props.busy ? <Spinner className="size-3.5" /> : null} Remove
          </SmallButton>
        )}
      </div>
      <ul className="grid gap-0.5">
        {/* Only the classes this app has tools for (C-005); a granted one stays so it can be turned off. */}
        {GRANT_ROWS.filter((cls) => cls === "read" || app === null || app.tools.length === 0 || (app.classes[cls] ?? 0) > 0 || draft.classes.includes(cls)).map((cls) => {
          const denied = DENIED_CLASSES_V1.includes(cls);
          const always = cls === "read";
          const beyond = props.ceiling !== null && !props.ceiling.includes(cls) && !always;
          const on = draft.classes.includes(cls);
          const count = app?.classes[cls] ?? 0;
          const needsSandbox = !props.canAct && ACTING_CLASSES.includes(cls);
          // Something on can always be turned off; a new acting class needs the sandbox (or the opt-in).
          const disabled = props.busy || always || denied || (beyond && !on) || (needsSandbox && !on);
          // Sending and deleting carry the same weight here as in the details pane and the cards.
          const weighty = on && (cls === "outbound" || cls === "destructive");
          return (
            <li key={cls}>
              <label
                className={cn(
                  "flex min-w-0 items-start gap-3 rounded-lg px-2 py-2 max-md:min-h-14",
                  disabled ? "cursor-default" : "cursor-pointer hover:bg-row-hover",
                  denied && "opacity-70",
                  weighty && "bg-warning-surface/40",
                )}
                data-class={cls}
                data-testid="grant-class"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 text-13 font-medium text-strong max-md:text-15">
                    {CLASS_LABEL[cls]}
                    {weighty ? (
                      <ClassChips classes={[cls]} />
                    ) : count > 0 && !denied ? (
                      <span className="text-11.5 font-normal text-faint max-sm:hidden">
                        {count} tool{count === 1 ? "" : "s"}
                      </span>
                    ) : null}
                    {denied ? <LockIcon aria-label="Off for now" className="size-3 text-faint" /> : null}
                    {always ? <span className="text-11.5 font-normal text-faint">always on</span> : null}
                  </span>
                  <span className="block text-12 text-muted-foreground max-md:text-13.5" data-testid="class-consequence">
                    {always && props.paused
                      ? // The check stays: it is what runs once the pause ends.
                        "Paused with the rest of this grant."
                      : beyond && !on
                      ? `This imported Bot didn't ask for this.`
                      : needsSandbox && !on
                        ? "Needs the sandbox on this server."
                        : needsSandbox
                          ? `${classConsequence(cls, { label: name, kind: look.kind }, props.level)} Paused without the sandbox.`
                          : classConsequence(cls, { label: name, kind: look.kind }, props.level)}
                  </span>
                </span>
                {always ? (
                  // Not a disabled switch (it reads as off in dark mode): read is simply on.
                  <CheckIcon aria-label={`${CLASS_LABEL[cls]} in ${name}: always on`} className="mt-0.5 size-4 shrink-0 text-strong" data-testid="grant-read" />
                ) : denied ? null : (
                  <Switch
                    aria-label={`${CLASS_LABEL[cls]} in ${name}`}
                    checked={on}
                    className={SWITCH_HIT}
                    data-testid={`grant-${cls}`}
                    disabled={disabled}
                    onCheckedChange={(checked) => props.onChange((drafts) => setClass(drafts, draft.slug, cls, checked))}
                    size="sm"
                  />
                )}
              </label>
            </li>
          );
        })}
      </ul>
      {app !== null ? (
        <ToolSwitches
          appName={name}
          disabled={props.busy}
          groups={toolSwitches(app.tools, { off: draft.off ?? [], everyBot, classes: draft.classes })}
          onToggle={(appTool, on) => props.onChange((drafts) => setToolOff(drafts, draft.slug, appTool, !on))}
        />
      ) : null}
      {app !== null && app.state !== "connected" && props.signInHere !== true ? (
        <p className="flex items-center gap-1.5 px-2 text-12 text-faint">
          <SparklesIcon className="size-3" /> Saved grants wait: {name}'s tools appear once you{" "}
          <Link className="underline underline-offset-2" to="/apps">
            connect it
          </Link>
          .
        </p>
      ) : null}
    </div>
  );
}
