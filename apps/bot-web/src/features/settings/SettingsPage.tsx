import { useAtomValue } from "@effect/atom-react";
import { modelCostHints, modelLabel, pickNewBotModel, recommendedMissingNote, resolveDefaultBotModel, restrictBotsModels } from "@open-bots/bot-kit/prefs";
import { codexWarningsOf, safetyCheckNeedingLook } from "@open-bots/bot-kit/readiness";
import { Button } from "@open-bots/bot-ui/components/button";
import { FoldedSettingsSection } from "@open-bots/bot-ui/components/FoldedSettingsSection";
import { Select, SelectGroup, SelectGroupLabel, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { botProviderRefusal, BOTS_PROVIDER_INSTANCE_ID, type ModelRef, type ProviderView } from "@open-bots/t3-adapter";
import { Link, useLocation } from "@tanstack/react-router";
import { ShieldAlertIcon, ShieldCheckIcon } from "lucide-react";
import { useEffect } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { formatChord } from "../../app/shell/shortcuts";
import { useShell } from "../../app/shell/ShellContext";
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
import { CodexPanel, McpPanel, SandboxPanel, SettingsFilePanel } from "../onboarding/BotsRuntime";
import { readinessSummary } from "../onboarding/readinessText";
import { useReadiness } from "../onboarding/useReadiness";
import { PHONE_TAP } from "../connection/ui";
import { useIsPhoneCredential } from "../../connection/control";
import { DevicesSettings } from "./DevicesSettings";
import { PushSettings } from "./PushSettings";
import { RoutineZoneSection } from "./RoutineZone";
import { RulesSettings } from "./RulesSettings";
import { HandoffSettings } from "./HandoffSettings";
import { Row, Section, SwitchRow, useTargeted } from "./rows";
import { SETTINGS_SECTIONS, settingsSectionOf, type SettingsSectionId } from "./sections";
import { Diagnostics } from "../onboarding/ReadinessChecklist";
import { SectionChips } from "./SettingsNav";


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
                current === "default" ? `${resolved.source === "recommended" ? "Recommended" : "Instance default"}${resolved.model ? ` (${label(resolved.model)})` : ""}` : label(resolved.model)
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem value="default">{resolved.source === "recommended" ? "Recommended (Claude Sonnet 5.5)" : "Instance default"}</SelectItem>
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
          ? "The saved model is not offered here any more; new Bots use the instance default."
          : anyProvider
            ? `Bots run on "${BOTS_PROVIDER_INSTANCE_ID}"; this dev build also lists the fake agent.`
            : `Models of the bots instance "${BOTS_PROVIDER_INSTANCE_ID}"; a Bot's routines run on its model too. Each Bot can change it later.`
      }
      title="Default model"
    />
  );
}

export function SettingsPage() {
  const prefs = usePrefs();
  const { environment, info } = useActiveServer();
  const probe = useLauncher();
  const bots = launcherInfo(probe);
  const { report } = useReadiness();
  const { mode } = useShell();
  const hash = useLocation({ select: (location) => location.hash.replace(/^#/, "") });
  const section: SettingsSectionId = settingsSectionOf(hash);
  const title = SETTINGS_SECTIONS.find((entry) => entry.id === section)?.title ?? "Settings";
  const codexApprovals = report.checks.find((item) => item.id === "codex-approvals") ?? null;
  const codexWarnings = codexWarningsOf(report.warnings);
  const codexShown = (codexApprovals !== null && codexApprovals.status !== "off") || codexWarnings.length > 0;
  const botsStatus = useAtomValue(t3.bots.providerStatusAtom(environment?.environmentId ?? null));
  // Which models ran here: the default-model hints say "on your plan" only for those (FI-02).
  const proven = useProvenModels(environment?.environmentId ?? null);
  // A phone (a device token): the Bots runtime and Set up are the computer's.
  const phone = useIsPhoneCredential();
  const safety = safetyCheckNeedingLook(report);
  const sandbox = report.checks.find((item) => item.id === "sandbox") ?? null;
  const targeted = { sandbox: useTargeted("sandbox"), mcp: useTargeted("mcp"), file: useTargeted("settings-file"), codex: useTargeted("codex"), servers: useTargeted("servers"), diagnostics: useTargeted("diagnostics") };
  // An anchor inside a section (#handoffs, #this-device…): bring it into view once it renders.
  useEffect(() => {
    if (hash === "" || hash === section) return;
    const timer = window.setTimeout(() => document.getElementById(hash)?.scrollIntoView({ block: "start" }), 60);
    return () => window.clearTimeout(timer);
  }, [hash, section]);

  return (
    <>
      <PageHeader noDetailsToggle subtitle={mode === "phone" ? undefined : "Settings"} title={title} />
      <PageBody narrow>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6" data-section={section} data-testid="settings">
          {/* Phones have no sidebar: the six sections as a row of chips (desktop and tablet: the sidebar's nav). */}
          {mode === "phone" ? <SectionChips current={section} /> : null}
          <ConnectionNotice />
          {section === "general" ? (
            <>
              <Section description="What a new Bot starts with. A new Bot asks before it acts." id="new-bots" title="New Bots">
                <DefaultModelRow botsVerified={botsStatus.authenticated && botsStatus.enabled} prefs={prefs} proven={proven} providers={info?.providers ? restrictBotsModels(info.providers, BOTS_PROVIDER_INSTANCE_ID, bots?.models) : null} />
                <SwitchRow
                  checked={prefs.newBotIntro}
                  description="When you first open a new Bot's chat, it sums up its role and apps and asks you 2–3 questions. Skip it for one Bot in the create form."
                  onCheckedChange={(checked) => writePrefs({ newBotIntro: checked })}
                  testId="new-bot-intro"
                  title="Intro chat"
                />
              </Section>
              <RoutineZoneSection />
              <Section id="appearance" title="Appearance">
                <Row control={<AppearanceControl />} description={`Light, dark or follow the system · ${formatChord("mod+shift+l")} toggles`} title="Theme" />
                <SwitchRow
                  checked={prefs.chat.tintedBubbles}
                  description="Your messages take the color of the Bot you're talking to. Off, they're a quiet gray in every chat."
                  onCheckedChange={(checked) => writePrefs({ chat: { tintedBubbles: checked } })}
                  testId="tinted-bubbles"
                  title="Colored bubbles"
                />
              </Section>
            </>
          ) : null}
          {section === "notifications" ? <PushSettings /> : null}
          {section === "phone" ? <DevicesSettings /> : null}
          {section === "safety" ? (
            <>
              {/* The one sentence that replaces the locked runtime-mode row (simplify-v04 §1.5), and the sandbox when it isn't green (§6 row 12). */}
              <div className="flex items-start gap-3 rounded-xl border border-border-soft bg-surface px-4 py-3" data-testid="safety-line">
                <ShieldCheckIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <p className="text-[13px] text-strong max-md:text-[15px]">Bots ask before they act, except where a rule below lets one go ahead. Approvals keep apps, files and shell commands in your hands.</p>
              </div>
              {safety !== null && !phone ? (
                <Link
                  className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning-surface px-4 py-3 text-warning-foreground hover:bg-warning-surface/80"
                  data-check={safety.id}
                  data-status={safety.status}
                  data-testid="safety-warning"
                  hash={safety.id === "sandbox" ? "sandbox" : "diagnostics"}
                  to="/settings"
                >
                  <ShieldAlertIcon className="mt-0.5 size-4 shrink-0" />
                  <span className="min-w-0 text-[13px] max-md:text-[15px]">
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
                  description="Also list the server's chats that belong to no Bot, under your Bots in the sidebar."
                  onCheckedChange={(checked) => writePrefs({ roster: { showRawT3Projects: checked } })}
                  testId="show-raw-t3-projects"
                  title="Show other chats"
                />
              </Section>
              {phone ? null : (
                <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2" data-testid="settings-bots-runtime" id="bots-runtime">
                  <h2 className="px-1 text-[13px] font-semibold text-strong max-md:text-[15px]">Bots runtime</h2>
                  {probe.state === "ok" && bots !== null ? (
                    <>
                      <FoldedSettingsSection id="sandbox" summary={sandbox?.summary ?? null} targeted={targeted.sandbox} title="Sandbox">
                        <Row description="Claude's Bash sandbox for Bot sessions." title="Sandbox">
                          <SandboxPanel info={bots} />
                        </Row>
                      </FoldedSettingsSection>
                      <FoldedSettingsSection id="mcp" summary={report.checks.find((item) => item.id === "mcp")?.summary ?? null} targeted={targeted.mcp} title="MCP servers">
                        <Row description="Bots get only OpenBots tools, their apps and what you opt in." title="MCP servers">
                          <McpPanel info={bots} />
                        </Row>
                      </FoldedSettingsSection>
                      <FoldedSettingsSection id="settings-file" summary="Rewritten by the launcher; your own keys stay" targeted={targeted.file} title="settings.json">
                        <Row description="The launcher rewrites it on every ensure; your own keys stay." title="settings.json">
                          <SettingsFilePanel info={bots} />
                        </Row>
                      </FoldedSettingsSection>
                      {codexShown ? (
                        <FoldedSettingsSection id="codex" summary={codexApprovals?.summary ?? null} targeted={targeted.codex} title="Codex Bots">
                          <Row description="How OpenBots checks a Codex Bot's approval cards, and what to know about them." title="Codex Bots">
                            <CodexPanel check={codexApprovals} warnings={codexWarnings} />
                          </Row>
                        </FoldedSettingsSection>
                      ) : null}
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
                    <div className="px-3 py-3">
                      <Diagnostics />
                    </div>
                  </FoldedSettingsSection>
                </section>
              )}
              <FoldedSettingsSection id="servers" summary="Remembered in this browser" targeted={targeted.servers} title="Servers">
                <div className="grid gap-2 px-3 py-3" data-testid="settings-servers">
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
                  <span className="font-mono text-[11.5px]">
                    {APP_NAME} web {APP_VERSION} · built for server {EXPECTED_T3_VERSION || "?"} · server {info?.serverVersion ?? "?"}
                    {probe.state === "ok" ? ` · launcher (openbots) ${probe.launcher ?? "?"} (server ${probe.t3Version ?? "?"})` : ""}
                  </span>
                }
                title="Versions"
              />
              <Row description={<>Every command is in the palette ({formatChord("mod+k")}); ? lists the keys anywhere.</>} title="Keyboard" />
            </Section>
          ) : null}
        </div>
      </PageBody>
    </>
  );
}
