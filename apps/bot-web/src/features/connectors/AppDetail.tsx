/**
 * An app's detail (docs/design/apps-v2.md §3), a view of Connect apps (T3's settings rows): its
 * icon, name and line with Connect or Connected; What it can do (Reads, Changes, Sends, Deletes,
 * with no word on asking: each Bot's permission level decides that; Move money off; then each
 * tool's switch, folded: off for every Bot);
 * Bots with access (each a link to
 * that Bot's Apps) and Give to a Bot; Accounts (a row each: its health, "⋯" Sign in again, Rename,
 * Disconnect; then Add another account); Remove last.
 */
import { botsUsingApp, CANCEL_FAILED_LINE, cardLine, CLASS_ORDER, connectorSupport, revocationLine, toolSwitches, type AppCard } from "@open-bots/bot-kit/connectors";
import type { CatalogAccount, CatalogApp, ExecutorStatus, ToolClassName } from "@open-bots/bot-kit/control";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Input } from "@open-bots/bot-ui/components/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { SettingsGroup } from "@open-bots/bot-ui/components/SettingsGroup";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, EllipsisIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { useServerInfo } from "../../connection/hooks";
import { runtimeConfig } from "../../connection/runtimeConfig";
import { useBotDirectory } from "../../lib/bots";
import { disconnectAccount, renameAccount, setAppToolsOff, useConnectorsOverview } from "../../lib/connectors";
import { connectCard } from "./AppCard";
import { RemoveAppDialog } from "./RemoveAppDialog";
import { closeConnectApps } from "./dialogStore";
import { AppMark, Crossfade, PHONE_TAP, SmallButton } from "./parts";
import { ToolSwitches } from "./ToolSwitches";
import { resetConnectFlow, startAppConnect, useConnectFlow } from "./useConnectFlow";

const ROW = "flex min-h-12 items-center gap-3 px-3 py-2.5 sm:px-4";
const devBuild = () => import.meta.env.DEV || runtimeConfig().allowAnyBotProvider === true;

/** "Reads" … in the detail's words, with what each covers in an app like it. */
const CAPABILITY: Readonly<Record<ToolClassName, string>> = { read: "Reads", write: "Changes", outbound: "Sends", destructive: "Deletes", financial: "Move money" };

function accountHealth(account: CatalogAccount): { readonly line: string; readonly tone: "ok" | "warn" } {
  if (account.signIn === "reconnect" || account.health === "credentials_rejected" || account.health === "forbidden") return { line: "Signed out", tone: "warn" };
  if (account.health === "upstream_unavailable") return { line: "Not answering right now", tone: "warn" };
  return { line: "Working", tone: "ok" };
}

export function AppDetailView(props: { readonly card: AppCard; readonly status: ExecutorStatus | null }) {
  const { card } = props;
  const app = card.app;
  const requirement = app?.requirements[0] ?? null;
  const { flow } = useConnectFlow(app, requirement?.name ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  // Kept here, not in the account's row: the row goes once the account is unlinked, the dialog's answer stays.
  const [disconnecting, setDisconnecting] = useState<CatalogAccount | null>(null);
  const overview = useConnectorsOverview();
  const directory = useBotDirectory();
  const used = "value" in overview ? (overview.value ?? null) : null;
  const bots = app ? botsUsingApp(used, app.slug) : [];
  const records = new Map(directory.records.map((record) => [record.slug, record]));
  const names = new Map(directory.records.map((record) => [record.slug, record.spec?.name ?? record.slug]));
  const connect = async () => {
    setBusy(true);
    setError(null);
    const problem = await connectCard(card, props.status);
    setBusy(false);
    if (problem) setError(problem);
  };
  const working = busy || flow.status === "starting" || flow.status === "waiting";
  const connected = card.state === "connected" || card.state === "no_sign_in";
  const many = requirement?.cardinality !== "one";
  return (
    <div className="grid gap-6" data-card={card.key} data-testid="app-detail">
      {/* The card's row, larger: the same states in place (Connect, Connecting…, Connected in words). */}
      <div className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-x-3">
        <AppMark className="rounded-[12px]" icons={card.icons} size={48} slug={card.tile} />
        <div className="min-w-0">
          <h3 className="truncate text-16 font-medium leading-6 text-strong">{card.name}</h3>
          <Crossfade className="min-w-0 text-14 leading-5" face={flow.status === "waiting" || flow.status === "failed" ? flow.status : "line"} faceClassName="min-w-0 truncate">
            <p className={cn("truncate", flow.status === "failed" && !flow.quiet ? "text-destructive-foreground" : "text-muted-foreground")} title={card.description}>
              {flow.status === "waiting" ? (flow.cancelFailed ? CANCEL_FAILED_LINE : "Finish in the window that opened") : flow.status === "failed" ? flow.error : cardLine(card)}
            </p>
          </Crossfade>
        </div>
        <Crossfade className="justify-items-end" face={connected || flow.status === "done" ? "connected" : working ? "working" : "connect"}>
          {connected || flow.status === "done" ? (
            <span className="px-1 text-13 text-success-foreground" data-testid="app-connected">
              Connected
            </span>
          ) : card.state === "down" || card.state === "unavailable" ? null : (
            <SmallButton className="h-[26px] min-w-[97px] rounded-full bg-control px-3 text-13 font-normal sm:h-[26px] sm:text-13 touch:h-11 max-md:px-4 max-md:text-15" data-testid="detail-connect" disabled={working} onClick={() => void connect()} variant="ghost">
              {working ? <Spinner className="size-3.5" /> : null} {working ? "Connecting…" : card.state === "signed_out" ? "Sign in again" : card.state === "add" ? "Add" : "Connect"}
            </SmallButton>
          )}
        </Crossfade>
      </div>
      {error ? (
        <p className="text-xs text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}

      <Capabilities app={app} toolsOff={used === null ? null : (used.toolsOff ?? null)} />

      {app !== null ? (
        <section className="grid gap-2" data-testid="detail-bots">
          <div className="flex items-center gap-3 px-1">
            <h4 className="min-w-0 flex-1 text-sm text-foreground/70">Bots with access</h4>
            <GiveToBot app={app} granted={bots} />
          </div>
          {bots.length === 0 ? (
            <p className="px-1 text-xs text-muted-foreground">No Bot has it yet.</p>
          ) : (
            <SettingsGroup>
              {bots.map((slug) => {
                const record = records.get(slug);
                return (
                  <Link className={cn(ROW, "hover:bg-row-hover")} data-testid="detail-bot" key={slug} onClick={() => closeConnectApps()} params={{ slug }} to="/bots/$slug/apps">
                    <BotAvatar color={record?.spec?.avatar?.color ?? "#888"} label={names.get(slug) ?? slug} shape={record?.spec?.avatar?.shape ?? "circle"} size={24} />
                    <span className="min-w-0 flex-1 truncate text-sm text-foreground">{names.get(slug) ?? slug}</span>
                    <ChevronRightIcon className="size-4 text-muted-foreground" />
                  </Link>
                );
              })}
            </SettingsGroup>
          )}
        </section>
      ) : null}

      {app !== null && requirement !== null ? (
        <section className="grid gap-2" data-testid="detail-accounts">
          <h4 className="px-1 text-sm text-foreground/70">Accounts</h4>
          <SettingsGroup>
            {app.accounts.map((account) => (
              <AccountRow account={account} app={app} key={account.id} onDisconnect={() => setDisconnecting(account)} requirement={requirement.name} />
            ))}
            {app.accounts.length === 0 || many ? (
              <button className={cn(ROW, "w-full text-start text-sm text-foreground hover:bg-row-hover")} data-testid="detail-add-account" disabled={working} onClick={() => void connect()} type="button">
                <PlusIcon className="size-4 text-muted-foreground" /> {app.accounts.length === 0 ? `Sign in to ${requirement.providerName}` : "Add another account"}
              </button>
            ) : null}
          </SettingsGroup>
        </section>
      ) : app !== null ? (
        <p className="px-1 text-xs text-muted-foreground">No sign-in needed.</p>
      ) : null}

      {app !== null && requirement !== null && disconnecting !== null ? (
        <DisconnectDialog account={disconnecting} app={app} bots={bots.map((slug) => names.get(slug) ?? slug)} onOpenChange={(open) => (open ? undefined : setDisconnecting(null))} open requirement={requirement.name} />
      ) : null}
      {app !== null ? (
        <div>
          <Button className={PHONE_TAP} data-testid="detail-remove" onClick={() => setRemoving(true)} size="sm" variant="ghost-destructive">
            Remove {app.name}
          </Button>
          <RemoveAppDialog app={app} botNames={names} bots={bots.map((slug) => names.get(slug) ?? slug)} onOpenChange={setRemoving} open={removing} twins={[]} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * What it can do, and each tool's switch. `toolsOff`: the overview's tools off for every Bot, by
 * app (null: not read yet, or a launcher without them: the switches can't be used).
 */
function Capabilities(props: { readonly app: CatalogApp | null; readonly toolsOff: Readonly<Record<string, ReadonlyArray<string>>> | null }) {
  const { app } = props;
  // The list a toggle is saving, shown at once; the overview's again once it is saved.
  const [pending, setPending] = useState<ReadonlyArray<string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (app === null) return <p className="px-1 text-xs text-muted-foreground">What it can do shows once it's added.</p>;
  const off = pending ?? props.toolsOff?.[app.slug] ?? [];
  const on = app.tools.filter((tool) => !off.includes(tool.appTool));
  const counts = CLASS_ORDER.map((cls) => [cls, on.filter((tool) => tool.class === cls)] as const).filter(([, tools]) => tools.length > 0);
  if (app.tools.length === 0 && app.filtered.length === 0) return null;
  const money = app.filtered.some((tool) => tool.class === "financial") || app.classes.financial > 0;
  const toggle = async (appTool: string, turnOn: boolean) => {
    const next = turnOn ? off.filter((name) => name !== appTool) : [...off, appTool];
    setPending(next);
    setError(null);
    const outcome = await setAppToolsOff(app.slug, next);
    setPending(null);
    if (!outcome.ok) setError(outcome.error);
    else if (outcome.value.failed.length > 0) setError(`Saved, but ${outcome.value.failed.length === 1 ? "one Bot" : `${outcome.value.failed.length} Bots`} kept the tools they had: ${outcome.value.failed[0]!.error}`);
  };
  return (
    <section className="grid gap-2" data-testid="detail-capabilities">
      <h4 className="px-1 text-sm text-foreground/70">What it can do</h4>
      <SettingsGroup>
        {counts
          .filter(([cls]) => cls !== "financial")
          .map(([cls, tools]) => (
            <div className={ROW} data-class={cls} data-testid="detail-capability" key={cls}>
              <span className="min-w-0 flex-1 text-sm text-foreground">
                {CAPABILITY[cls]} <span className="text-muted-foreground">({tools.length})</span>
              </span>
            </div>
          ))}
        {money ? (
          <div className={ROW} data-testid="detail-money">
            <span className="min-w-0 flex-1 text-sm text-muted-foreground">Move money: off in OpenBots</span>
          </div>
        ) : null}
      </SettingsGroup>
      <ToolSwitches appName={app.name} disabled={pending !== null || props.toolsOff === null} groups={toolSwitches(app.tools, { off })} onToggle={(appTool, turnOn) => void toggle(appTool, turnOn)} />
      {error === null ? null : (
        <p className="px-1 text-xs text-destructive-foreground" data-testid="tool-switches-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** Give to a Bot: a Menu of Claude Bots; one opens its Apps page (its grant editor), where this app starts read only. */
function GiveToBot(props: { readonly app: CatalogApp; readonly granted: ReadonlyArray<string> }) {
  const directory = useBotDirectory();
  const info = useServerInfo(directory.environmentId);
  const navigate = useNavigate();
  const eligible = directory.records.filter((record) => {
    if (props.granted.includes(record.slug)) return false;
    const instanceId = record.state?.providerInstanceId ?? null;
    const driver = info?.providers.find((provider) => provider.instanceId === instanceId)?.driver ?? null;
    return connectorSupport({ driver, instanceId, dev: devBuild() }).ok;
  });
  if (eligible.length === 0) return null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button data-testid="detail-give" size="xs" variant="ghost">
            <PlusIcon /> Give to a Bot
          </Button>
        }
      />
      <MenuPopup align="end">
        {eligible.map((record) => (
          <MenuItem
            data-testid="detail-give-bot"
            key={record.slug}
            onClick={() => {
              closeConnectApps();
              void navigate({ to: "/bots/$slug/apps", params: { slug: record.slug }, search: { add: props.app.slug } as never });
            }}
          >
            {record.spec?.name ?? record.slug}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

function AccountRow(props: { readonly app: CatalogApp; readonly account: CatalogAccount; readonly requirement: string; readonly onDisconnect: () => void }) {
  const { account, app } = props;
  const health = accountHealth(account);
  const [renaming, setRenaming] = useState(false);
  return (
    <div className={ROW} data-account={account.id} data-testid="detail-account">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-foreground" data-testid="detail-account-label">
          {account.label}
        </span>
        <span className={cn("block text-xs", health.tone === "warn" ? "text-warning-foreground" : "text-muted-foreground")}>{health.line}</span>
      </span>
      {health.line === "Signed out" ? (
        <SmallButton data-testid="detail-account-sign-in" onClick={() => void startAppConnect(app, props.requirement, { account: account.id })} variant="outline">
          Sign in again
        </SmallButton>
      ) : null}
      <Menu>
        <MenuTrigger
          render={
            <Button aria-label={`${account.label} options`} className={PHONE_TAP} data-testid="detail-account-more" size="icon-xs" variant="ghost">
              <EllipsisIcon />
            </Button>
          }
        />
        <MenuPopup align="end">
          <MenuItem data-testid="detail-account-again" onClick={() => void startAppConnect(app, props.requirement, { account: account.id })}>
            Sign in again
          </MenuItem>
          <MenuItem data-testid="detail-account-rename" onClick={() => setRenaming(true)}>
            Rename
          </MenuItem>
          <MenuItem data-testid="detail-account-disconnect" onClick={props.onDisconnect} variant="destructive">
            Disconnect
          </MenuItem>
        </MenuPopup>
      </Menu>
      <RenameDialog account={account} onOpenChange={setRenaming} open={renaming} />
    </div>
  );
}

function RenameDialog(props: { readonly account: CatalogAccount; readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const [label, setLabel] = useState(props.account.label);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    const result = await renameAccount(props.account.id, label);
    setBusy(false);
    if (!result.ok) return setError(result.code === "bad_label" ? "A name is one line, up to 120 characters." : result.status === 0 ? result.error : "The name wasn't saved. Try again.");
    props.onOpenChange(false);
  };
  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup className="max-w-sm" data-testid="rename-account-dialog">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-lg">Rename</DialogTitle>
          </DialogHeader>
          <div className="grid gap-1.5 px-6">
            <Input aria-label="Name" data-testid="rename-account-input" maxLength={120} onChange={(event) => setLabel(event.currentTarget.value)} value={label} />
            {error ? (
              <p className="text-xs text-destructive-foreground" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button onClick={() => props.onOpenChange(false)} type="button" variant="ghost">
              Cancel
            </Button>
            <Button busy={busy} data-testid="rename-account-save" type="submit">
              {busy ? <Spinner className="size-4" /> : null} Rename
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function DisconnectDialog(props: { readonly app: CatalogApp; readonly requirement: string; readonly account: CatalogAccount; readonly bots: ReadonlyArray<string>; readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revocation, setRevocation] = useState<"automatic" | "manual" | null | undefined>(undefined);
  const provider = props.app.requirements.find((req) => req.name === props.requirement)?.providerName ?? props.app.name;
  const run = async () => {
    setBusy(true);
    setError(null);
    const result = await disconnectAccount(props.app, props.requirement, props.account.id);
    setBusy(false);
    if (!result.ok) return setError(result.status === 0 ? result.error : "It wasn't disconnected. Try again.");
    resetConnectFlow(props.app);
    setRevocation(result.value.deleted ? result.value.revocation : "manual");
  };
  const done = revocation !== undefined;
  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup data-testid="disconnect-dialog">
        <DialogHeader>
          <DialogTitle className="text-lg">{done ? `Disconnected ${props.account.label}` : `Disconnect ${props.account.label}?`}</DialogTitle>
          <DialogDescription data-testid="disconnect-line">
            {done
              ? revocationLine(revocation ?? null, provider)
              : props.bots.length > 0
                ? `${props.bots.join(", ")} ${props.bots.length === 1 ? "loses" : "lose"} ${props.app.name} until you sign in again; ${props.bots.length === 1 ? "its" : "their"} access stays set.`
                : `${props.app.name} can't use this account until you sign in again.`}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="px-6 text-xs text-destructive-foreground" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button onClick={() => props.onOpenChange(false)} type="button" variant="ghost">
            {done ? "Done" : "Cancel"}
          </Button>
          {done ? null : (
            <Button busy={busy} data-testid="confirm-disconnect" onClick={() => void run()} variant="destructive">
              {busy ? <Spinner className="size-4" /> : null} Disconnect
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
