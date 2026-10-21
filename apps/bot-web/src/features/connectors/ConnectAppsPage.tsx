/**
 * Connect apps as OpenBots' own (docs/design/apps-v2.md §1; calm-ui §1.7: Grok's apps dialog in T3's
 * Dialog). The sidebar's pill opens it over the page you are on (`ConnectAppsDialog`, one for the
 * whole app: `openConnectApps(view)` from anywhere); `/apps` is the same body as a page. One search
 * (names, lines, categories; a pasted URL becomes Add from a URL), the chips, Recommended, every
 * app A–Z as Grok's cards, and the quiet Add from a URL row. Tapping a card opens its detail; its
 * end control does its own thing. Signing in happens here too (a popup to the service and back to
 * our own page, a key form, the one-time sign-in key): nothing of the apps runtime shows; its
 * address, version, log and diagnostics are in Settings › Advanced. Adding or connecting an app
 * gives no Bot anything: that's the Bot's Apps page or a chat's card.
 */
import {
  APP_GROUPS,
  appsPower,
  canTurnOn,
  CODEX_NO_APPS,
  connectedCards,
  connectedCount,
  filterCards,
  MORE_GROUPS,
  noAppLine,
  pastedUrl,
  recommendedCards,
  SIGN_INS_LINE,
  type AppCard,
  type AppGroupId,
} from "@open-bots/bot-kit/connectors";
import type { CatalogApp, ExecutorStatus } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@open-bots/bot-ui/components/input-group";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Toggle, ToggleGroup } from "@open-bots/bot-ui/components/toggle-group";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { toast } from "~/lib/toast";
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, LinkIcon, PlusIcon, SearchIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useIsPhoneCredential } from "../../connection/control";
import { removeApp, turnOnApps, useAppsLive, useConnectorsOverview, useExecutor } from "../../lib/connectors";
import { AddFromUrlView } from "./AddFromUrl";
import { AppCardView } from "./AppCard";
import { AppDetailView } from "./AppDetail";
import { AppsSetupLine, HeldApps } from "./AppsSetup";
import { useAppCards } from "./appsModel";
import { clearFocus, currentView, mountAppsPage, openConnectApps, popView, pushView, setAppsDialogOpen, useAppsDialog, type AppsView } from "./dialogStore";
import { AppMark, ExecutorGate } from "./parts";
import { KeyFormView, SignInKeyView } from "./SignInViews";
import { resetConnectFlow } from "./useConnectFlow";

/** The page: the same body under the shell's header (Back on a phone). `?app=<id>`: back from a same-tab sign-in. */
export function ConnectAppsPage() {
  useEffect(() => mountAppsPage(), []);
  useEffect(() => {
    const app = new URLSearchParams(window.location.search).get("app");
    if (app) openConnectApps({ kind: "grid" }, { focus: `app:${app}` });
  }, []);
  return (
    <>
      <PageHeader actions={<ConnectedSummary />} noDetailsToggle title="Connect apps" />
      <PageBody>
        <ConnectAppsBody page />
      </PageBody>
    </>
  );
}

/** The one dialog over the current page (the sidebar footer's pill, first-run cards, chat cards). */
export function ConnectAppsDialog() {
  const dialog = useAppsDialog();
  const view = currentView(dialog);
  return (
    <Dialog onOpenChange={setAppsDialogOpen} open={dialog.open}>
      <DialogPopup bottomStickOnMobile className="max-w-3xl" data-testid="connect-apps-dialog" data-view={view.kind}>
        <DialogHeader className="flex-row items-center gap-3 pe-14">
          {view.kind === "grid" ? (
            <DialogTitle className="min-w-0 flex-1 text-xl font-semibold">Connect apps</DialogTitle>
          ) : (
            <>
              <button aria-label="Back" className="-ms-1.5 grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground" data-testid="apps-back" onClick={popView} type="button">
                <ChevronLeftIcon className="size-4" />
              </button>
              <DialogTitle className="min-w-0 flex-1 truncate text-base font-medium text-muted-foreground">{crumb(view)}</DialogTitle>
            </>
          )}
          {view.kind === "grid" ? <ConnectedSummary /> : null}
        </DialogHeader>
        <DialogDescription className="sr-only">Connect your apps; then give each Bot only the ones it needs.</DialogDescription>
        {/* T3's scrolling dialog body (DialogPanel: ScrollArea with its fade). */}
        <DialogPanel>
          <ConnectAppsBody />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

const crumb = (view: AppsView) => (view.kind === "yours" ? "Your apps" : view.kind === "url" ? "Connect apps" : view.kind === "sign-in-key" ? (view.family === "google" ? "Google sign-in key" : "Microsoft sign-in key") : "Connect apps");

/** "N connected" with up to 4 icons and a chevron (Grok's header): opens Your apps. Hidden at 0; on a phone only the icons. */
function ConnectedSummary() {
  const executor = useExecutor();
  const status = "value" in executor ? executor.value : null;
  const { cards } = useAppCards(status);
  // Signed in (or signed out: still yours), not apps added and never signed in to.
  const list = connectedCards(cards ?? []).filter((card) => card.state !== "not_signed_in");
  const count = connectedCount(cards ?? []);
  if (list.length === 0) return null;
  return (
    <button
      aria-label={`${count} connected${list.some((card) => card.state === "signed_out") ? `, ${list.filter((card) => card.state === "signed_out").map((card) => card.name).join(", ")} signed out` : ""}`}
      className="flex shrink-0 items-center gap-2 rounded-full px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground max-md:min-h-11"
      data-testid="apps-connected-summary"
      onClick={() => pushView({ kind: "yours" })}
      type="button"
    >
      <span aria-hidden="true" className="flex -space-x-1">
        {list.slice(0, 4).map((card) => (
          <AppMark className="rounded-[5px] ring-2 ring-popover" icons={card.icons} key={card.key} size={16} slug={card.tile} />
        ))}
      </span>
      <span className="max-sm:hidden">{count} connected</span>
      <ChevronRightIcon aria-hidden="true" className="size-3.5" />
    </button>
  );
}

/** Once a page load: apps set up here but not answering start again by themselves, quietly. */
let restartTried = false;

function ConnectAppsBody(props: { readonly page?: boolean }) {
  useAppsLive();
  const executor = useExecutor();
  const dialog = useAppsDialog();
  const view = currentView(dialog);
  return (
    <>
      {/* The page's back crumb (the dialog's is in its header). */}
      {props.page && view.kind !== "grid" ? (
        <button className="mb-4 inline-flex items-center gap-1 rounded-lg px-1 text-sm text-muted-foreground hover:text-foreground" data-testid="apps-back" onClick={popView} type="button">
          <ChevronLeftIcon className="size-4" /> {view.kind === "yours" ? "Connect apps" : crumb(view) === "Connect apps" ? "All apps" : crumb(view)}
        </button>
      ) : null}
      <ExecutorGate executor={executor} notConfigured={(off) => <AppsViews status={off} />}>
        {(ready) => <AppsViews status={ready} />}
      </ExecutorGate>
    </>
  );
}

function AppsViews(props: { readonly status: ExecutorStatus }) {
  const dialog = useAppsDialog();
  const view = currentView(dialog);
  const { cards, error, apps } = useAppCards(props.status);
  switch (view.kind) {
    case "yours":
      return <YourApps cards={cards ?? []} status={props.status} />;
    case "detail": {
      const card = (cards ?? []).find((candidate) => candidate.key === view.key || (candidate.app !== null && `app:${candidate.app.id}` === view.key));
      return card ? <AppDetailView card={card} status={props.status} /> : <Loading />;
    }
    case "url":
      return <AddFromUrlView url={view.url} />;
    case "key":
      return <KeyFormView appId={view.appId} />;
    case "sign-in-key":
      return <SignInKeyView appId={view.appId} family={view.family} {...(view.step ? { step: view.step } : {})} />;
    default:
      return <Grid apps={apps} cards={cards} error={error} focus={dialog.focus} notice={dialog.notice} status={props.status} />;
  }
}

function Loading() {
  return (
    <p className="inline-flex items-center gap-2 px-1 text-sm text-muted-foreground">
      <Spinner className="size-4" /> Loading apps
    </p>
  );
}

const PAGE = 40;

function Grid(props: { readonly status: ExecutorStatus; readonly cards: ReadonlyArray<AppCard> | null; readonly apps: ReadonlyArray<CatalogApp>; readonly error: string | null; readonly focus: string | null; readonly notice: string | null }) {
  const phone = useIsPhoneCredential();
  const overview = useConnectorsOverview();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<AppGroupId | "all">("all");
  const [shown, setShown] = useState(PAGE);
  const down = props.status.configured && props.status.mode === "managed" && !props.status.reachable && appsPower(props.status) === "down" && canTurnOn(props.status);
  useEffect(() => {
    if (!down || phone || restartTried) return;
    restartTried = true;
    void turnOnApps();
  }, [down, phone]);
  useEffect(() => {
    if (props.focus === null) return;
    const timer = setTimeout(clearFocus, 4_000);
    return () => clearTimeout(timer);
  }, [props.focus]);
  useEffect(() => setShown(PAGE), [query, group]);
  const url = pastedUrl(query);
  const filtering = query.trim().length > 0 || group !== "all";
  const list = useMemo(() => filterCards(props.cards ?? [], { query: url === null ? query : "", group }), [props.cards, query, group, url]);
  const recommended = useMemo(() => recommendedCards(props.cards ?? []), [props.cards]);
  const sentinel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = sentinel.current;
    if (node === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((seen) => {
      if (seen.some((entry) => entry.isIntersecting)) setShown((count) => count + PAGE);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [list.length, shown]);
  const policy = "value" in overview ? (overview.value?.policy ?? null) : null;
  const moreLabel = MORE_GROUPS.find((entry) => entry.id === group)?.label ?? "More";
  const focusOf = (card: AppCard) => props.focus !== null && (props.focus === card.key || (card.app !== null && props.focus === `app:${card.app.id}`));
  const cardsOf = (cards: ReadonlyArray<AppCard>) => cards.map((card) => <AppCardView card={card} focused={focusOf(card)} key={card.key} status={props.status} />);
  const stopped = props.status.configured && !props.status.reachable && !down && props.status.turnOn?.state !== "starting";
  return (
    <div className="grid gap-5" data-testid="connect-apps-page">
      <HeldApps status={props.status} />
      {/* One search for every app; a pasted address becomes Add from a URL (T3's InputGroup, a pill). */}
      <div className="grid gap-2">
        <InputGroup className="rounded-full">
          <InputGroupAddon>
            <SearchIcon aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput aria-label="Search apps, or paste a URL" data-testid="apps-search" onChange={(event) => setQuery(event.currentTarget.value)} placeholder="Search apps, or paste a URL" value={query} />
        </InputGroup>
        <AppsSetupLine status={props.status} />
        {/* No diagnostics here (the keys file, the launcher's findings): Settings › Advanced › Apps has them. */}
        {stopped ? <AppsStopped status={props.status} /> : null}
      </div>
      {/* The chips: one row (it scrolls sideways on a phone), More for the rest. */}
      <div className="topbar-scroll-fade -mx-1 flex items-center gap-1 overflow-x-auto px-1 [scrollbar-width:none]">
        <ToggleGroup aria-label="Categories" className="shrink-0" onValueChange={(value) => setGroup((value[0] as AppGroupId | "all" | undefined) ?? "all")} value={[MORE_GROUPS.some((entry) => entry.id === group) ? "" : group]} variant="pill">
          <Toggle data-group="all" data-testid="apps-chip" value="all">
            All
          </Toggle>
          {APP_GROUPS.map((entry) => (
            <Toggle data-group={entry.id} data-testid="apps-chip" key={entry.id} value={entry.id}>
              {entry.label}
            </Toggle>
          ))}
        </ToggleGroup>
        <Menu>
          <MenuTrigger
            render={
              <Button className={cn("shrink-0 rounded-full font-normal", MORE_GROUPS.some((entry) => entry.id === group) ? "text-foreground" : "text-muted-foreground")} data-testid="apps-chip-more" size="sm" variant="ghost">
                {moreLabel} <ChevronDownIcon className="size-3.5" />
              </Button>
            }
          />
          <MenuPopup align="start">
            {MORE_GROUPS.map((entry) => (
              <MenuItem data-group={entry.id} data-testid="apps-chip-more-item" key={entry.id} onClick={() => setGroup(entry.id)}>
                {entry.label}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      </div>
      {props.notice ? (
        <p className="enter-fade px-1 text-xs text-success-foreground" data-testid="app-added" role="status">
          {props.notice}
        </p>
      ) : null}
      {url !== null ? (
        <button className="flex items-center gap-3 rounded-xl px-2 py-2.5 text-start hover:bg-row-hover" data-testid="apps-url-row" onClick={() => pushView({ kind: "url", url })} type="button">
          <span className="grid size-10 place-items-center rounded-xl bg-control text-muted-foreground">
            <LinkIcon className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-strong">Add from a URL</span>
            <span className="block truncate text-xs text-muted-foreground">{url}</span>
          </span>
        </button>
      ) : null}
      {props.cards === null ? (
        props.error ? (
          <p className="px-1 text-xs text-muted-foreground" role="status">
            Apps aren't answering right now.
          </p>
        ) : (
          <Loading />
        )
      ) : null}
      {!filtering && recommended.length > 0 ? (
        <section className="grid gap-1.5" data-testid="apps-recommended">
          <h3 className="px-1 text-sm text-foreground/70">Recommended</h3>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-x-6 sm:grid-cols-2">{cardsOf(recommended)}</div>
        </section>
      ) : null}
      {props.cards !== null && url === null ? (
        <section className="grid gap-1.5" data-testid="apps-all">
          <h3 className="px-1 text-sm text-foreground/70">{filtering ? `${list.length} ${list.length === 1 ? "app" : "apps"}` : "All apps"}</h3>
          {list.length === 0 ? (
            <p className="px-1 py-2 text-xs text-muted-foreground" data-testid="no-preset-line">
              {query.trim().length > 0 ? noAppLine(query) : "No apps here yet."}
            </p>
          ) : (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-x-6 sm:grid-cols-2">{cardsOf(list.slice(0, shown))}</div>
          )}
          {list.length > shown ? <div aria-hidden="true" className="h-8" ref={sentinel} /> : null}
        </section>
      ) : null}
      {/* The quiet row, last (Grok's ghost row). */}
      {phone ? null : (
        <button className="flex items-center gap-3 rounded-xl px-2 py-2 text-start text-muted-foreground hover:bg-row-hover hover:text-foreground max-md:min-h-11" data-testid="add-from-url" onClick={() => pushView({ kind: "url", url: url ?? "" })} type="button">
          <PlusIcon className="size-4" />
          <span className="min-w-0 flex-1 text-sm">Add from a URL</span>
          <span className="text-xs text-faint">MCP, OpenAPI or GraphQL</span>
        </button>
      )}
      <p className="px-1 text-xs text-muted-foreground" data-testid="apps-trust-line" title={SIGN_INS_LINE}>
        A Bot gets an app only when you give it one, and asks before it sends or changes anything
        {policy?.sandboxed === false ? " (without the sandbox, an approved shell command is not held to that)" : ""}. {CODEX_NO_APPS}
      </p>
    </div>
  );
}

/** Apps set up but not answering after the one quiet restart (§4): one line and Start apps. */
function AppsStopped(props: { readonly status: ExecutorStatus }) {
  const [busy, setBusy] = useState(false);
  const managed = props.status.mode === "managed";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1" data-testid="apps-stopped">
      <p className="min-w-0 flex-1 text-xs text-muted-foreground">Apps aren't running.</p>
      {managed ? (
        <Button
          className="rounded-full"
          data-testid="apps-start"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void turnOnApps().finally(() => setBusy(false));
          }}
          size="xs"
          variant="secondary"
        >
          {busy ? <Spinner className="size-3.5" /> : null} Start apps
        </Button>
      ) : null}
    </div>
  );
}

/** Your apps (Grok's installed view): signed-out apps first. */
function YourApps(props: { readonly cards: ReadonlyArray<AppCard>; readonly status: ExecutorStatus }) {
  const list = connectedCards(props.cards);
  return (
    <div className="grid gap-1.5" data-testid="your-apps">
      {list.length === 0 ? <p className="px-1 text-sm text-muted-foreground">No apps connected yet.</p> : <div className="grid grid-cols-[minmax(0,1fr)] gap-x-6 sm:grid-cols-2">{list.map((card) => <AppCardView card={card} key={card.key} status={props.status} />)}</div>}
    </div>
  );
}

/** "Chief of Staff and Scout" (Bot names for ids). */
const botList = (ids: ReadonlyArray<string>, names: ReadonlyMap<string, string>) => {
  const list = ids.map((id) => names.get(id) ?? id);
  return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
};

export function RemoveAppDialog(props: { readonly app: CatalogApp; readonly bots: ReadonlyArray<string>; readonly botNames: ReadonlyMap<string, string>; readonly twins: ReadonlyArray<string>; readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    const result = await removeApp(props.app);
    setBusy(false);
    if (!result.ok) {
      // The runtime's delete failed after the Bots lost it (the launcher fails closed): say who.
      const lost = "lost" in result ? result.lost : undefined;
      const took = lost && lost.bots.length > 0 ? ` ${botList(lost.bots, props.botNames)} lost it already.` : "";
      const none = lost && lost.failed.length > 0 ? ` ${botList(lost.failed, props.botNames)} ${lost.failed.length === 1 ? "has" : "have"} no apps until you give them again.` : "";
      return setError(`${result.code === "delete_failed" ? `${props.app.name} wasn't removed. Try again.` : "Something went wrong."}${took}${none}`);
    }
    resetConnectFlow(props.app);
    props.onOpenChange(false);
    popView();
    // A Bot whose grant couldn't be applied without the app keeps no apps at all until it is (the launcher's fail-closed).
    if (result.value.failed.length > 0) {
      const ids = result.value.failed.map((entry) => entry.botId);
      toast({ type: "error", title: `${props.app.name} is removed. ${botList(ids, props.botNames)} ${ids.length === 1 ? "has" : "have"} no apps until you give them again on ${ids.length === 1 ? "its" : "their"} Apps page.` });
    }
  };
  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup data-testid="remove-app-dialog">
        <DialogHeader>
          <DialogTitle className="text-lg">Remove {props.app.name}?</DialogTitle>
          <DialogDescription>
            {props.bots.length > 0
              ? `${props.bots.join(", ")} ${props.bots.length === 1 ? "loses" : "lose"} it now. Adding it back gives it to no Bot.`
              : "No Bot has it. Adding it back later is one tap."}
            {props.twins.length > 0 ? <span data-testid="remove-app-twins">{` ${props.twins.join(", ")} ${props.twins.length === 1 ? "has" : "have"} the same name (${props.app.slug}), so ${props.twins.length === 1 ? "its" : "their"} Bots lose it too.`}</span> : null}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="px-6 text-xs text-destructive-foreground" data-testid="remove-app-error" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button onClick={() => props.onOpenChange(false)} type="button" variant="ghost">
            Cancel
          </Button>
          <Button className={cn(busy && "opacity-80")} data-testid="confirm-remove-app" disabled={busy} onClick={() => void run()} variant="destructive">
            {busy ? <Spinner className="size-4" /> : null} Remove
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
