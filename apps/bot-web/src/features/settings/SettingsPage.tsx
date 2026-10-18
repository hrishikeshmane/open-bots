import { useAtomValue } from "@effect/atom-react";
import { modelCostHints, modelLabel, pickNewBotModel, recommendedMissingNote, resolveDefaultBotModel, restrictBotsModels } from "@open-bots/bot-kit/prefs";
import { codexWarningsOf } from "@open-bots/bot-kit/readiness";
import { Button } from "@open-bots/bot-ui/components/button";
import { Kbd } from "@open-bots/bot-ui/components/kbd";
import { Select, SelectGroup, SelectGroupLabel, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { BOT_RUNTIME_MODE, botProviderRefusal, BOTS_PROVIDER_INSTANCE_ID, type ModelRef, type ProviderView } from "@open-bots/t3-adapter";
import { Link } from "@tanstack/react-router";
import { LockIcon } from "lucide-react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { formatChord } from "../../app/shell/shortcuts";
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
import { ShortcutList } from "../../app/shell/ShortcutList";
import { useIsPhoneCredential } from "../../connection/control";
import { DevicesSettings } from "./DevicesSettings";
import { PushSettings } from "./PushSettings";
import { RoutineZoneSection } from "./RoutineZone";
import { RulesSettings } from "./RulesSettings";
import { HandoffSettings } from "./HandoffSettings";
import { Row, Section, SwitchRow } from "./rows";

const SECTIONS = [
  ["new-bots", "New Bots"],
  ["routines", "Routines"],
  ["appearance", "Appearance"],
  ["notifications", "Notifications"],
  ["this-device", "This device"],
  ["devices", "Devices"],
  ["bots-runtime", "Bots runtime"],
  ["rules", "Rules"],
  ["handoffs", "Handoffs"],
  ["shortcuts", "Shortcuts"],
  ["servers", "Servers"],
  ["advanced", "Advanced"],
  ["about", "About"],
] as const;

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

/** The same list as the `?` sheet (the roster feature generates both from the registry). */
function ShortcutRows() {
  return (
    <div className="grid gap-2 px-4 py-3">
      <ShortcutList />
      <p className="pb-1 text-[11.5px] text-faint">
        Every command, with or without a key, is in the palette ({formatChord("mod+k")}); <Kbd>?</Kbd> opens this list anywhere.
      </p>
    </div>
  );
}

export function SettingsPage() {
  const prefs = usePrefs();
  const { environment, info } = useActiveServer();
  const probe = useLauncher();
  const bots = launcherInfo(probe);
  const { report } = useReadiness();
  const codexApprovals = report.checks.find((item) => item.id === "codex-approvals") ?? null;
  const codexWarnings = codexWarningsOf(report.warnings);
  const codexShown = (codexApprovals !== null && codexApprovals.status !== "off") || codexWarnings.length > 0;
  const botsStatus = useAtomValue(t3.bots.providerStatusAtom(environment?.environmentId ?? null));
  // Which models ran here: the default-model hints say "on your plan" only for those (FI-02).
  const proven = useProvenModels(environment?.environmentId ?? null);
  // A phone (a device token): the Bots runtime and Set up are the computer's.
  const phone = useIsPhoneCredential();
  const sections = SECTIONS.filter(([id]) => !(phone && id === "bots-runtime"));
  return (
    <>
      <PageHeader noDetailsToggle subtitle="This browser and the bots provider" title="Settings" />
      <PageBody narrow>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-7" data-testid="settings">
          <nav aria-label="Settings sections" className="-mb-2 flex flex-wrap gap-1 px-0.5">
            {sections.map(([id, title]) => (
              <a
                className={cn(
                  "rounded-md px-2 py-1 text-[12px] text-muted-foreground hover:bg-row-hover hover:text-foreground max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:px-3 max-md:text-[14px]",
                  id === "shortcuts" && "max-md:hidden",
                )}
                href={`#${id}`}
                key={id}
              >
                {title}
              </a>
            ))}
          </nav>
          <ConnectionNotice />
          <Section description="What a new Bot starts with." id="new-bots" title="New Bots">
            <DefaultModelRow botsVerified={botsStatus.authenticated && botsStatus.enabled} prefs={prefs} proven={proven} providers={info?.providers ? restrictBotsModels(info.providers, BOTS_PROVIDER_INSTANCE_ID, bots?.models) : null} />
            <SwitchRow
              checked={prefs.newBotIntro}
              description="When you first open a new Bot's chat, it sums up its role and apps and asks you 2–3 questions. Skip it for one Bot in the create form."
              onCheckedChange={(checked) => writePrefs({ newBotIntro: checked })}
              testId="new-bot-intro"
              title="Intro chat"
            />
            <Row
              control={
                <span className="inline-flex items-center gap-1.5 rounded-md bg-control px-2 py-1 text-[12px] font-medium text-strong" data-mode={BOT_RUNTIME_MODE} data-testid="runtime-mode-locked">
                  <LockIcon className="size-3" />
                  Asks first
                </span>
              }
              description="Bots always ask before they act: approvals are what keeps connectors, files and shell commands in your hands."
              title="Approvals"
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
          <PushSettings />
          <DevicesSettings />
          {phone ? null : (
          <Section
            actions={
              <Button className={cn(PHONE_TAP, "max-sm:w-full")} data-testid="settings-readiness" render={<Link to="/welcome" />} size="xs" variant="outline">
                <span className="max-md:hidden">Readiness · {readinessSummary(report)}</span>
                <span className="md:hidden">Readiness · {report.attention > 0 ? `${report.attention} need${report.attention === 1 ? "s" : ""} you` : "all set"}</span>
              </Button>
            }
            description="The bots provider instance: its sandbox, MCP policy and settings file, managed by the launcher."
            id="bots-runtime"
            title="Bots runtime"
          >
            {probe.state === "ok" && bots !== null ? (
              <>
                <Row description="Claude's Bash sandbox for Bot sessions." title="Sandbox">
                  <SandboxPanel info={bots} />
                </Row>
                <Row description="Bots get only OpenBots tools, their apps and what you opt in." title="MCP servers">
                  <McpPanel info={bots} />
                </Row>
                <Row description="The launcher rewrites it on every ensure; your own keys stay." title="settings.json">
                  <SettingsFilePanel info={bots} />
                </Row>
                {codexShown ? (
                  <Row description="How OpenBots checks a Codex Bot's approval cards, and what to know about them." title="Codex Bots">
                    <CodexPanel check={codexApprovals} warnings={codexWarnings} />
                  </Row>
                ) : null}
              </>
            ) : (
              <Row
                description={
                  // The same words as the readiness row (never a raw fetch error).
                  report.checks.find((item) => item.id === "control")?.summary ?? "Checking the launcher…"
                }
                title="Launcher control API"
              />
            )}
          </Section>
          )}
          <RulesSettings />
          <HandoffSettings />
          <Section className="max-md:hidden" description="Generated from the registered commands." id="shortcuts" title="Keyboard shortcuts">
            <ShortcutRows />
          </Section>
          <section className="grid scroll-mt-4 gap-2" data-testid="settings-servers" id="servers">
            <div className="flex items-end gap-3 px-1 max-sm:flex-col max-sm:items-stretch max-sm:gap-2">
              <div className="min-w-0 flex-1">
                <h2 className="text-[13px] font-semibold text-strong max-md:text-[15px]">Servers</h2>
                <p className="text-[12px] text-muted-foreground max-md:text-[13.5px]">Remembered in this browser. Use one, retry, or forget it.</p>
              </div>
              <Button className={cn(PHONE_TAP, "max-sm:w-full")} render={<Link to="/connect" />} size="xs" variant="outline">
                Add a server
              </Button>
            </div>
            <ServerList empty={<p className="px-1 text-sm text-muted-foreground">No server yet.</p>} />
          </section>
          <Section id="advanced" title="Advanced">
            <SwitchRow
              checked={prefs.roster.showRawT3Projects}
              description="Also list the server's chats that belong to no Bot, under your Bots in the sidebar."
              onCheckedChange={(checked) => writePrefs({ roster: { showRawT3Projects: checked } })}
              testId="show-raw-t3-projects"
              title="Show other chats"
            />
          </Section>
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
          </Section>
        </div>
      </PageBody>
    </>
  );
}
