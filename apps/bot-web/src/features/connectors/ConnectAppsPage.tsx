/**
 * Connect apps as OpenBots' own (docs/design/apps-v2.md §1; Grok's Connect Apps in T3's Dialog). The
 * sidebar's pill opens it over the page you are on (`ConnectAppsDialog`, one for the whole app:
 * `openConnectApps(view)` from anywhere); `/apps` is the same body as a page. One search (apps by
 * name, line and category, and your skills; a pasted URL becomes Add your own API), the category
 * pills, then the catalog as sections (`catalog.ts`: Recommended, one per category with View all;
 * every app under one heading). "N connected" opens Manage (installed apps, your skills). Tapping
 * a card opens its detail; its end control does its own thing. Signing in happens here too (a
 * popup to the service and back to our own page, a key form, the one-time sign-in key): nothing of
 * the apps runtime shows; its address, version, log and diagnostics are in Settings › Advanced.
 * Adding or connecting an app gives no Bot anything: that's the Bot's Apps page or a chat's card.
 *
 * Sizes are Grok's 0c4b at its real scale (a 1.5× shot, not 2×): a 900px modal, r14; 18px title;
 * 14px names and lines; 66px rows; 97 × 26 pills. Add your own API is the last row of a search
 * and of a short catalog (apps not set up: no chips, so no More), and an entry under More; never in
 * the full catalog's resting list.
 */
import {
  APP_GROUPS,
  appsPortProblem,
  appsPower,
  canTurnOn,
  CODEX_NO_APPS,
  connectedCards,
  connectedCount,
  MORE_GROUPS,
  pastedUrl,
  recommendedCards,
  searchEmptyLine,
  SIGN_INS_LINE,
  type AppCard,
  type AppGroupId,
} from "@open-bots/bot-kit/connectors";
import type { CatalogApp, ExecutorStatus } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { EmptyState } from "@open-bots/bot-ui/components/empty-state";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "@open-bots/bot-ui/components/popover";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Toggle, ToggleGroup } from "@open-bots/bot-ui/components/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@open-bots/bot-ui/components/tooltip";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { toast } from "~/lib/toast";
import { ArrowUpRightIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, CircleHelpIcon, LinkIcon, PlusIcon, SparklesIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { SearchField } from "../../app/shell/SearchField";
import { useIsPhoneCredential } from "../../connection/control";
import { useActiveEnvironment, useServerInfo } from "../../connection/hooks";
import { removeApp, turnOnApps, useAppsLive, useConnectorsOverview, useExecutor } from "../../lib/connectors";
import { AddFromUrlView } from "./AddFromUrl";
import { AppCardView } from "./AppCard";
import { AppDetailView } from "./AppDetail";
import { AppsSetupLine, HeldApps } from "./AppsSetup";
import { useAppCards } from "./appsModel";
import { catalogSections, groupsWithApps, INSTALLED_CAP, ONE_LIST_MAX, installedApps, installedLine, ownerSkills, searchSkills, type CatalogSection, type SkillView } from "./catalog";
import { clearFocus, closeConnectApps, currentView, mountAppsPage, openConnectApps, popView, pushView, setAppsDialogOpen, useAppsDialog, type AppsView } from "./dialogStore";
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
      <PageHeader
        actions={
          <>
            <AboutApps />
            <ConnectedSummary />
          </>
        }
        noDetailsToggle
        title="Connect apps"
      />
      <PageBody>
        <ConnectAppsBody page />
      </PageBody>
    </>
  );
}

/**
 * The one dialog over the current page (the sidebar footer's pill, first-run cards, chat cards).
 * It takes its content's height up to Grok's (about 100px inside the window) and never gets shorter
 * while it is open (`useHeldHeight`): three apps make a short dialog, not an empty one, and a search,
 * a pill or Back never resizes it under you.
 */
export function ConnectAppsDialog() {
  const dialog = useAppsDialog();
  const view = currentView(dialog);
  // Loaded the moment something opens it: open it a frame later, so the dialog sees closed → open and
  // runs its entrance (a pointer open; keyboard opens stay instant, theme.css data-modality).
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const popup = useRef<HTMLDivElement | null>(null);
  const hold = useHeldHeight(popup);
  // The search, so typing finds an app and nothing else lights up; on touch the dialog itself (no keyboard pops up).
  const initialFocus = useCallback(
    (type: string) => (type === "touch" || window.matchMedia("(pointer: coarse)").matches ? popup.current : (popup.current?.querySelector<HTMLElement>("[data-testid=apps-search]") ?? true)),
    [],
  );
  return (
    <Dialog onOpenChange={setAppsDialogOpen} open={dialog.open && ready}>
      <DialogPopup
        bottomStickOnMobile
        className="max-h-[min(800px,calc(100dvh-7rem))] min-h-[min(var(--held,0px),800px,calc(100dvh-7rem))] max-w-[900px] rounded-[14px] bg-surface dark:border-border max-sm:max-h-[calc(100dvh-3rem)] max-sm:min-h-[min(var(--held,0px),calc(100dvh-3rem))]"
        data-testid="connect-apps-dialog"
        data-view={view.kind}
        initialFocus={initialFocus}
        ref={hold}
      >
        <DialogHeader className="flex-row items-center gap-2 pe-14 sm:px-8 sm:pt-12 sm:pb-3 sm:pe-8">
          {view.kind === "grid" ? (
            <>
              <DialogTitle className="text-[18px] font-medium tracking-[-0.01em]">Connect apps</DialogTitle>
              <AboutApps />
              <span className="flex-1" />
            </>
          ) : (
            <>
              <button aria-label="Back" className="press -ms-1.5 inline-flex h-8 min-w-0 items-center gap-1 rounded-full pe-2 ps-1 text-[14px] text-muted-foreground hover:bg-row-hover hover:text-foreground max-md:min-h-11" data-testid="apps-back" onClick={popView} type="button">
                <ChevronLeftIcon className="size-4 shrink-0" />
                <DialogTitle className="min-w-0 truncate text-[14px] font-normal text-inherit">{crumb(view)}</DialogTitle>
              </button>
              <span className="flex-1" />
            </>
          )}
          {view.kind === "grid" ? <ConnectedSummary /> : null}
        </DialogHeader>
        <DialogDescription className="sr-only">Connect your apps; then give each Bot only the ones it needs.</DialogDescription>
        {/* T3's scrolling dialog body (DialogPanel: ScrollArea with its fade). */}
        <DialogPanel className="sm:px-8 sm:pb-8">
          <ConnectAppsBody />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

/**
 * The popup's tallest height so far as `--held` (its min-height reads it): it grows with its
 * content and never shrinks until it closes (the popup unmounts, and the next open starts over).
 */
function useHeldHeight(popup: React.RefObject<HTMLDivElement | null>) {
  return useCallback(
    (node: HTMLDivElement | null) => {
      popup.current = node;
      if (node === null) return;
      let held = 0;
      const observer = new ResizeObserver(() => {
        if (node.offsetHeight <= held) return;
        held = node.offsetHeight;
        node.style.setProperty("--held", `${held}px`);
      });
      observer.observe(node);
      return () => observer.disconnect();
    },
    [popup],
  );
}

/** Where Back goes, in words (Manage and an app's detail go back to the catalog). */
const crumb = (view: AppsView) => (view.kind === "sign-in-key" ? (view.family === "google" ? "Google sign-in key" : "Microsoft sign-in key") : "Connect apps");

/** The footnote, behind a "?" beside the title (Grok keeps the catalog itself quiet). */
function AboutApps() {
  const overview = useConnectorsOverview();
  const policy = "value" in overview ? (overview.value?.policy ?? null) : null;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button aria-label="About apps" className="press grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-row-hover hover:text-foreground max-md:size-11" data-testid="apps-about" type="button">
            <CircleHelpIcon className="size-4" />
          </button>
        }
      />
      <PopoverPopup align="start" className="max-w-80">
        <p className="text-[13.5px] leading-relaxed text-muted-foreground" data-testid="apps-trust-line" title={SIGN_INS_LINE}>
          A Bot gets an app only when you give it one
          {policy?.sandboxed === false ? ". Without the sandbox, a shell command you allow can reach every app" : ""}. {CODEX_NO_APPS}
        </p>
      </PopoverPopup>
    </Popover>
  );
}

/** "N connected ›" with the first logos stacked (Grok's header): opens Manage. Hidden at 0; on a phone only the logos. */
function ConnectedSummary() {
  const executor = useExecutor();
  const status = "value" in executor ? executor.value : null;
  const { cards } = useAppCards(status);
  // Signed in (or signed out: still yours), not apps added and never signed in to.
  const list = connectedCards(cards ?? []).filter((card) => card.state !== "not_signed_in");
  const count = connectedCount(cards ?? []);
  if (list.length === 0) return null;
  const signedOut = list.filter((card) => card.state === "signed_out");
  return (
    <button
      aria-label={`${count} connected${signedOut.length > 0 ? `, ${signedOut.map((card) => card.name).join(", ")} signed out` : ""}`}
      className="press enter-fade -me-2 flex h-8 shrink-0 items-center gap-2 rounded-full ps-1 pe-2 text-[13px] text-muted-foreground hover:bg-row-hover hover:text-foreground max-md:min-h-11"
      data-testid="apps-connected-summary"
      onClick={() => pushView({ kind: "yours" })}
      type="button"
    >
      <span aria-hidden="true" className="flex -space-x-1.5">
        {list.slice(0, 4).map((card) => (
          <AppMark className="rounded-[5px] ring-[1.5px] ring-surface" icons={card.icons} key={card.key} size={20} slug={card.tile} />
        ))}
      </span>
      <span className="max-sm:hidden">{count} connected</span>
      <ChevronRightIcon aria-hidden="true" className="size-4" />
    </button>
  );
}

/** Once a page load: apps set up here but not answering start again by themselves, quietly. */
let restartTried = false;
/** Once a page load: a search that finds nothing before apps are set up sets them up (what a first Connect does). */
let setupTried = false;

function ConnectAppsBody(props: { readonly page?: boolean }) {
  useAppsLive();
  const executor = useExecutor();
  const dialog = useAppsDialog();
  const view = currentView(dialog);
  return (
    <>
      {/* The page's back crumb (the dialog's is in its header). */}
      {props.page && view.kind !== "grid" ? (
        <button className="press mb-4 inline-flex items-center gap-1 rounded-full px-1 text-[14px] text-muted-foreground hover:text-foreground max-md:min-h-11" data-testid="apps-back" onClick={popView} type="button">
          <ChevronLeftIcon className="size-4" /> {crumb(view)}
        </button>
      ) : null}
      <ExecutorGate executor={executor} notConfigured={(off) => <AppsViews status={off} />}>
        {(ready) => <AppsViews status={ready} />}
      </ExecutorGate>
    </>
  );
}

/** Your skills, from every provider the server runs (T3's provider list), OpenBots' own left out. */
function useOwnerSkills(): ReadonlyArray<SkillView> {
  const environment = useActiveEnvironment();
  const info = useServerInfo(environment?.environmentId ?? null);
  return useMemo(() => ownerSkills((info?.providers ?? []).map((provider) => provider.skills)), [info]);
}

function AppsViews(props: { readonly status: ExecutorStatus }) {
  const dialog = useAppsDialog();
  const view = currentView(dialog);
  const { cards, error, apps } = useAppCards(props.status);
  const skills = useOwnerSkills();
  switch (view.kind) {
    case "yours":
      return <Manage cards={cards ?? []} skills={skills} status={props.status} />;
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
      return <Grid apps={apps} cards={cards} error={error} focus={dialog.focus} notice={dialog.notice} skills={skills} status={props.status} />;
  }
}

function Loading() {
  return (
    <p className="inline-flex items-center gap-2 text-[13.5px] text-muted-foreground">
      <Spinner className="size-4" /> Loading apps
    </p>
  );
}

/** What "Add your own API" takes, said in its tooltip (AddFromUrl). */
const ADD_OWN_FORMATS = "An OpenAPI spec or an MCP server, with its key if it needs one.";

/** A single list (a category, a search) shows this many, then more as you scroll. */
const PAGE = 40;

/** Grok's category chip (28px, 8 apart): grey, the chosen one white (light: the reverse). */
const PILL = "h-7 min-w-0 shrink-0 rounded-full border-transparent bg-control px-3 text-[14px] font-normal text-foreground before:rounded-full hover:bg-[color-mix(in_srgb,var(--control),var(--foreground)_7%)] data-pressed:bg-primary data-pressed:text-primary-foreground data-pressed:hover:bg-primary sm:h-7 sm:min-w-0 sm:text-[14px] max-md:h-9 max-md:px-3.5 max-md:text-[15px]";

/**
 * Grok's catalog search: a 32px pill with a hairline edge on the dialog's own colour, no inner glow,
 * and a brighter hairline (not a ring) while you type in it. The shell's SearchField is shared, so
 * its InputGroup is restyled from here.
 */
const SEARCH_PILL =
  "min-w-0 flex-1 [&_[data-slot=input-group]]:border-border-soft [&_[data-slot=input-group]]:bg-transparent [&_[data-slot=input-group]]:shadow-none [&_[data-slot=input-group]]:before:hidden dark:[&_[data-slot=input-group]]:bg-transparent [&_[data-slot=input-group]:has(input:focus-visible)]:border-border [&_[data-slot=input-group]:has(input:focus-visible)]:ring-0 [&_input]:text-[14px]";

function Grid(props: {
  readonly status: ExecutorStatus;
  readonly cards: ReadonlyArray<AppCard> | null;
  readonly apps: ReadonlyArray<CatalogApp>;
  readonly skills: ReadonlyArray<SkillView>;
  readonly error: string | null;
  readonly focus: string | null;
  readonly notice: string | null;
}) {
  const phone = useIsPhoneCredential();
  const overview = useConnectorsOverview();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<AppGroupId | "all">("all");
  const [shown, setShown] = useState(PAGE);
  const top = useRef<HTMLDivElement | null>(null);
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
  const searching = query.trim().length > 0;
  // Recommended as the grid opened: connecting one there keeps it in place (Connected) until the next open.
  const [pinned, setPinned] = useState<ReadonlyArray<string> | null>(null);
  if (pinned === null && props.cards !== null && props.cards.length > ONE_LIST_MAX) setPinned(recommendedCards(props.cards).map((card) => card.key));
  const sections = useMemo(() => (props.cards === null || url !== null ? [] : catalogSections(props.cards, { query, group, pinned })), [props.cards, query, group, url, pinned]);
  const skillsFound = useMemo(() => (url === null ? searchSkills(props.skills, query) : []), [props.skills, query, url]);
  // Pills only for categories that have apps (none of them leads to an empty list).
  const present = useMemo(() => (props.cards === null ? null : groupsWithApps(props.cards)), [props.cards]);
  const pills = APP_GROUPS.filter((entry) => present === null || present.has(entry.id));
  const more = MORE_GROUPS.filter((entry) => present === null || present.has(entry.id));
  const short = props.cards !== null && props.cards.length <= ONE_LIST_MAX;
  const only = sections.length === 1 ? sections[0] : undefined;
  const single = only !== undefined && only.id !== "recommended" ? only : null;
  // A search that finds nothing before apps are set up (QA Q-12): only the one-tap apps are listed,
  // so "Apps are getting ready" must be true. Set them up now, as the launcher does as it starts and
  // a first Connect does; "Getting apps ready… N%" shows above, then the whole catalog.
  const nothingFound = searching && url === null && single !== null && single.cards.length === 0;
  // Not set up and not setting up; never apps the owner turned off, or a computer that can't run them.
  const idle = appsPower(props.status) === "off" && props.status.off !== true && canTurnOn(props.status);
  useEffect(() => {
    if (!nothingFound || !idle || phone || setupTried) return;
    setupTried = true;
    void turnOnApps();
  }, [nothingFound, idle, phone]);
  const sentinel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = sentinel.current;
    if (node === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((seen) => {
      if (seen.some((entry) => entry.isIntersecting)) setShown((count) => count + PAGE);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [single?.cards.length, shown]);
  const policy = "value" in overview ? (overview.value?.policy ?? null) : null;
  const moreLabel = MORE_GROUPS.find((entry) => entry.id === group)?.label ?? "More";
  const pick = (next: AppGroupId | "all") => {
    setGroup(next);
    // A new list starts at its top (instantly: pills are pressed often).
    top.current?.scrollIntoView({ block: "start" });
  };
  const focusOf = (card: AppCard) => props.focus !== null && (props.focus === card.key || (card.app !== null && props.focus === `app:${card.app.id}`));
  const cardsOf = (cards: ReadonlyArray<AppCard>) => cards.map((card) => <AppCardView card={card} focused={focusOf(card)} key={card.key} status={props.status} />);
  // Another program on the apps' port: AppsSetupLine says so with Try again, so not "Apps aren't running" as well.
  const stopped = props.status.configured && !props.status.reachable && !down && props.status.turnOn?.state !== "starting" && appsPortProblem(props.status) === null;
  const addOwn = (
    <Tooltip>
      <TooltipTrigger
        render={
          <button aria-description={ADD_OWN_FORMATS} className="press grid grid-cols-[40px_minmax(0,1fr)] items-center gap-x-2.5 rounded-[12px] px-2.5 py-[13px] text-start hover:bg-foreground/[0.035] max-md:min-h-11" data-testid="add-from-url" onClick={() => pushView({ kind: "url", url: "" })} type="button">
            <span aria-hidden="true" className="grid size-10 place-items-center rounded-[10px] bg-control text-muted-foreground">
              <PlusIcon className="size-4" />
            </span>
            <span className="min-w-0 truncate text-[14px] leading-5 text-strong">Add your own API</span>
          </button>
        }
      />
      <TooltipPopup align="start" data-testid="add-from-url-tip">
        {ADD_OWN_FORMATS}
      </TooltipPopup>
    </Tooltip>
  );
  return (
    // Two columns only where the page itself has room for two cards (40rem), not the window: beside the
    // tablet's sidebar (a phone on its side, a small iPad) two columns cut every name to its first letter.
    <div className="@container grid scroll-mt-6" data-testid="connect-apps-page" ref={top}>
      <HeldApps status={props.status} />
      {/* One search for apps and skills; a pasted address becomes Add your own API (T3's InputGroup, a pill). */}
      <div className="grid gap-3">
        <div className="flex items-center gap-2">
          <div className={SEARCH_PILL}>
            <SearchField clearOnEscape={false} label="Search apps and skills, or paste a URL" onValueChange={setQuery} testId="apps-search" value={query} />
          </div>
          {phone ? null : (
            <Link className="press inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border-soft px-3.5 text-[14px] text-foreground hover:bg-row-hover max-sm:hidden" data-testid="apps-templates" onClick={() => closeConnectApps()} to="/bots/new">
              Bot templates <ArrowUpRightIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
            </Link>
          )}
        </div>
        <AppsSetupLine status={props.status} />
        {/* No diagnostics here (the keys file, the launcher's findings): Settings › Advanced › Apps has them. */}
        {stopped ? <AppsStopped status={props.status} /> : null}
        {/* The chips: one row that never wraps (it scrolls sideways on a phone), More for the rest and Add your own API. A short catalog is one list: nothing to filter. */}
        {!short && pills.length + more.length > 1 ? (
          <div className="-mx-1 -my-1 flex items-center gap-2 overflow-x-auto px-1 py-1 [scrollbar-width:none] max-sm:-mx-6 max-sm:px-6">
            <ToggleGroup aria-label="Categories" className="shrink-0 gap-2" onValueChange={(value) => pick((value[0] as AppGroupId | "all" | undefined) ?? "all")} value={[MORE_GROUPS.some((entry) => entry.id === group) ? "" : group]} variant="default">
              <Toggle className={PILL} data-group="all" data-testid="apps-chip" value="all" variant="pill">
                All
              </Toggle>
              {pills.map((entry) => (
                <Toggle className={PILL} data-group={entry.id} data-testid="apps-chip" key={entry.id} value={entry.id} variant="pill">
                  {entry.label}
                </Toggle>
              ))}
            </ToggleGroup>
            {more.length > 0 || !phone ? (
            <Menu>
              <MenuTrigger
                render={
                  <button className={cn("press inline-flex items-center gap-1", PILL, MORE_GROUPS.some((entry) => entry.id === group) && "bg-primary text-primary-foreground hover:bg-primary/90")} data-testid="apps-chip-more" type="button">
                    {moreLabel} <ChevronDownIcon className="size-3.5" />
                  </button>
                }
              />
              <MenuPopup align="start">
                {more.map((entry) => (
                  <MenuItem data-group={entry.id} data-testid="apps-chip-more-item" key={entry.id} onClick={() => pick(entry.id)}>
                    {entry.label}
                  </MenuItem>
                ))}
                {phone ? null : (
                  <>
                    {more.length > 0 ? <MenuSeparator /> : null}
                    <MenuItem data-testid="apps-more-add-url" onClick={() => pushView({ kind: "url", url: "" })}>
                      <PlusIcon /> Add your own API
                    </MenuItem>
                  </>
                )}
              </MenuPopup>
            </Menu>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="mt-7 grid gap-8">
        {props.notice ? (
          <p className="enter-fade text-[13px] text-success-foreground" data-testid="app-added" role="status">
            {props.notice}
          </p>
        ) : null}
        {url !== null ? (
          <button className="press -mx-2.5 grid grid-cols-[40px_minmax(0,1fr)] items-center gap-x-2.5 rounded-[12px] px-2.5 py-[13px] text-start hover:bg-foreground/[0.035]" data-testid="apps-url-row" onClick={() => pushView({ kind: "url", url })} type="button">
            <span className="grid size-10 place-items-center rounded-[10px] bg-control text-muted-foreground">
              <LinkIcon className="size-4" />
            </span>
            <span className="min-w-0 text-[14px] leading-5">
              <span className="block truncate text-strong">Add your own API</span>
              <span className="block truncate text-muted-foreground">{url}</span>
            </span>
          </button>
        ) : null}
        {props.cards === null ? (
          props.error ? (
            <EmptyState line="Apps aren't answering right now." role="status" variant="inline" />
          ) : (
            <Loading />
          )
        ) : null}
        {single !== null && !(single.cards.length === 0 && skillsFound.length > 0) ? (
          <CatalogList onViewAll={pick} section={{ ...single, cards: single.cards.slice(0, shown) }} testId="apps-all">
            {single.cards.length === 0 && skillsFound.length === 0 ? <EmptyState className="col-span-full px-2.5 text-[13.5px]" data-testid="no-preset-line" line={searching ? searchEmptyLine(query, props.status) : "No apps here yet."} variant="inline" /> : cardsOf(single.cards.slice(0, shown))}
            {/* A short catalog (no chips, so no More) ends with it too: it fills the grid instead of a hole. */}
            {(searching || single.id === "all") && url === null && !phone && single.cards.length <= shown ? addOwn : null}
          </CatalogList>
        ) : single !== null ? null : (
          sections.map((section) => (
            <CatalogList key={section.id} onViewAll={pick} section={section} testId={section.id === "recommended" ? "apps-recommended" : "apps-section"}>
              {cardsOf(section.cards)}
            </CatalogList>
          ))
        )}
        {single !== null && single.cards.length > shown ? <div aria-hidden="true" className="h-8" ref={sentinel} /> : null}
        {skillsFound.length > 0 ? <SkillsList skills={skillsFound} testId="apps-skills" title="Your skills" /> : null}
        {/* Only skills matched: the search still ends with Add your own API. */}
        {searching && url === null && !phone && single !== null && single.cards.length === 0 && skillsFound.length > 0 ? <div className="-mx-2.5 grid @[40rem]:grid-cols-2">{addOwn}</div> : null}
        {/* Without the sandbox the footnote's caveat stays in sight. */}
        {policy?.sandboxed === false ? (
          <p className="text-[13px] text-muted-foreground" data-testid="apps-sandbox-line">
            Without the sandbox, an approved shell command is not held to a Bot's apps.
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** A catalog section: its heading (14.5px), View all at the right, two columns of apps. */
function CatalogList(props: { readonly section: CatalogSection; readonly onViewAll: (group: AppGroupId) => void; readonly testId: string; readonly children: React.ReactNode }) {
  const { section } = props;
  return (
    <section className="grid" data-section={section.id} data-testid={props.testId}>
      {section.title === "" ? null : (
        <div className="mb-3 flex min-h-5 items-center gap-3">
          <h3 className="min-w-0 flex-1 text-[14.5px] font-medium leading-5 text-strong">{section.title}</h3>
          {section.viewAll !== null ? (
            <button className="press -my-1 -me-2 rounded-full px-2 py-1 text-[13px] text-muted-foreground hover:text-foreground max-md:min-h-11" data-testid="apps-view-all" onClick={() => props.onViewAll(section.viewAll!)} type="button">
              View all
            </button>
          ) : null}
        </div>
      )}
      <div className="-mx-2.5 grid grid-cols-[minmax(0,1fr)] gap-x-3 @[40rem]:grid-cols-2">{props.children}</div>
    </section>
  );
}

function SkillsList(props: { readonly skills: ReadonlyArray<SkillView>; readonly title: string; readonly testId: string; readonly label?: boolean }) {
  return (
    <section className="grid" data-testid={props.testId}>
      <h3 className={props.label ? "text-[13px] font-normal leading-5 text-muted-foreground" : "text-[14.5px] font-medium leading-5 text-strong"}>{props.title}</h3>
      <div className="-mx-2.5 mt-3 grid grid-cols-[minmax(0,1fr)] gap-x-3 @[40rem]:grid-cols-2">
        {props.skills.map((skill) => (
          <div className="grid grid-cols-[40px_minmax(0,1fr)] items-center gap-x-2.5 px-2.5 py-[13px]" data-skill={skill.name} data-testid="skill-row" key={skill.name}>
            <span aria-hidden="true" className="grid size-10 place-items-center rounded-[10px] bg-control text-muted-foreground">
              <SparklesIcon className="size-4" />
            </span>
            <span className="min-w-0 text-[14px] leading-5">
              <span className="block truncate text-strong">/{skill.name}</span>
              <span className="block truncate text-muted-foreground" title={skill.description ?? undefined}>
                {skill.description ?? "Skill"}
              </span>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Apps set up but not answering after the one quiet restart (§4): one line and Start apps. */
function AppsStopped(props: { readonly status: ExecutorStatus }) {
  const [busy, setBusy] = useState(false);
  const managed = props.status.mode === "managed";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="apps-stopped">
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

/** Manage (Grok's "Manage plugins and skills"): installed apps, signed-out first, then your skills. */
function Manage(props: { readonly cards: ReadonlyArray<AppCard>; readonly skills: ReadonlyArray<SkillView>; readonly status: ExecutorStatus }) {
  const installed = installedApps(props.cards);
  const [all, setAll] = useState(false);
  const list = all ? installed : installed.slice(0, INSTALLED_CAP);
  return (
    <div className="@container grid gap-8" data-testid="your-apps">
      <h2 className="text-[17px] font-medium tracking-[-0.01em] text-strong">Manage apps and skills</h2>
      <section className="grid">
        <h3 className="text-[13px] font-normal leading-5 text-muted-foreground">Installed</h3>
        {installed.length === 0 ? (
          <EmptyState className="px-0 text-[13px]" line="No apps connected yet." variant="inline" />
        ) : (
          <div className="-mx-2.5 mt-2 grid grid-cols-[minmax(0,1fr)] gap-x-3 @[40rem]:grid-cols-2">
            {list.map((card) => (
              <AppCardView card={card} key={card.key} line={installedLine(card)} status={props.status} />
            ))}
          </div>
        )}
        {installed.length > list.length ? (
          <button className="press -ms-1 mt-1 justify-self-start rounded-full px-1 py-1 text-[13px] text-muted-foreground hover:text-foreground max-md:min-h-11" data-testid="your-apps-show-all" onClick={() => setAll(true)} type="button">
            Show all {installed.length} apps
          </button>
        ) : null}
      </section>
      {props.skills.length > 0 ? (
        <SkillsList label skills={props.skills} testId="your-skills" title="Your skills" />
      ) : (
        <section className="grid" data-testid="your-skills">
          <h3 className="text-[13px] font-normal leading-5 text-muted-foreground">Your skills</h3>
          <EmptyState className="px-0 text-[13px]" line="No skills yet. Ask a Bot to make one for you." variant="inline" />
        </section>
      )}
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
      // `accounts_left`: the app is gone but its saved key isn't; the launcher's own plain line says so.
      return setError(`${result.code === "delete_failed" ? `${props.app.name} wasn't removed. Try again.` : result.code === "accounts_left" ? result.error : "Something went wrong."}${took}${none}`);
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
