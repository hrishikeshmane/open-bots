import { useAtomValue } from "@effect/atom-react";
import { modelLabel, pickNewBotModel, recommendedMissingNote, resolveDefaultBotModel, restrictBotsModels } from "@open-bots/bot-kit/prefs";
import { safetyCheckNeedingLook } from "@open-bots/bot-kit/readiness";
import { ACCENTS, CHAT_WIDTHS, MOTIONS, type Accent, type ChatWidth, type Motion } from "@open-bots/bot-kit/prefs";
import { Button } from "@open-bots/bot-ui/components/button";
import { THEME_NAMES, ThemeTiles } from "@open-bots/bot-ui/components/ThemeTiles";
import { resolveTheme, useTheme } from "@open-bots/bot-ui/hooks/useTheme";
import { REDUCED_MOTION_QUERY } from "@open-bots/bot-ui/lib/reducedMotion";
import { SIDEBAR_ORDERS, type SidebarOrder } from "@open-bots/bot-kit/roster";
import { lastInputWasPointer } from "@open-bots/bot-ui/lib/inputModality";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { botProviderRefusal, BOTS_PROVIDER_INSTANCE_ID, type ModelRef, type ProviderView } from "@open-bots/t3-adapter";
import { Link } from "@tanstack/react-router";
import { ChevronDownIcon, ArrowDownUpIcon, FolderInputIcon, MessageSquareIcon, MoveHorizontalIcon, PaletteIcon, ShieldAlertIcon, SpellCheckIcon, ZapIcon } from "lucide-react";
import { memo, useDeferredValue, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";

import { formatChord, KEY_HINT_CLASS } from "../../app/shell/shortcuts";
import { APP_NAME, APP_VERSION, EXPECTED_T3_VERSION } from "../../app/version";
import { t3 } from "../../connection/client";
import { runtimeConfig } from "../../connection/runtimeConfig";
import { applyUpdate, readyRegistration, useUpdateReady } from "../../lib/pwa";
import { usePrefs, writePrefs, type Prefs } from "../../lib/prefs";
import { formatPercent } from "../account/format";
import { usePlan, useProvenModels } from "../account/usePlan";
import { BotModelPicker } from "../bots/BotModelPicker";
import { usePush } from "../../lib/push";
import { ConnectionNotice } from "../connection/ConnectionNotice";
import { useActiveServer } from "../connection/health";
import { launcherInfo, useLauncher } from "../connection/launcher";
import { ServerList } from "../connection/ServerList";
import { McpPanel, SandboxPanel } from "../onboarding/BotsRuntime";
import { appsProblems, ExecutorProblems } from "../connectors/parts";
import { useExecutor } from "../../lib/connectors";
import { readinessSummary } from "../onboarding/readinessText";
import { useReadiness } from "../onboarding/useReadiness";
import { useIsPhoneCredential } from "../../connection/control";
import { ChannelsSettings } from "../channels/ChannelsSettings";
import { AlwaysOnSection } from "./AlwaysOnRow";
import { DevicesSettings } from "./DevicesSettings";
import { ProvidersSettings } from "./ProvidersSettings";
import { PushSettings } from "./PushSettings";
import { RoutineZoneSection } from "./RoutineZone";
import { PermissionsSettings } from "./PermissionsSettings";
import { RulesSettings } from "./RulesSettings";
import { HandoffSettings } from "./HandoffSettings";
import { OwnerNameSection } from "./OwnerName";
import { Fold, Folds, NEEDS_CONTROLS, Row, SECONDARY, Section, Segmented, SwitchRow, useSettingsTarget } from "./rows";
import { SECTION_SUBTITLES, settingsLink, type SettingsSectionId } from "./sections";
import { PlanRings, UsageSummary } from "../account/PlanCard";
import { weeklyWindowOf } from "../account/usePlan";
import { DesktopSettings } from "./DesktopSettings";
import { PushBanner } from "./PushBanner";
import { AppsRuntimePanel, SignInKeysPanel } from "../connectors/AppsRuntime";
import { Diagnostics } from "../onboarding/ReadinessChecklist";
import { useRevealRow } from "./reveal";
import { useVoiceSubtitle, VoiceSettings } from "./VoiceSettings";
import { SettingsFrame } from "./SettingsNav";


/** Starting model's pill: the picker's value pill, sized to its row. */
const STARTING_PILL =
  "inline-flex h-8 min-w-0 max-w-72 items-center gap-1.5 rounded-full bg-pill px-3 text-[13px] text-foreground outline-none hover:bg-pill-hover focus-visible:ring-2 focus-visible:ring-ring max-md:h-11";

/** Default provider/model for new Bots (bot-kit prefs; F2's create flow reads it). */
function DefaultModelRow(props: { readonly providers: ReadonlyArray<ProviderView> | null; readonly prefs: Prefs; readonly botsVerified: boolean; readonly proven: ReadonlySet<string> | null }) {
  const anyProvider = import.meta.env.DEV || runtimeConfig().allowAnyBotProvider === true;
  // v1: Bots run only on the bots instance (and the fake agent in dev builds): nothing else is offered.
  const allowed = (props.providers ?? []).filter((provider) => botProviderRefusal(provider.instanceId, { dev: anyProvider }) === null);
  const resolved = resolveDefaultBotModel(props.prefs, allowed, { botsInstanceId: BOTS_PROVIDER_INSTANCE_ID, allowAnyProvider: anyProvider });
  // What the create form will really start with (the same pick): say so when it isn't this one.
  const offered = allowed.filter((provider) => provider.installed !== false);
  const missingRecommended = recommendedMissingNote(allowed, BOTS_PROVIDER_INSTANCE_ID);
  const pick = pickNewBotModel(props.prefs, offered, { botsInstanceId: BOTS_PROVIDER_INSTANCE_ID, allowAnyProvider: anyProvider, botsVerified: props.botsVerified, fallbackInstanceId: "fake" });
  const notYet = pick.passedOver
    ? `Not usable yet: ${offered.find((provider) => provider.instanceId === pick.passedOver?.model.instanceId)?.displayName ?? pick.passedOver.model.instanceId} ${pick.passedOver.why}, so ${pick.model ? `new Bots start on ${modelLabel(pick.model, offered)} until then.` : "no provider here can run a new Bot."}`
    : null;
  const label = (ref: ModelRef | null) => {
    if (ref === null) return "None available";
    const provider = props.providers?.find((candidate) => candidate.instanceId === ref.instanceId);
    const model = provider?.models.find((candidate) => candidate.slug === ref.model);
    return `${model?.name ?? ref.model} · ${provider?.displayName ?? ref.instanceId}`;
  };
  const environmentId = useActiveServer().environment?.environmentId ?? null;
  return (
    <Row
      control={
        <>
        {props.prefs.defaultModel !== null ? (
          <Button className={SECONDARY} data-testid="default-model-reset" onClick={() => writePrefs({ defaultModel: null })} size="xs" variant="ghost">
            Use the default
          </Button>
        ) : null}
        {/* The model picker every Bot uses (S4's BotModelPicker, bot-ui ModelPicker): no scopes, no effort. */}
        <BotModelPicker
          botName={null}
          effort={false}
          environmentId={environmentId}
          onChange={(next) => writePrefs({ defaultModel: { instanceId: next.instanceId, model: next.model } })}
          scopes={false}
          trigger={
            <button aria-label="Starting model for new Bots" className={STARTING_PILL} data-testid="default-model" type="button">
              <span className="min-w-0 truncate" title={label(resolved.model)}>
                {props.prefs.defaultModel && !resolved.stale ? label(resolved.model) : `${resolved.source === "recommended" ? "Recommended" : "Claude's default"}${resolved.model ? ` (${label(resolved.model)})` : ""}`}
              </span>
              <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
          }
          value={resolved.model}
        />
        </>
      }
      description={
        // Grok's rows carry a line only when it says something: here, why the pick isn't the one you'd expect.
        notYet !== null ? (
          <span data-testid="default-model-note">{notYet}</span>
        ) : missingRecommended !== null && props.prefs.defaultModel === null ? (
          <span data-testid="default-model-note">{missingRecommended}</span>
        ) : resolved.stale ? (
          "The saved model isn't offered here now, so new Bots use Claude's default."
        ) : null
      }
      id="default-model"
      title="Starting model"
    />
  );
}

const ACCENT_NAMES: ReadonlyArray<readonly [Accent, string]> = [
  ["bot", "Bot color"],
  ["neutral", "Gray"],
];
const ORDER_NAMES: Readonly<Record<SidebarOrder, string>> = { recent: "Recent", yours: "Yours" };

/** The five looks as tiles (bot-ui ThemeTiles, `openbots:theme`; settings-plus §1.2): the drawing under the row's text. */
function ThemeRow() {
  return (
    <Row
      description={
        <>
          Each tile shows the look. System follows this computer between Light and Dark.<span className={KEY_HINT_CLASS}> {formatChord("mod+shift+l")} switches.</span>
        </>
      }
      icon={PaletteIcon}
      id="theme"
      title="Theme"
    >
      <ThemeTiles />
    </Row>
  );
}

const WIDTH_NAMES: ReadonlyArray<readonly [ChatWidth, string]> = CHAT_WIDTHS.map((width) => [width, { narrow: "Narrow", medium: "Medium", wide: "Wide" }[width]] as const);
const MOTION_NAMES: ReadonlyArray<readonly [Motion, string]> = MOTIONS.map((motion) => [motion, { system: "System", reduced: "Reduced" }[motion]] as const);

/** How wide the feed and the composer may get (bot-kit prefs `chatWidth`, theme.css `data-chat-width`). A phone is always full width, so it has no row. */
function ChatWidthRow(props: { readonly width: ChatWidth }) {
  return (
    <Row
      className="max-md:hidden"
      control={<Segmented label="Chat width" onChange={(next) => writePrefs({ chatWidth: next })} options={WIDTH_NAMES} testId="chat-width" value={props.width} />}
      description="How wide messages can get on a big screen."
      icon={MoveHorizontalIcon}
      id="chat-width"
      title="Chat width"
    />
  );
}

const subscribeSystemMotion = (listener: () => void) => {
  const media = window.matchMedia?.(REDUCED_MOTION_QUERY);
  media?.addEventListener("change", listener);
  return () => media?.removeEventListener("change", listener);
};
const systemReducesMotion = () => window.matchMedia?.(REDUCED_MOTION_QUERY).matches === true;

/** Motion as this computer asks, or reduced here (bot-kit prefs `motion`, `<html data-motion>`). Under System, the line says what the computer asks for now. */
function MotionRow(props: { readonly motion: Motion }) {
  const systemReduced = useSyncExternalStore(subscribeSystemMotion, systemReducesMotion, () => false);
  return (
    <Row
      control={<Segmented label="Motion" onChange={(next) => writePrefs({ motion: next })} options={MOTION_NAMES} testId="motion-select" value={props.motion} />}
      description={
        <span data-testid="motion-note">
          {props.motion === "reduced" ? "Fades only: nothing slides, grows or bounces." : systemReduced ? "Follows this computer: reduced motion now." : "Follows this computer: full motion now."}
        </span>
      }
      icon={ZapIcon}
      id="motion"
      title="Motion"
    />
  );
}

/** Your messages in the open Bot's color, or gray (bot-kit prefs `accent`). */
function AccentRow(props: { readonly accent: Accent }) {
  return (
    <Row
      control={<Segmented label="Your messages" onChange={(next) => writePrefs({ accent: next })} options={ACCENT_NAMES} testId="accent-select" value={props.accent} />}
      description="In the Bot's color, or plain gray."
      icon={MessageSquareIcon}
      id="accent"
      title="Your messages"
    />
  );
}

/** How unpinned Bots sort in the sidebar on this device (bot-kit roster `sidebarOrder`). */
function SidebarOrderRow(props: { readonly order: SidebarOrder }) {
  return (
    <Row
      control={<Segmented label="Sidebar order" onChange={(next) => writePrefs({ roster: { sidebarOrder: next } })} options={SIDEBAR_ORDERS.map((order) => [order, ORDER_NAMES[order]] as const)} testId="sidebar-order" value={props.order} />}
      description={props.order === "recent" ? "Most recent first, with pins on top." : "By name, with pins on top. News doesn't move a Bot."}
      icon={ArrowDownUpIcon}
      id="sidebar-order"
      title="Sidebar order"
    />
  );
}

/** The service worker's check for a newer build; once one is waiting, Reload starts it (lib/pwa). */
function UpdatesRow() {
  const [state, setState] = useState<"idle" | "checking" | "current" | "no-worker">("idle");
  const ready = useUpdateReady();
  const check = async () => {
    setState("checking");
    const registration = await readyRegistration(1_500);
    if (registration === null) return setState("no-worker");
    await registration.update().catch(() => undefined);
    setState("current");
  };
  const line = ready
    ? "An update is ready."
    : { idle: "Looks for a newer build of this app.", checking: "Checking…", current: "Up to date.", "no-worker": "This build updates when its server does." }[state];
  return (
    <Row
      control={
        ready ? (
          <Button className={SECONDARY} data-testid="updates-reload" onClick={() => void applyUpdate()} size="xs" variant="ghost">
            Reload
          </Button>
        ) : (
          <Button className={SECONDARY} data-testid="updates-check" disabled={state === "checking"} onClick={() => void check()} size="xs" variant="ghost">
            Check for updates
          </Button>
        )
      }
      description={<span data-testid="updates-status">{line}</span>}
      title={`${APP_NAME} ${APP_VERSION}`}
    />
  );
}

function GeneralPage() {
  const prefs = usePrefs();
  const phone = useIsPhoneCredential();
  const { environment, info } = useActiveServer();
  const bots = launcherInfo(useLauncher());
  const botsStatus = useAtomValue(t3.bots.providerStatusAtom(environment?.environmentId ?? null));
  // Which models ran here: the default-model hints say "on your plan" only for those (FI-02).
  const proven = useProvenModels(environment?.environmentId ?? null);
  return (
    <>
      {/* Bring in stays the first card (D20): the page is the computer's, so a phone has none. */}
      {phone ? null : (
        <Section id="bring-your-work" title="Bring in">
          <Row
            control={
              <Button className={SECONDARY} data-testid="settings-bring-in" render={<Link to="/bring-in" />} variant="ghost">
                Start
              </Button>
            }
            description="Your agents become Bots; your instructions and memories go to your first Bot. Nothing there changes."
            icon={FolderInputIcon}
            id="bring-in"
            title="Bring in from Claude Code and Codex"
          />
        </Section>
      )}
      <OwnerNameSection />
      <Section id="appearance" title="Appearance">
        <ThemeRow />
        <ChatWidthRow width={prefs.chatWidth} />
        <MotionRow motion={prefs.motion} />
        <AccentRow accent={prefs.accent} />
        <SidebarOrderRow order={prefs.roster.sidebarOrder} />
        <SwitchRow
          checked={prefs.spellcheck}
          description="As you type a message."
          icon={SpellCheckIcon}
          id="spellcheck"
          onCheckedChange={(checked) => writePrefs({ spellcheck: checked })}
          testId="spellcheck"
          title="Check spelling"
        />
      </Section>
      <Section id="new-bots" title="New Bots">
        <DefaultModelRow botsVerified={botsStatus.authenticated && botsStatus.enabled} prefs={prefs} proven={proven} providers={info?.providers ? restrictBotsModels(info.providers, BOTS_PROVIDER_INSTANCE_ID, bots?.models) : null} />
        <SwitchRow
          checked={prefs.newBotIntro}
          description="A new Bot's chat opens with a short hello: what it does and how to start."
          id="new-bot-intro"
          onCheckedChange={(checked) => writePrefs({ newBotIntro: checked })}
          testId="new-bot-intro"
          title="Intro chat"
        />
      </Section>
      <RoutineZoneSection />
      {/* In the desktop app only (settings-plus §1): Open at login and Quick ask. A browser has no group. */}
      <DesktopSettings />
    </>
  );
}

/** What the Bot's computer can't show without the computer's controls, in plain words. */
function botsComputerLine(probe: ReturnType<typeof useLauncher>): string {
  switch (probe.state) {
    case "missing":
      return NEEDS_CONTROLS;
    case "checking":
      return "Checking…";
    default:
      return "Can't reach your computer right now.";
  }
}

function ComputerPage() {
  const probe = useLauncher();
  const bots = launcherInfo(probe);
  const { report } = useReadiness();
  // A phone (a device token): the Bots runtime is the computer's.
  const phone = useIsPhoneCredential();
  return (
    <>
      <DevicesSettings />
      {phone ? null : <AlwaysOnSection />}
      {phone ? null : probe.state === "ok" && bots !== null ? (
        // Grok's "Bot's computer": where the Bots run here, the sandbox and their MCP servers.
        <Folds id="bots-runtime" testId="settings-bots-runtime" title="Sandbox and tools">
          <Fold id="sandbox" summary={report.checks.find((item) => item.id === "sandbox")?.summary ?? null} title="Sandbox">
            <div className="px-4 py-3"><SandboxPanel info={bots} /></div>
          </Fold>
          <Fold id="mcp" summary={report.checks.find((item) => item.id === "mcp")?.summary ?? null} title="Tool servers">
            <div className="px-4 py-3"><McpPanel info={bots} /></div>
          </Fold>
        </Folds>
      ) : (
        <Section id="bots-runtime" title="Sandbox and tools">
          <Row description={botsComputerLine(probe)} id="launcher" testId="settings-bots-runtime" title="Sandbox and tool servers" />
        </Section>
      )}
    </>
  );
}

function PermissionsPage() {
  const { report } = useReadiness();
  const phone = useIsPhoneCredential();
  const safety = safetyCheckNeedingLook(report);
  return (
    <>
      <PermissionsSettings />
      {/* The sandbox when it isn't green (simplify-v04 §6 row 12). */}
      {safety !== null && !phone ? (
        <Link
          className="flex items-start gap-3 rounded-2xl bg-warning-surface px-4 py-3.5 text-warning-foreground hover:bg-warning-surface/80"
          data-check={safety.id}
          data-status={safety.status}
          data-testid="safety-warning"
          {...settingsLink(safety.id === "sandbox" ? "sandbox" : "diagnostics")}
          replace
        >
          <ShieldAlertIcon className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 text-[13.5px]">
            <span className="block text-[15px]">{safety.title}</span>
            <span className="block">{safety.summary}</span>
            <span className="mt-1 block underline underline-offset-2">{safety.id === "sandbox" ? "Sandbox options ›" : "Diagnostics ›"}</span>
          </span>
        </Link>
      ) : null}
      <RulesSettings />
      <HandoffSettings />
    </>
  );
}

function NotificationsPage() {
  return (
    <>
      <PushBanner />
      <PushSettings />
    </>
  );
}

function ChannelsPage() {
  return <ChannelsSettings />;
}

/** Voice (settings-plus §1.8): this device's reading voice, speed, dictation language, microphone and send-on-release (./VoiceSettings). */
function VoicePage() {
  return <VoiceSettings />;
}

function UsagePage() {
  const environmentId = useActiveServer().environment?.environmentId ?? null;
  // The Bots' providers are the computer's (a phone's token can't set them up).
  return (
    <>
      {/* SP4 (settings-plus §1.9): does this week's scheduled work fit, then a ring per limit. */}
      <Section id="plan-usage" title="Usage">
        <UsageSummary environmentId={environmentId} />
      </Section>
      <PlanRings environmentId={environmentId} />
      {useIsPhoneCredential() ? (
        <Section id="providers" title="Providers">
          <Row description="Providers are set up on your computer." title="On your computer" />
        </Section>
      ) : (
        <ProvidersSettings />
      )}
    </>
  );
}

function UpdatesPage() {
  const { info } = useActiveServer();
  const probe = useLauncher();
  const server = info?.serverVersion ?? null;
  // One line: the server's version (the app's is the row above), the launcher's only when it differs.
  const launcher = probe.state === "ok" && probe.launcher !== null && probe.launcher !== APP_VERSION ? ` · launcher ${probe.launcher}` : "";
  const builtFor = EXPECTED_T3_VERSION && server && EXPECTED_T3_VERSION !== server ? ` (built for ${EXPECTED_T3_VERSION})` : "";
  return (
    <>
      <Section id="check-updates" title="This app">
        <UpdatesRow />
      </Section>
      <Section id="about" title="About">
        <Row description={<span className="tabular-nums" data-testid="settings-versions">{server === null ? "Server version unknown" : `Server ${server}${builtFor}${launcher}`}</span>} title="Versions" />
        <Row className={KEY_HINT_CLASS} description={<>Every command is in the palette ({formatChord("mod+k")}). Press ? to list the keys.</>} id="keyboard" testId="settings-keyboard" title="Keyboard" />
      </Section>
    </>
  );
}

function AdvancedPage() {
  const prefs = usePrefs();
  const { report } = useReadiness();
  const phone = useIsPhoneCredential();
  const executor = useExecutor();
  const apps = "value" in executor && executor.value?.configured ? executor.value : null;
  const problems = apps === null ? [] : appsProblems(apps);
  return (
    <>
      <Section id="sidebar" title="Sidebar">
        <SwitchRow
          checked={prefs.roster.showRawT3Projects}
          description="List the server's chats that belong to no Bot."
          onCheckedChange={(checked) => writePrefs({ roster: { showRawT3Projects: checked } })}
          testId="show-raw-t3-projects"
          title="Show other chats"
        />
      </Section>
      {phone ? null : (
        <Folds title="Troubleshooting">
          {/* Readiness appears once in Settings: here, every check (the old Get ready page). */}
          <Fold id="diagnostics" summary={readinessSummary(report)} title="Diagnostics">
            <div className="px-4 py-3">
              <Diagnostics />
            </div>
          </Fold>
          {/* The apps runtime's own details and what needs fixing about apps live only here (apps-v2 §0.3;
              never in Connect apps); the sign-in keys too. `#apps` lands on it as well. */}
          <Fold id="apps-runtime" summary={problems.length > 0 ? `${problems.length} to look at` : "Where apps run, its version and log"} title="Apps runtime">
            <div className="grid gap-3 px-4 py-3" data-testid="settings-apps">
              {apps !== null && problems.length > 0 ? <ExecutorProblems status={apps} /> : null}
              <AppsRuntimePanel />
            </div>
          </Fold>
          <Fold id="sign-in-keys" summary="Google and Microsoft" title="Sign-in keys">
            <div className="px-4 py-3">
              <SignInKeysPanel />
            </div>
          </Fold>
        </Folds>
      )}
      <Folds title="Connections">
        <Fold id="servers" summary="Remembered in this browser" title="Servers">
          <div className="grid gap-2 px-4 py-3" data-testid="settings-servers">
            <div className="flex justify-end">
              <Button className={cn(SECONDARY, "max-sm:w-full")} render={<Link to="/connect" />} size="xs" variant="ghost">
                Add a server
              </Button>
            </div>
            <ServerList empty={<p className="px-1 text-[13.5px] text-muted-foreground">No servers yet. Add one to connect this browser.</p>} />
          </div>
        </Fold>
      </Folds>
    </>
  );
}

const PAGES: Readonly<Record<SettingsSectionId, ComponentType>> = {
  general: GeneralPage,
  notifications: NotificationsPage,
  voice: VoicePage,
  usage: UsagePage,
  permissions: PermissionsPage,
  channels: ChannelsPage,
  computer: ComputerPage,
  updates: UpdatesPage,
  advanced: AdvancedPage,
};

/**
 * Each page's one line under its title (settings-plus #13): its state where there is one to read
 * (the theme showing, the quiet hours, the plan), else what the page is for (./sections).
 */
function usePageSubtitle(section: SettingsSectionId): ReactNode {
  const theme = useTheme();
  const push = usePush();
  const { environment } = useActiveServer();
  const { meter } = usePlan(environment?.environmentId ?? null);
  const voice = useVoiceSubtitle();
  switch (section) {
    case "general": {
      return theme.preference === "system" ? `Light or Dark, as this computer is set. Now ${THEME_NAMES[resolveTheme("system")]}.` : `${THEME_NAMES[theme.preference]}, always.`;
    }
    case "notifications": {
      const quiet = "value" in push ? push.value?.config.quietHours : undefined;
      if (quiet === undefined) return SECTION_SUBTITLES.notifications;
      return quiet.enabled ? `Quiet from ${quiet.start} to ${quiet.end}.` : "Quiet hours are off. Pushes arrive any time.";
    }
    case "usage": {
      const weekly = weeklyWindowOf(meter);
      if (weekly !== null) return weekly.usedPercent >= 100 ? "This week's limit is used up." : `${formatPercent(weekly.usedPercent)} of this week's limit used.`;
      const used = meter?.window?.usedPercent;
      return used === undefined ? SECTION_SUBTITLES.usage : `${formatPercent(used)} of your plan used.`;
    }
    case "voice":
      return voice ?? SECTION_SUBTITLES.voice;
    case "updates":
      return `${APP_NAME} ${APP_VERSION}.`;
    default:
      return SECTION_SUBTITLES[section];
  }
}

/** One page's content. Memo: while the next page renders in the background, this one isn't drawn again. */
const SettingsBody = memo(function SettingsBody(props: { readonly section: SettingsSectionId }) {
  const Page = PAGES[props.section];
  return (
    <>
      <ConnectionNotice />
      <Page />
    </>
  );
});

/**
 * `/settings`: Settings as one dialog over the page that opened it (./SettingsNav `SettingsFrame`).
 * The page on screen (`shown`) trails the address: a click on another page lights its nav row at
 * once and renders the page in the background, in slices, so the old page stays until the new one
 * is ready and the main thread never stalls on it.
 */
export function SettingsPage() {
  const target = useSettingsTarget();
  const section = target.section;
  // Opened by a pointer, the modal fades in over the first render: it starts empty and fills in
  // the background. Opened by a key it shows at once, so it is drawn whole.
  const [first] = useState<SettingsSectionId | null>(() => (lastInputWasPointer() ? null : section));
  const shown = useDeferredValue<SettingsSectionId | null>(section, first);
  useRevealRow(target.row);
  const subtitle = usePageSubtitle(shown ?? section);
  return (
    <SettingsFrame section={section} shown={shown ?? section} subtitle={subtitle}>
      {shown === null ? null : <SettingsBody section={shown} />}
    </SettingsFrame>
  );
}
