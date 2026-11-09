/**
 * Connect apps as OpenBots' own (docs/design/apps-v2.md §1; Grok's Connect Apps in T3's Dialog). The
 * sidebar's pill opens it over the page you are on (`ConnectAppsDialog`, one for the whole app:
 * `openConnectApps(view)` from anywhere); `/apps` is the same body as a page. One search (apps by
 * name, line and category, and your skills; a pasted URL becomes Add from a URL), the category
 * pills, then the catalog as sections (`catalog.ts`: Recommended, one per category with View all;
 * every app under one heading). "N connected" opens Manage (installed apps, your skills). Tapping
 * a card opens its detail; its end control does its own thing. Signing in happens here too (a
 * popup to the service and back to our own page, a key form, the one-time sign-in key): nothing of
 * the apps runtime shows; its address, version, log and diagnostics are in Settings › Advanced.
 * Adding or connecting an app gives no Bot anything: that's the Bot's Apps page or a chat's card.
 */
import {
  APP_GROUPS,
  appsPower,
  canTurnOn,
  CODEX_NO_APPS,
  connectedCards,
  connectedCount,
  MORE_GROUPS,
  noAppLine,
  pastedUrl,
  SIGN_INS_LINE,
  type AppCard,
  type AppGroupId,
} from "@open-bots/bot-kit/connectors";
import type { CatalogApp, ExecutorStatus } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "@open-bots/bot-ui/components/popover";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Toggle, ToggleGroup } from "@open-bots/bot-ui/components/toggle-group";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { toast } from "~/lib/toast";
import { ArrowUpRightIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, CircleHelpIcon, LinkIcon, PlusIcon, SparklesIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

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
import { catalogSections, groupsWithApps, INSTALLED_CAP, installedApps, installedLine, ownerSkills, searchSkills, type CatalogSection, type SkillView } from "./catalog";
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
 * Its height is fixed, so a category pill, a search or Manage never resizes it.
 */
export function ConnectAppsDialog() {
  const dialog = useAppsDialog();
  const view = currentView(dialog);
  return (
    <Dialog onOpenChange={setAppsDialogOpen} open={dialog.open}>
      <DialogPopup bottomStickOnMobile className="h-[min(760px,calc(100dvh-5rem))] max-w-[760px] rounded-[22px] bg-surface dark:border-transparent max-sm:h-[calc(100dvh-3rem)]" data-testid="connect-apps-dialog" data-view={view.kind}>
        <DialogHeader className="flex-row items-center gap-2 pe-14 sm:px-8 sm:pt-7">
          {view.kind === "grid" ? (
            <>
              <DialogTitle className="text-[20px] font-medium tracking-[-0.01em]">Connect apps</DialogTitle>
              <AboutApps />
              <span className="flex-1" />
            </>
          ) : (
            <>
              <button aria-label="Back" className="press -ms-1.5 inline-flex h-8 min-w-0 items-center gap-1 rounded-full pe-2 ps-1 text-[15px] text-muted-foreground hover:bg-row-hover hover:text-foreground max-md:min-h-11" data-testid="apps-back" onClick={popView} type="button">
                <ChevronLeftIcon className="size-4 shrink-0" />
                <DialogTitle className="min-w-0 truncate text-[15px] font-normal text-inherit">{crumb(view)}</DialogTitle>
              </button>
              <span className="flex-1" />
            </>
          )}
          {view.kind === "grid" ? <ConnectedSummary /> : null}
        </DialogHeader>
        <DialogDescription className="sr-only">Connect your apps; then give each Bot only the ones it needs.</DialogDescription>
        {/* T3's scrolling dialog body (DialogPanel: ScrollArea with its fade). */}
        <DialogPanel className="sm:px-8">
          <ConnectAppsBody />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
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
          A Bot gets an app only when you give it one, and asks before it sends or changes anything
          {policy?.sandboxed === false ? " (without the sandbox, an approved shell command is not held to that)" : ""}. {CODEX_NO_APPS}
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
      className="press enter-fade flex h-8 shrink-0 items-center gap-2 rounded-full ps-1 pe-2 text-[14px] text-muted-foreground hover:bg-row-hover hover:text-foreground max-md:min-h-11"
      data-testid="apps-connected-summary"
      onClick={() => pushView({ kind: "yours" })}
      type="button"
    >
      <span aria-hidden="true" className="flex -space-x-1.5">
        {list.slice(0, 4).map((card) => (
          <AppMark className="rounded-[6px] ring-2 ring-surface" icons={card.icons} key={card.key} size={20} slug={card.tile} />
        ))}
      </span>
      <span className="max-sm:hidden">{count} connected</span>
      <ChevronRightIcon aria-hidden="true" className="size-4" />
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
        <button className="press mb-4 inline-flex items-center gap-1 rounded-full px-1 text-[15px] text-muted-foreground hover:text-foreground max-md:min-h-11" data-testid="apps-back" onClick={popView} type="button">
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
    <p className="inline-flex items-center gap-2 px-1 text-sm text-muted-foreground">
      <Spinner className="size-4" /> Loading apps
    </p>
  );
}

/** A single list (a category, a search) shows this many, then more as you scroll. */
const PAGE = 40;

/** Grok's category pill: grey, the chosen one white (light: the reverse). */
const PILL = "h-8 shrink-0 rounded-full border-transparent bg-control px-3.5 text-[14px] font-normal text-foreground hover:bg-control/80 data-pressed:bg-primary data-pressed:text-primary-foreground max-md:h-10 max-md:px-4 max-md:text-[15px]";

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
  const sections = useMemo(() => (props.cards === null || url !== null ? [] : catalogSections(props.cards, { query, group })), [props.cards, query, group, url]);
  const skillsFound = useMemo(() => (url === null ? searchSkills(props.skills, query) : []), [props.skills, query, url]);
  // Pills only for categories that have apps (none of them leads to an empty list).
  const present = useMemo(() => (props.cards === null ? null : groupsWithApps(props.cards)), [props.cards]);
  const pills = APP_GROUPS.filter((entry) => present === null || present.has(entry.id));
  const more = MORE_GROUPS.filter((entry) => present === null || present.has(entry.id));
  const only = sections.length === 1 ? sections[0] : undefined;
  const single = only !== undefined && only.id !== "recommended" ? only : null;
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
  const stopped = props.status.configured && !props.status.reachable && !down && props.status.turnOn?.state !== "starting";
  const searching = query.trim().length > 0;
  return (
    <div className="grid scroll-mt-6 gap-5" data-testid="connect-apps-page" ref={top}>
      <HeldApps status={props.status} />
      {/* One search for apps and skills; a pasted address becomes Add from a URL (T3's InputGroup, a pill). */}
      <div className="grid gap-2">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <SearchField clearOnEscape={false} label="Search apps and skills, or paste a URL" onValueChange={setQuery} testId="apps-search" value={query} />
          </div>
          {phone ? null : (
            <Link className="press inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border px-3.5 text-[14px] text-foreground hover:bg-row-hover max-sm:hidden" data-testid="apps-templates" onClick={() => closeConnectApps()} to="/bots/new">
              Bot templates <ArrowUpRightIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
            </Link>
          )}
        </div>
        <AppsSetupLine status={props.status} />
        {/* No diagnostics here (the keys file, the launcher's findings): Settings › Advanced › Apps has them. */}
        {stopped ? <AppsStopped status={props.status} /> : null}
      </div>
      {/* The pills: one row (it scrolls sideways on a phone), More for the rest. */}
      {pills.length + more.length > 1 ? (
        <div className="-mx-1 -my-1 flex items-center gap-2 overflow-x-auto px-1 py-1 [scrollbar-width:none]">
          <ToggleGroup aria-label="Categories" className="shrink-0 gap-2" onValueChange={(value) => pick((value[0] as AppGroupId | "all" | undefined) ?? "all")} value={[MORE_GROUPS.some((entry) => entry.id === group) ? "" : group]} variant="pill">
            <Toggle className={PILL} data-group="all" data-testid="apps-chip" value="all">
              All
            </Toggle>
            {pills.map((entry) => (
              <Toggle className={PILL} data-group={entry.id} data-testid="apps-chip" key={entry.id} value={entry.id}>
                {entry.label}
              </Toggle>
            ))}
          </ToggleGroup>
          {more.length > 0 ? (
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
              </MenuPopup>
            </Menu>
          ) : null}
        </div>
      ) : null}
      {props.notice ? (
        <p className="enter-fade px-1 text-[13px] text-success-foreground" data-testid="app-added" role="status">
          {props.notice}
        </p>
      ) : null}
      {url !== null ? (
        <button className="press flex items-center gap-3 rounded-[14px] px-2 py-2 text-start hover:bg-row-hover" data-testid="apps-url-row" onClick={() => pushView({ kind: "url", url })} type="button">
          <span className="grid size-10 place-items-center rounded-[10px] bg-control text-muted-foreground">
            <LinkIcon className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] text-strong">Add from a URL</span>
            <span className="block truncate text-[13.5px] text-muted-foreground">{url}</span>
          </span>
        </button>
      ) : null}
      {props.cards === null ? (
        props.error ? (
          <p className="px-1 text-[13px] text-muted-foreground" role="status">
            Apps aren't answering right now.
          </p>
        ) : (
          <Loading />
        )
      ) : null}
      {single !== null && !(single.cards.length === 0 && skillsFound.length > 0) ? (
        <CatalogList onViewAll={pick} section={{ ...single, cards: single.cards.slice(0, shown) }} testId="apps-all">
          {single.cards.length === 0 && skillsFound.length === 0 ? (
            <p className="px-1 py-2 text-[13.5px] text-muted-foreground" data-testid="no-preset-line">
              {searching ? noAppLine(query) : "No apps here yet."}
            </p>
          ) : (
            cardsOf(single.cards.slice(0, shown))
          )}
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
      {/* The quiet row, last (Grok's ghost row). */}
      {phone ? null : (
        <button className="press flex items-center gap-3 rounded-[14px] px-2 py-2 text-start text-muted-foreground hover:bg-row-hover hover:text-foreground max-md:min-h-11" data-testid="add-from-url" onClick={() => pushView({ kind: "url", url: url ?? "" })} type="button">
          <PlusIcon className="size-4" />
          <span className="min-w-0 flex-1 text-[14px]">Add from a URL</span>
          <span className="text-[13px] text-faint">MCP, OpenAPI or GraphQL</span>
        </button>
      )}
      {/* Without the sandbox the footnote's caveat stays in sight. */}
      {policy?.sandboxed === false ? (
        <p className="px-1 text-[13px] text-muted-foreground" data-testid="apps-sandbox-line">
          Without the sandbox, an approved shell command is not held to a Bot's apps.
        </p>
      ) : null}
    </div>
  );
}

/** A catalog section: its heading, View all at the right, two columns of apps. */
function CatalogList(props: { readonly section: CatalogSection; readonly onViewAll: (group: AppGroupId) => void; readonly testId: string; readonly children: React.ReactNode }) {
  const { section } = props;
  return (
    <section className="grid gap-1" data-section={section.id} data-testid={props.testId}>
      <div className="flex items-center gap-3 px-1">
        <h3 className="min-w-0 flex-1 text-[15px] font-normal text-strong">{section.title}</h3>
        {section.viewAll !== null ? (
          <button className="press -me-2 rounded-full px-2 py-1 text-[14px] text-muted-foreground hover:text-foreground max-md:min-h-11" data-testid="apps-view-all" onClick={() => props.onViewAll(section.viewAll!)} type="button">
            View all
          </button>
        ) : null}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 sm:grid-cols-2">{props.children}</div>
    </section>
  );
}

function SkillsList(props: { readonly skills: ReadonlyArray<SkillView>; readonly title: string; readonly testId: string }) {
  return (
    <section className="grid gap-1" data-testid={props.testId}>
      <h3 className="px-1 text-[15px] font-normal text-strong">{props.title}</h3>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 sm:grid-cols-2">
        {props.skills.map((skill) => (
          <div className="grid grid-cols-[40px_minmax(0,1fr)] items-center gap-x-3 px-2 py-2" data-skill={skill.name} data-testid="skill-row" key={skill.name}>
            <span aria-hidden="true" className="grid size-10 place-items-center rounded-[10px] bg-control text-muted-foreground">
              <SparklesIcon className="size-4" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[15px] text-strong">/{skill.name}</span>
              <span className="block truncate text-[13.5px] text-muted-foreground" title={skill.description ?? undefined}>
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

/** Manage (Grok's "Manage plugins and skills"): installed apps, signed-out first, then your skills. */
function Manage(props: { readonly cards: ReadonlyArray<AppCard>; readonly skills: ReadonlyArray<SkillView>; readonly status: ExecutorStatus }) {
  const installed = installedApps(props.cards);
  const [all, setAll] = useState(false);
  const list = all ? installed : installed.slice(0, INSTALLED_CAP);
  return (
    <div className="grid gap-7" data-testid="your-apps">
      <h2 className="px-1 text-[19px] font-medium tracking-[-0.01em] text-strong">Manage apps and skills</h2>
      <section className="grid gap-1">
        <h3 className="px-1 text-[14px] font-normal text-muted-foreground">Installed</h3>
        {installed.length === 0 ? (
          <p className="px-1 text-[14px] text-muted-foreground">No apps connected yet.</p>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 sm:grid-cols-2">
            {list.map((card) => (
              <AppCardView card={card} key={card.key} line={installedLine(card)} status={props.status} />
            ))}
          </div>
        )}
        {installed.length > list.length ? (
          <button className="press justify-self-start rounded-full px-1 py-1 text-[14px] text-muted-foreground hover:text-foreground max-md:min-h-11" data-testid="your-apps-show-all" onClick={() => setAll(true)} type="button">
            Show all {installed.length} apps
          </button>
        ) : null}
      </section>
      {props.skills.length > 0 ? (
        <SkillsList skills={props.skills} testId="your-skills" title="Your skills" />
      ) : (
        <section className="grid gap-1" data-testid="your-skills">
          <h3 className="px-1 text-[14px] font-normal text-muted-foreground">Your skills</h3>
          <p className="px-1 text-[14px] text-muted-foreground">No skills yet. Ask a Bot to make one for you.</p>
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
