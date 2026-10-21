/**
 * Settings › Providers, after T3's Providers settings (settings.providers.tsx, ProviderSettingsPanel):
 * one row per provider the Bots run on, T3's list row (bot-ui `ProviderRow`: icon, name, status dot,
 * "Signed in · Amazon Bedrock") with the one action that moves it on, and what it opens to: its
 * readiness checks (they left Advanced › Diagnostics). The plan card sits under the provider whose
 * account it reads. The server's own Claude and Codex (always off here) are the last fold.
 */
import { useAtomValue } from "@effect/atom-react";
import { builtinProviderChecks, codexWarningsOf, providerRows, type ProviderRow as ProviderRowModel, type ReadinessReport } from "@open-bots/bot-kit/readiness";
import { selectPlanMeter } from "@open-bots/bot-kit/usage";
import { Button } from "@open-bots/bot-ui/components/button";
import { FoldedSettingsSection } from "@open-bots/bot-ui/components/FoldedSettingsSection";
import { ClaudeAI, OpenAI } from "@open-bots/bot-ui/components/Icons";
import { ProviderRow } from "@open-bots/bot-ui/components/ProviderRow";
import { BOTS_PROVIDER_INSTANCE_ID, CODEX_BOTS_INSTANCE_ID, type EnvironmentId } from "@open-bots/t3-adapter";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { t3 } from "../../connection/client";
import { PlanCard } from "../account/PlanCard";
import { launcherInfo } from "../connection/launcher";
import { PHONE_TAP } from "../connection/ui";
import { ActionButton, CheckRow } from "../onboarding/ReadinessChecklist";
import { useReadiness } from "../onboarding/useReadiness";
import { Section, useTargeted } from "./rows";

/** Which provider's row the plan card goes under: the account the meter reads. */
function usePlanOwner(environmentId: EnvironmentId | null): ProviderRowModel["id"] {
  const plan = useAtomValue(t3.usage.planAtom(environmentId));
  const meter = selectPlanMeter(plan, { preferInstanceIds: [BOTS_PROVIDER_INSTANCE_ID] });
  return meter?.account.instanceId === CODEX_BOTS_INSTANCE_ID || meter?.account.driver === "codex" ? "codex" : "claude";
}

function RowAction(props: { readonly row: ProviderRowModel; readonly environmentId: EnvironmentId | null; readonly httpBaseUrl: string | null }) {
  const { row } = props;
  if (row.action === null) return null;
  // Sign in is the setup wizard's sign-in step: the command to copy, and it moves on by itself.
  if (row.action === "sign-in") {
    return (
      <Button className={PHONE_TAP} data-testid={`provider-${row.id}-sign-in`} render={<Link to="/welcome" />} size="xs">
        Sign in
      </Button>
    );
  }
  const item = row.checks.find((check) => check.action === row.action);
  return item ? <ActionButton environmentId={props.environmentId} httpBaseUrl={props.httpBaseUrl} item={item} /> : null;
}

function ProviderEntry(props: {
  readonly row: ProviderRowModel;
  readonly report: ReadinessReport;
  readonly info: ReturnType<typeof launcherInfo>;
  readonly environmentId: EnvironmentId | null;
  readonly httpBaseUrl: string | null;
  readonly targeted: boolean;
  readonly usage: boolean;
}) {
  const { row } = props;
  const [open, setOpen] = useState(row.needsYou || props.targeted);
  // A link that names it (#claude, #codex), or a check of its that starts needing you, opens it.
  useEffect(() => {
    if (props.targeted || row.needsYou) setOpen(true);
  }, [props.targeted, row.needsYou]);
  const codexWarnings = row.id === "codex" ? codexWarningsOf(props.report.warnings) : [];
  return (
    <div className="min-w-0 scroll-mt-4" id={row.id}>
      <ProviderRow
        // Open, its checks below carry the same button: once is enough.
        action={open && row.action !== "sign-in" ? null : <RowAction environmentId={props.environmentId} httpBaseUrl={props.httpBaseUrl} row={row} />}
        data-testid={`provider-${row.id}`}
        detail={row.detail}
        displayName={row.title}
        headline={row.headline}
        icon={row.id === "claude" ? <ClaudeAI aria-hidden className="size-5 shrink-0" /> : <OpenAI aria-hidden className="size-5 shrink-0 text-foreground" />}
        onOpenChange={setOpen}
        open={open}
        status={row.dot}
      >
        <ul className="overflow-hidden rounded-xl border border-border-soft bg-surface" data-testid={`provider-${row.id}-checks`}>
          {row.checks.map((item) => (
            <CheckRow codexWarnings={codexWarnings} environmentId={props.environmentId} httpBaseUrl={props.httpBaseUrl} info={props.info} item={item} key={item.id} />
          ))}
        </ul>
      </ProviderRow>
      {props.usage ? (
        <div className="px-3 pb-3.5 sm:px-4">
          <PlanCard className="rounded-xl" environmentId={props.environmentId} showRecent />
        </div>
      ) : null}
    </div>
  );
}

export function ProvidersSettings() {
  const { report, probe, environment } = useReadiness();
  const environmentId = environment?.environmentId ?? null;
  const httpBaseUrl = environment?.httpBaseUrl ?? null;
  const claude = useAtomValue(t3.bots.providerStatusAtom(environmentId));
  const codex = useAtomValue(t3.bots.codexProviderStatusAtom(environmentId));
  const rows = providerRows(report, { claude, codex });
  const owner = usePlanOwner(environmentId);
  const info = launcherInfo(probe);
  const claudeTargeted = useTargeted("claude");
  const fileTargeted = useTargeted("settings-file");
  const targeted = { claude: claudeTargeted || fileTargeted, codex: useTargeted("codex"), builtins: useTargeted("builtin-providers") };
  const builtins = builtinProviderChecks(report);
  const allOff = builtins.length > 0 && builtins.every((item) => item.status === "off");
  return (
    <>
      <Section id="providers" title="Providers">
        {rows.map((row) => (
          <ProviderEntry
            environmentId={environmentId}
            httpBaseUrl={httpBaseUrl}
            info={info}
            key={row.id}
            report={report}
            row={row}
            targeted={targeted[row.id]}
            // Usage once the provider is set up: before that there is nothing to read.
            usage={environmentId !== null && row.id === owner && row.headline !== "Checking…" && row.headline !== "Not set up"}
          />
        ))}
      </Section>
      {builtins.length > 0 ? (
        <FoldedSettingsSection id="builtin-providers" summary={allOff ? "Off, so nothing here runs on your own ~/.claude or ~/.codex" : null} targeted={targeted.builtins} title="Built-in providers">
          <div className="grid gap-2 px-3 py-3 sm:px-4">
            <p className="text-xs text-muted-foreground">The server's own, which Bots never use: OpenBots keeps them off.</p>
            <ul className="overflow-hidden rounded-xl border border-border-soft bg-surface">
              {builtins.map((item) => (
                <CheckRow codexWarnings={[]} environmentId={environmentId} httpBaseUrl={httpBaseUrl} info={info} item={item} key={item.id} />
              ))}
            </ul>
          </div>
        </FoldedSettingsSection>
      ) : null}
    </>
  );
}
