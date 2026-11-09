import { useAtomValue } from "@effect/atom-react";
import { modelCostHints, modelLabel, pickNewBotModel, recommendedMissingNote, resolveDefaultBotModel, restrictBotsModels } from "@open-bots/bot-kit/prefs";
import { safetyCheckNeedingLook } from "@open-bots/bot-kit/readiness";
import { ACCENTS, type Accent } from "@open-bots/bot-kit/prefs";
import { Button } from "@open-bots/bot-ui/components/button";
import { Select, SelectGroup, SelectGroupLabel, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { useTheme, type ThemePreference } from "@open-bots/bot-ui/hooks/useTheme";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { botProviderRefusal, BOTS_PROVIDER_INSTANCE_ID, type ModelRef, type ProviderView } from "@open-bots/t3-adapter";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, ShieldAlertIcon } from "lucide-react";
import { useState } from "react";

import { formatChord, KEY_HINT_CLASS } from "../../app/shell/shortcuts";
import { APP_NAME, APP_VERSION, EXPECTED_T3_VERSION } from "../../app/version";
import { t3 } from "../../connection/client";
import { runtimeConfig } from "../../connection/runtimeConfig";
import { readyRegistration } from "../../lib/pwa";
import { usePrefs, writePrefs, type Prefs } from "../../lib/prefs";
import { useProvenModels } from "../account/usePlan";
import { ConnectionNotice } from "../connection/ConnectionNotice";
import { useActiveServer } from "../connection/health";
import { launcherInfo, useLauncher } from "../connection/launcher";
import { ServerList } from "../connection/ServerList";
import { McpPanel, SandboxPanel } from "../onboarding/BotsRuntime";
import { appsProblems, ExecutorProblems } from "../connectors/parts";
import { useExecutor } from "../../lib/connectors";
import { readinessSummary } from "../onboarding/readinessText";
import { useReadiness } from "../onboarding/useReadiness";
import { PHONE_TAP } from "../connection/ui";
import { useIsPhoneCredential } from "../../connection/control";
import { ChannelsSettings } from "../channels/ChannelsSettings";
import { DevicesSettings } from "./DevicesSettings";
import { ProvidersSettings } from "./ProvidersSettings";
import { PushSettings } from "./PushSettings";
import { RoutineZoneSection } from "./RoutineZone";
import { PermissionsSettings } from "./PermissionsSettings";
import { RulesSettings } from "./RulesSettings";
import { HandoffSettings } from "./HandoffSettings";
import { OwnerNameSection } from "./OwnerName";
import { Fold, Folds, Row, SELECT, Section, SwitchRow, useSettingsTarget } from "./rows";
import { settingsLink } from "./sections";
import { AppsRuntimePanel, SignInKeysPanel } from "../connectors/AppsRuntime";
import { Diagnostics } from "../onboarding/ReadinessChecklist";
import { useRevealRow } from "./reveal";
import { SettingsFrame } from "./SettingsNav";


const modelKey = (ref: ModelRef) => `${ref.instanceId}\u0000${ref.model}`;

/** Default provider/model for new Bots (bot-kit prefs; F2's create flow reads it). */
function DefaultModelRow(props: { readonly providers: ReadonlyArray<ProviderView> | null; readonly prefs: Prefs; readonly botsVerified: boolean; readonly proven: ReadonlySet<string> | null }) {
  const anyProvider = import.meta.env.DEV || runtimeConfig().allowAnyBotProvider === true;
  // v1: Bots run only on the bots instance (and the fake agent in dev builds): nothing else is offered.
  const allowed = (props.providers ?? []).filter((provider) => botProviderRefusal(provider.instanceId, { dev: anyProvider }) === null);
  const providers = allowed.filter((provider) => provider.enabled && provider.models.length > 0);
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
  const value = props.prefs.defaultModel && !resolved.stale ? modelKey(props.prefs.defaultModel) : "default";
  return (
    <Row
      control={
        <Select
          onValueChange={(next) => {
            if (typeof next !== "string") return;
            if (next === "default") writePrefs({ defaultModel: null });
            else {
              const [instanceId, model] = next.split("\u0000") as [string, string];
              writePrefs({ defaultModel: { instanceId, model } });
            }
          }}
          value={value}
        >
          <SelectTrigger aria-label="Default model for new Bots" className={SELECT} data-testid="default-model" size="sm" variant="ghost">
            <SelectValue>
              {(current: string) =>
                current === "default" ? `${resolved.source === "recommended" ? "Recommended" : "Claude's default"}${resolved.model ? ` (${label(resolved.model)})` : ""}` : label(resolved.model)
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem value="default">{resolved.source === "recommended" ? "Recommended (Claude Sonnet 5.5)" : "Claude's default"}</SelectItem>
            {providers.map((provider) => (
              <SelectGroup key={provider.instanceId}>
                <SelectGroupLabel>{provider.displayName ?? provider.instanceId}</SelectGroupLabel>
                {provider.models.map((model, _index, models) => {
                  const hint = modelCostHints(models, { proven: props.proven }).get(model.slug) ?? null;
                  return (
                    <SelectItem key={model.slug} value={modelKey({ instanceId: provider.instanceId, model: model.slug })}>
                      <span className="flex min-w-0 items-baseline gap-2">
                        {model.name}
                        {hint ? <span className="truncate text-xs text-muted-foreground">{hint}</span> : null}
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectGroup>
            ))}
          </SelectPopup>
        </Select>
      }
      description={
        notYet !== null ? (
          <span data-testid="default-model-note">{notYet}</span>
        ) : missingRecommended !== null && props.prefs.defaultModel === null ? (
          <span data-testid="default-model-note">{missingRecommended}</span>
        ) : resolved.stale
          ? "The saved model isn't offered here now; new Bots use Claude's default."
          : anyProvider
            ? "This dev build also lists the fake agent."
            : "What new Bots start on. Each Bot can change it."
      }
      id="default-model"
      title="Default model"
    />
  );
}

const THEMES: ReadonlyArray<readonly [ThemePreference, string]> = [
  ["system", "Follow System"],
  ["light", "Light"],
  ["dark", "Dark"],
];
const ACCENT_NAMES: Readonly<Record<Accent, string>> = { bot: "Bot color", neutral: "Neutral" };

/** Light, dark or the system's (bot-ui's `openbots:theme`), as Grok's plain select. */
function ThemeRow() {
  const theme = useTheme();
  return (
    <Row
      control={
        <Select onValueChange={(next) => typeof next === "string" && theme.setPreference(next as ThemePreference)} value={theme.preference}>
          <SelectTrigger aria-label="Theme" className={SELECT} data-testid="theme-select" size="sm" variant="ghost">
            <SelectValue>{(value: string) => THEMES.find(([key]) => key === value)?.[1] ?? value}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {THEMES.map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
      description={
        <>
          Light, dark or your system's<span className={KEY_HINT_CLASS} data-key-hint=""> · {formatChord("mod+shift+l")}</span>
        </>
      }
      id="theme"
      inline
      title="Theme"
    />
  );
}

/** Grok's Accent: your messages in the open Bot's color, or neutral (bot-kit prefs `accent`). */
function AccentRow(props: { readonly accent: Accent }) {
  return (
    <Row
      control={
        <Select onValueChange={(next) => typeof next === "string" && writePrefs({ accent: next as Accent })} value={props.accent}>
          <SelectTrigger aria-label="Accent" className={SELECT} data-testid="accent-select" size="sm" variant="ghost">
            <SelectValue>{(value: string) => ACCENT_NAMES[value as Accent] ?? value}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {ACCENTS.map((value) => (
              <SelectItem key={value} value={value}>
                {ACCENT_NAMES[value]}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
      description={props.accent === "bot" ? "Your messages take the Bot's color." : "Your messages stay grey, whichever Bot you talk to."}
      id="accent"
      inline
      title="Accent"
    />
  );
}

/** The service worker's check for a newer build (the PWA overlay then offers Reload). */
function UpdatesRow() {
  const [state, setState] = useState<"idle" | "checking" | "current" | "ready" | "no-worker">("idle");
  const check = async () => {
    setState("checking");
    const registration = await readyRegistration(1_500);
    if (registration === null) return setState("no-worker");
    await registration.update().catch(() => undefined);
    setState(registration.installing !== null || registration.waiting !== null ? "ready" : "current");
  };
  const line = {
    idle: "Looks for a newer build of this app.",
    checking: "Checking…",
    current: "Up to date.",
    ready: "An update is ready: reload from the note at the bottom of the window.",
    "no-worker": "This build updates when its server does.",
  }[state];
  return (
    <Row
      control={
        <Button className={cn("bg-control", PHONE_TAP)} data-testid="updates-check" disabled={state === "checking"} onClick={() => void check()} size="sm" variant="ghost">
          Check for updates
        </Button>
      }
      description={<span data-testid="updates-status">{line}</span>}
      title={`${APP_NAME} ${APP_VERSION}`}
    />
  );
}

/** `/settings`: Grok's Settings modal over the page that opened it (./SettingsNav `SettingsFrame`). */
export function SettingsPage() {
  const prefs = usePrefs();
  const { environment, info } = useActiveServer();
  const probe = useLauncher();
  const bots = launcherInfo(probe);
  const { report } = useReadiness();
  const target = useSettingsTarget();
  const section = target.section;
  useRevealRow(target.row);
  const botsStatus = useAtomValue(t3.bots.providerStatusAtom(environment?.environmentId ?? null));
  // Which models ran here: the default-model hints say "on your plan" only for those (FI-02).
  const proven = useProvenModels(environment?.environmentId ?? null);
  // A phone (a device token): the Bots runtime and Set up are the computer's.
  const phone = useIsPhoneCredential();
  const safety = safetyCheckNeedingLook(report);
  const sandbox = report.checks.find((item) => item.id === "sandbox") ?? null;
  const executor = useExecutor();
  const apps = "value" in executor && executor.value?.configured ? executor.value : null;
  const problems = apps === null ? [] : appsProblems(apps);

  return (
    <SettingsFrame section={section}>
      <ConnectionNotice />
      {section === "general" ? (
        <>
          <OwnerNameSection />
          <Section id="new-bots" title="New Bots">
            <DefaultModelRow botsVerified={botsStatus.authenticated && botsStatus.enabled} prefs={prefs} proven={proven} providers={info?.providers ? restrictBotsModels(info.providers, BOTS_PROVIDER_INSTANCE_ID, bots?.models) : null} />
            <SwitchRow
              checked={prefs.newBotIntro}
              description="A new Bot's first chat sums up its role and asks you 2–3 questions."
              id="new-bot-intro"
              onCheckedChange={(checked) => writePrefs({ newBotIntro: checked })}
              testId="new-bot-intro"
              title="Intro chat"
            />
          </Section>
          <RoutineZoneSection />
          <Section id="appearance" title="Appearance">
            <ThemeRow />
            <AccentRow accent={prefs.accent} />
            <SwitchRow
              checked={prefs.spellcheck}
              description="In the message box and every text field."
              id="spellcheck"
              onCheckedChange={(checked) => writePrefs({ spellcheck: checked })}
              testId="spellcheck"
              title="Check spelling while typing"
            />
          </Section>
        </>
      ) : null}
      {section === "computer" ? (
        <>
          <DevicesSettings
            execution={
              <Row
                control={
                  probe.state === "ok" && bots !== null ? (
                    <Button className={cn("bg-control", PHONE_TAP)} data-testid="execution-sandbox" render={<Link {...settingsLink("sandbox")} replace />} size="sm" variant="ghost">
                      Sandbox
                      <ChevronRightIcon aria-hidden />
                    </Button>
                  ) : null
                }
                description={<span data-testid="execution-summary">{sandbox?.summary ?? "Bots run tasks here, in the sandbox the launcher sets up."}</span>}
                id="execution"
                title="Execution on this computer"
              />
            }
          />
          {phone ? null : (
            // Grok's "Bot's computer": where the Bots run here, the sandbox and their MCP servers.
            <Folds id="bots-runtime" testId="settings-bots-runtime" title="Bot's computer">
              {probe.state === "ok" && bots !== null ? (
                <>
                  <Fold id="sandbox" summary={sandbox?.summary ?? null} title="Sandbox">
                    <div className="px-4 py-3"><SandboxPanel info={bots} /></div>
                  </Fold>
                  <Fold id="mcp" summary={report.checks.find((item) => item.id === "mcp")?.summary ?? null} title="MCP servers">
                    <div className="px-4 py-3"><McpPanel info={bots} /></div>
                  </Fold>
                </>
              ) : (
                <Section id="launcher" title="Launcher">
                  <Row
                    description={
                      // The same words as the readiness row (never a raw fetch error).
                      report.checks.find((item) => item.id === "control")?.summary ?? "Checking the launcher…"
                    }
                    title="Launcher control API"
                  />
                </Section>
              )}
            </Folds>
          )}
        </>
      ) : null}
      {section === "permissions" ? (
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
      ) : null}
      {section === "notifications" ? (
        <>
          <PushSettings />
          <ChannelsSettings />
        </>
      ) : null}
      {section === "usage" ? (
        // The Bots' providers are the computer's (a phone's token can't set them up).
        phone ? <p className="px-4 text-[13.5px] text-muted-foreground">Providers and their usage are set up on the computer.</p> : <ProvidersSettings />
      ) : null}
      {section === "updates" ? (
        <>
          <Section id="check-updates" title="Updates">
            <UpdatesRow />
          </Section>
          <Section id="about" title="About">
            <Row
              description={
                <span className="font-mono text-xs">
                  {APP_NAME} web {APP_VERSION} · built for server {EXPECTED_T3_VERSION || "?"} · server {info?.serverVersion ?? "?"}
                  {probe.state === "ok" ? ` · launcher (openbots) ${probe.launcher ?? "?"} (server ${probe.t3Version ?? "?"})` : ""}
                </span>
              }
              title="Versions"
            />
            <Row className={KEY_HINT_CLASS} description={<>Every command is in the palette ({formatChord("mod+k")}); ? lists the keys.</>} id="keyboard" testId="settings-keyboard" title="Keyboard" />
          </Section>
        </>
      ) : null}
      {section === "advanced" ? (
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
                  <Button className={cn(PHONE_TAP, "max-sm:w-full")} render={<Link to="/connect" />} size="xs" variant="outline">
                    Add a server
                  </Button>
                </div>
                <ServerList empty={<p className="px-1 text-sm text-muted-foreground">No server yet.</p>} />
              </div>
            </Fold>
          </Folds>
        </>
      ) : null}
    </SettingsFrame>
  );
}
