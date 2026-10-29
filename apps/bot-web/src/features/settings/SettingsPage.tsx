import { useAtomValue } from "@effect/atom-react";
import { modelCostHints, modelLabel, pickNewBotModel, recommendedMissingNote, resolveDefaultBotModel, restrictBotsModels } from "@open-bots/bot-kit/prefs";
import { safetyCheckNeedingLook } from "@open-bots/bot-kit/readiness";
import { Button } from "@open-bots/bot-ui/components/button";
import { FoldedSettingsSection } from "@open-bots/bot-ui/components/FoldedSettingsSection";
import { SettingsGroup } from "@open-bots/bot-ui/components/SettingsGroup";
import { Select, SelectGroup, SelectGroupLabel, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { botProviderRefusal, BOTS_PROVIDER_INSTANCE_ID, type ModelRef, type ProviderView } from "@open-bots/t3-adapter";
import { Link, useLocation } from "@tanstack/react-router";
import { ShieldAlertIcon, ShieldCheckIcon } from "lucide-react";
import { useEffect } from "react";

import { ModalPage } from "../../app/shell/ModalPage";
import { formatChord, KEY_HINT_CLASS } from "../../app/shell/shortcuts";
import { APP_NAME, APP_VERSION, EXPECTED_T3_VERSION } from "../../app/version";
import { t3 } from "../../connection/client";
import { runtimeConfig } from "../../connection/runtimeConfig";
import { usePrefs, writePrefs, type Prefs } from "../../lib/prefs";
import { AppearanceControl } from "../account/AccountPanel";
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
import { RulesSettings } from "./RulesSettings";
import { HandoffSettings } from "./HandoffSettings";
import { OwnerNameSection } from "./OwnerName";
import { Row, Section, SwitchRow, useTargeted } from "./rows";
import { SETTINGS_SECTIONS, settingsSectionOf, type SettingsSectionId } from "./sections";
import { AppsRuntimePanel, SignInKeysPanel } from "../connectors/AppsRuntime";
import { Diagnostics } from "../onboarding/ReadinessChecklist";
import { SectionChips, SettingsModalNav } from "./SettingsNav";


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
          <SelectTrigger aria-label="Default model for new Bots" className="w-72 max-md:min-h-11 max-sm:w-full" data-testid="default-model" size="sm">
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
      title="Default model"
    />
  );
}

/** `/settings`: a route modal over the page that opened it (app/shell/appModal, ModalPage). */
export function SettingsPage() {
  const prefs = usePrefs();
  const { environment, info } = useActiveServer();
  const probe = useLauncher();
  const bots = launcherInfo(probe);
  const { report } = useReadiness();
  const hash = useLocation({ select: (location) => location.hash.replace(/^#/, "") });
  const section: SettingsSectionId = settingsSectionOf(hash);
  const title = SETTINGS_SECTIONS.find((entry) => entry.id === section)?.title ?? "Settings";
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
  const targeted = { sandbox: useTargeted("sandbox"), mcp: useTargeted("mcp"), apps: useTargeted("apps"), servers: useTargeted("servers"), diagnostics: useTargeted("diagnostics"), appsRuntime: useTargeted("apps-runtime"), signInKeys: useTargeted("sign-in-keys") };
  // An anchor inside a section (#handoffs, #this-device…): bring it into view once it renders.
  useEffect(() => {
    if (hash === "" || hash === section) return;
    const timer = window.setTimeout(() => document.getElementById(hash)?.scrollIntoView({ block: "start" }), 60);
    return () => window.clearTimeout(timer);
  }, [hash, section]);

  return (
    // T3's settings modal: the sections in the frame's left column (phones: chips), the section's page.
    <ModalPage
      chips={<SectionChips current={section} />}
      container={{ "data-section": section, "data-testid": "settings" }}
      label="Settings"
      nav={<SettingsModalNav current={section} />}
      section={title}
    >
          <ConnectionNotice />
          {section === "general" ? (
            <>
              <OwnerNameSection />
              <Section id="new-bots" title="New Bots">
                <DefaultModelRow botsVerified={botsStatus.authenticated && botsStatus.enabled} prefs={prefs} proven={proven} providers={info?.providers ? restrictBotsModels(info.providers, BOTS_PROVIDER_INSTANCE_ID, bots?.models) : null} />
                <SwitchRow
                  checked={prefs.newBotIntro}
                  description="A new Bot's first chat sums up its role and asks you 2–3 questions."
                  onCheckedChange={(checked) => writePrefs({ newBotIntro: checked })}
                  testId="new-bot-intro"
                  title="Intro chat"
                />
              </Section>
              <RoutineZoneSection />
              <Section id="appearance" title="Appearance">
                <Row
                  control={<AppearanceControl />}
                  description={
                    <>
                      Light, dark or system<span className={KEY_HINT_CLASS} data-key-hint=""> · {formatChord("mod+shift+l")}</span>
                    </>
                  }
                  title="Theme"
                />
                <SwitchRow
                  checked={prefs.chat.tintedBubbles}
                  description="Your messages take the Bot's color."
                  onCheckedChange={(checked) => writePrefs({ chat: { tintedBubbles: checked } })}
                  testId="tinted-bubbles"
                  title="Colored bubbles"
                />
              </Section>
            </>
          ) : null}
          {section === "providers" ? (
            // The Bots' providers are the computer's (a phone's token can't set them up).
            phone ? (
              <p className="px-3 text-sm text-muted-foreground sm:px-4">Providers are set up on the computer.</p>
            ) : (
              <ProvidersSettings />
            )
          ) : null}
          {section === "notifications" ? <PushSettings /> : null}
          {section === "channels" ? <ChannelsSettings /> : null}
          {section === "phone" ? <DevicesSettings /> : null}
          {section === "safety" ? (
            <>
              {/* The one sentence that replaces the locked runtime-mode row (simplify-v04 §1.5), and the sandbox when it isn't green (§6 row 12). */}
              <SettingsGroup className="flex items-start gap-3 px-3 py-3 sm:px-4" data-testid="safety-line" divided={false}>
                <ShieldCheckIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <p className="text-sm text-foreground">Bots ask before they act, except where a rule below lets one go ahead.</p>
              </SettingsGroup>
              {safety !== null && !phone ? (
                <Link
                  className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning-surface px-4 py-3 text-warning-foreground hover:bg-warning-surface/80"
                  data-check={safety.id}
                  data-status={safety.status}
                  data-testid="safety-warning"
                  hash={safety.id === "sandbox" ? "sandbox" : "diagnostics"}
                  replace
                  to="/settings"
                >
                  <ShieldAlertIcon className="mt-0.5 size-4 shrink-0" />
                  <span className="min-w-0 text-sm">
                    <span className="block font-medium">{safety.title}</span>
                    <span className="block">{safety.summary}</span>
                    <span className="mt-1 block font-medium underline underline-offset-2">{safety.id === "sandbox" ? "Sandbox options ›" : "Diagnostics ›"}</span>
                  </span>
                </Link>
              ) : null}
              <RulesSettings />
              <HandoffSettings />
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
                <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2.5" data-testid="settings-bots-runtime" id="bots-runtime">
                  {/* T3's SettingsSection title, over folds instead of one group. */}
                  <h2 className="flex min-h-7 items-center px-3 text-sm font-normal text-foreground/70 sm:px-4">Bots runtime</h2>
                  {probe.state === "ok" && bots !== null ? (
                    <>
                      <FoldedSettingsSection id="sandbox" summary={sandbox?.summary ?? null} targeted={targeted.sandbox} title="Sandbox">
                        <div className="px-3 py-3 sm:px-4"><SandboxPanel info={bots} /></div>
                      </FoldedSettingsSection>
                      <FoldedSettingsSection id="mcp" summary={report.checks.find((item) => item.id === "mcp")?.summary ?? null} targeted={targeted.mcp} title="MCP servers">
                        <div className="px-3 py-3 sm:px-4"><McpPanel info={bots} /></div>
                      </FoldedSettingsSection>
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
                  {/* Readiness appears once in Settings: here, every check (the old Get ready page). */}
                  <FoldedSettingsSection id="diagnostics" summary={readinessSummary(report)} targeted={targeted.diagnostics} title="Diagnostics">
                    <div className="px-3 py-3 sm:px-4">
                      <Diagnostics />
                    </div>
                  </FoldedSettingsSection>
                  {/* The apps runtime's own details and what needs fixing about apps live only here (apps-v2 §0.3;
                      never in Connect apps); the sign-in keys too. `#apps` lands on it as well. */}
                  <span aria-hidden="true" className="block scroll-mt-4" id="apps" />
                  <FoldedSettingsSection
                    id="apps-runtime"
                    summary={problems.length > 0 ? `${problems.length} to look at` : "Where apps run, its version and log"}
                    targeted={targeted.appsRuntime || targeted.apps}
                    title="Apps runtime"
                  >
                    <div className="grid gap-3 px-3 py-3 sm:px-4" data-testid="settings-apps">
                      {apps !== null && problems.length > 0 ? <ExecutorProblems status={apps} /> : null}
                      <AppsRuntimePanel />
                    </div>
                  </FoldedSettingsSection>
                  <FoldedSettingsSection id="sign-in-keys" summary="Google and Microsoft" targeted={targeted.signInKeys} title="Sign-in keys">
                    <div className="px-3 py-3 sm:px-4">
                      <SignInKeysPanel />
                    </div>
                  </FoldedSettingsSection>
                </section>
              )}
              <FoldedSettingsSection id="servers" summary="Remembered in this browser" targeted={targeted.servers} title="Servers">
                <div className="grid gap-2 px-3 py-3 sm:px-4" data-testid="settings-servers">
                  <div className="flex justify-end">
                    <Button className={cn(PHONE_TAP, "max-sm:w-full")} render={<Link to="/connect" />} size="xs" variant="outline">
                      Add a server
                    </Button>
                  </div>
                  <ServerList empty={<p className="px-1 text-sm text-muted-foreground">No server yet.</p>} />
                </div>
              </FoldedSettingsSection>
            </>
          ) : null}
          {section === "about" ? (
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
              <Row className={KEY_HINT_CLASS} description={<>Every command is in the palette ({formatChord("mod+k")}); ? lists the keys.</>} testId="settings-keyboard" title="Keyboard" />
            </Section>
          ) : null}
    </ModalPage>
  );
}
