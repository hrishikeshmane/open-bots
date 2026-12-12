/**
 * What a Bot's chat knows for its app cards (docs/hld/connect-from-chat.md): the facts each card's
 * state comes from (bot-kit `appRequestState`: a Claude Bot, Executor set up, its catalog, the
 * Bot's saved grant and ceiling, the sandbox) and what the card does with the owner's tap (send
 * Continue). Null outside a Bot's own chat.
 */
import type { BotRecord } from "@open-bots/bot-kit/bots";
import { appRequestState, connectorSupport, draftFromAllowlist, failedCallNeedsCard, grantCeiling, type AppRequest, type AppRequestState, type GrantCeiling, type GrantDraft } from "@open-bots/bot-kit/connectors";
import type { CatalogApp, ConnectorSandboxPolicy } from "@open-bots/bot-kit/control";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { useMemo } from "react";

import { useServerInfo } from "../../connection/hooks";
import { runtimeConfig } from "../../connection/runtimeConfig";
import { useBotConnectors, useConnectorCatalog, useConnectorsOverview, useExecutor } from "../../lib/connectors";

export interface AppChatContext {
  readonly slug: string;
  readonly botName: string;
  readonly environmentId: EnvironmentId;
  readonly projectId: string | null;
  readonly homeThreadId: string | null;
  /** The facts are still loading: a card waits rather than say something wrong. */
  readonly loading: boolean;
  /**
   * The Bot's grant couldn't be read (not "none": the launcher didn't answer): a card offers
   * nothing, since a save would replace a grant this tab doesn't know (connect-from-chat review F1).
   */
  readonly grantError: string | null;
  readonly apps: ReadonlyArray<CatalogApp> | null;
  readonly saved: ReadonlyArray<GrantDraft>;
  readonly ceiling: GrantCeiling;
  readonly policy: ConnectorSandboxPolicy | null;
  readonly stateFor: (request: Pick<AppRequest, "app" | "access">) => AppRequestState;
  /** A failed call's app needs something of you (a sign-in, apps started, the app added): its card shows. */
  readonly needsAttention: (app: string) => boolean;
  /** Sends a message to the Bot as the owner (Continue). */
  readonly send: (text: string) => Promise<boolean>;
}

const devBuild = () => import.meta.env.DEV || runtimeConfig().allowAnyBotProvider === true;
const NO_DRAFTS: ReadonlyArray<GrantDraft> = [];

export function useAppChat(input: {
  readonly slug: string | null;
  readonly botName: string;
  readonly environmentId: EnvironmentId;
  readonly record: BotRecord | null;
  readonly send: (text: string) => Promise<boolean>;
}): AppChatContext | null {
  const executor = useExecutor();
  const catalog = useConnectorCatalog();
  const connectors = useBotConnectors(input.slug);
  const overview = useConnectorsOverview();
  const info = useServerInfo(input.environmentId);
  const instanceId = input.record?.state?.providerInstanceId ?? null;
  const driver = info?.providers.find((provider) => provider.instanceId === instanceId)?.driver ?? null;
  // Set up and answering: a managed Executor that is down starts again from the card's Start apps (`canTurnOn`).
  const executorReady = "value" in executor && executor.value !== null ? executor.value.configured && executor.value.reachable : false;
  const apps = "value" in catalog ? (catalog.value?.apps ?? null) : null;
  // Known only when read now or known to be none (404); a failed read is never "no apps".
  const grantKnown = connectors.status === "ready" || (connectors.status === "error" && connectors.httpStatus === 404);
  const grantError = connectors.status === "error" && connectors.httpStatus !== 404 ? connectors.error : null;
  const allowlist = grantKnown && "value" in connectors ? (connectors.value?.allowlist ?? null) : null;
  const policy = "value" in overview ? (overview.value?.policy ?? null) : null;
  const loading = executor.status === "loading" || catalog.status === "loading" || (!grantKnown && grantError === null);
  const { slug, record, send, botName, environmentId } = input;
  return useMemo(() => {
    if (slug === null || record === null) return null;
    const support = connectorSupport({ driver, instanceId, dev: devBuild() });
    const saved = allowlist === null ? NO_DRAFTS : draftFromAllowlist(allowlist);
    const ceiling = grantCeiling(record.spec, record.state);
    const canAct = policy === null || policy.nonReadAllowed;
    const stateFor = (request: Pick<AppRequest, "app" | "access">) => appRequestState({ request, botName, support, executor: executorReady, apps, saved, ceiling, canAct });
    return {
      slug,
      botName,
      environmentId,
      projectId: record.project?.id ?? null,
      homeThreadId: record.homeThread?.id ?? null,
      loading,
      grantError,
      apps,
      saved,
      ceiling,
      policy,
      stateFor,
      needsAttention: (app: string) => {
        if (loading || grantError !== null) return false;
        return failedCallNeedsCard(stateFor({ app, access: ["read"] }));
      },
      send,
    };
  }, [slug, record, driver, instanceId, allowlist, policy, botName, executorReady, apps, loading, grantError, environmentId, send]);
}
