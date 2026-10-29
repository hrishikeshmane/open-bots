import { useAtomValue } from "@effect/atom-react";
import type { CodexBotsInfo } from "@open-bots/bot-kit/control";
import { botRunBlocker, codexRunBlocker, readinessReport, trackBlockerSince, type ReadinessReport, type RunBlocker } from "@open-bots/bot-kit/readiness";
import { displayName } from "@open-bots/bot-kit/roster";
import { routineTitle } from "@open-bots/bot-kit/routines";
import { codexBotsInstanceProblem, type ThreadSummary } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useState } from "react";

import { t3 } from "../../connection/client";
import { useShellState } from "../../connection/hooks";
import { hostOf, shortHostLabel, useActiveServer } from "../connection/health";
import { launcherInfo, useLauncher } from "../connection/launcher";
import { launcherCli } from "../connection/ui";
import { modelOf, useBotCount, useBotDirectory } from "../../lib/bots";
import { useExecutor } from "../../lib/connectors";
import { formatWhen, usePlanNotice } from "../../lib/limits";
import { useCodexBots } from "../../lib/codexBots";
import { usePush } from "../../lib/push";

/**
 * Bot home threads, the way `t3.bots.createWorkspace` makes them: pinned with auto-settle off.
 * The fallback when the Bot directory (features/bots) can't tell; null while the shell loads.
 */
export function countBots(threads: ReadonlyArray<Pick<ThreadSummary, "pinnedAt" | "autoSettleDisabledAt">> | null): number | null {
  if (threads === null) return null;
  return threads.filter((thread) => thread.pinnedAt !== null && thread.autoSettleDisabledAt !== null).length;
}

/** The readiness report for the active server, live (server, providers, launcher probe, shell). */
export function useReadiness(): ReturnType<typeof useActiveServer> & {
  readonly report: ReadinessReport;
  readonly probe: ReturnType<typeof useLauncher>;
  readonly codexProbe: ReturnType<typeof useCodexBots>;
} {
  const server = useActiveServer();
  const environmentId = server.environment?.environmentId ?? null;
  const bots = useAtomValue(t3.bots.providerStatusAtom(environmentId));
  // codex-bots (lib/codexBots): T3's status for the instance and the launcher's CODEX_HOME report.
  const codexStatus = useAtomValue(t3.bots.codexProviderStatusAtom(environmentId));
  const codexProbe = useCodexBots();
  const codexSettings = useAtomValue(t3.bots.codexInstanceSettingsAtom(environmentId));
  const codexInstanceProblem =
    codexProbe.state === "ok" && codexSettings !== undefined && codexSettings !== null && codexProbe.info.configPresent
      ? codexBotsInstanceProblem(codexSettings, codexProbe.info.codexHome, codexProbe.info.providerEnvironment, { enabled: codexProbe.info.devWithCodex !== false })
      : undefined;
  const shell = useShellState(environmentId);
  const probe = useLauncher();
  // The Bot directory (F2) when it can tell; the home-thread heuristic otherwise.
  const directoryCount = useBotCount();
  // Each Bot's stored model, its home chat's and its routines' own: "Your Bots" flags one that can't run here (QA-2 B3).
  const directory = useBotDirectory();
  const routineList = useAtomValue(t3.routines.listAtom(environmentId)).routines;
  const botModels = useMemo(
    () =>
      directory.records.flatMap((record) => {
        const name = displayName(record.spec?.name ?? "") || record.slug;
        const projectId = record.project?.id ?? null;
        // Paused ones too: the launcher pauses a routine on such a model, and it stays so until it moves.
        const routines = projectId === null ? [] : routineList.filter((routine) => routine.projectId === projectId);
        return [
          ...[modelOf(record), record.homeThread?.model ?? null].map((model) => ({ name, model })),
          ...routines.map((routine) => ({ name, model: routine.model, routine: routineTitle(routine.title) })),
        ];
      }),
    [directory.records, routineList],
  );
  const { cli, pairCommand } = launcherCli();
  const host = hostOf(server.environment?.httpBaseUrl);
  // Connectors (F5): Executor as the launcher reports it (`~/lib/connectors`).
  const executor = useExecutor();
  // The 80% plan-window warning (`~/lib/limits`, T3's plan windows for the bots instance).
  const plan = usePlanNotice(environmentId);
  // Push notifications (ntfy) as the launcher reports them (`~/lib/push`).
  const push = usePush();
  const report = readinessReport({
    plan,
    formatTime: (iso) => formatWhen(iso),
    connection: server.health,
    serverLabel: server.environment ? `${shortHostLabel(server.environment.label)}${host ? ` · ${host}` : ""}` : null,
    serverVersion: server.info?.serverVersion ?? null,
    versionSkew: server.skew,
    providers: server.info?.providers ?? null,
    bots,
    codexBots: { connected: server.health.state === "connected", status: codexStatus, probe: codexProbe, ...(codexInstanceProblem === undefined ? {} : { instanceProblem: codexInstanceProblem }) },
    control: probe,
    botCount: directoryCount ?? (shell?.loaded ? countBots(shell.threads) : null),
    botModels,
    cli,
    pairCommand,
    executor:
      executor.status === "no-control"
        ? { state: "missing" }
        : executor.status === "ready"
          ? { state: "ok", status: executor.value }
          : executor.status === "error"
            ? { state: "error", status: executor.httpStatus, error: executor.error }
            : executor.value !== null
              ? { state: "ok", status: executor.value }
              : { state: "checking" },
    push:
      push.status === "no-control"
        ? { state: "missing" }
        : push.status === "ready"
          ? { state: "ok", info: push.value }
          : push.status === "error" && push.value === null
            ? { state: "error", status: push.httpStatus, error: push.error }
            : push.value !== null
              ? { state: "ok", info: push.value }
              : { state: "checking" },
  });
  return { ...server, report, probe, codexProbe };
}

export { launcherInfo };

/**
 * What stops Bot sessions right now (bot-kit `botRunBlocker`: the sandbox missing, no bots
 * instance or login), stable while it doesn't change, for the chat's error cards and the
 * roster's lines (QA-045). The report itself is new every render.
 */
export function useRunBlocker(): RunBlocker | null {
  return useRunContext().runBlocker;
}

/** What stops every Codex Bot's sessions now (bot-kit `codexRunBlocker`), for the roster's lines. */
export function useCodexRunBlocker(): RunBlocker | null {
  return useRunContext().codexRunBlocker;
}

/**
 * The run blocker (above) and when the launcher last started T3 (`t3StartedAt`, B13: requests
 * closed just before it were cut off by a restart), stable while neither changes.
 */
export function useRunContext(): {
  readonly runBlocker: RunBlocker | null;
  /** What stops every Codex Bot's sessions (readiness codex checks), or null. */
  readonly codexRunBlocker: RunBlocker | null;
  /** The launcher's codex-bots report (Bot folders holding Codex config), when known. */
  readonly codexInfo: CodexBotsInfo | null;
  readonly serverStartedAt: string | null;
} {
  const { report, probe, environment, codexProbe } = useReadiness();
  const environmentId = environment?.environmentId ?? null;
  // When readiness first reported each blocker here: only failures from then on are its (R3-013).
  const [since, setSince] = useState<Readonly<Record<string, string>>>(() => readBlockerSince(environmentId));
  const blockedKey = report.blocked.map((check) => check.id).join(" ");
  const unverifiedKey = report.unverified.map((check) => check.id).join(" ");
  useEffect(() => {
    const stored = readBlockerSince(environmentId);
    const next = trackBlockerSince(stored, report, new Date().toISOString());
    if (next !== stored) writeBlockerSince(environmentId, next);
    setSince(next);
    // The report is new every render; what matters is which checks block or can't be verified.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [environmentId, blockedKey, unverifiedKey]);
  const now = botRunBlocker(report, since);
  const key = now ? `${now.checkId}\u0000${now.message}\u0000${now.since ?? ""}` : "";
  const serverStartedAt = probe.state === "ok" ? (probe.t3StartedAt ?? null) : null;
  // Keyed by what it says: the same blocker keeps its identity, so feeds don't re-derive.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const codexNow = codexRunBlocker(report.checks);
  const codexKey = codexNow ? `${codexNow.checkId}\u0000${codexNow.message}` : "";
  const codexInfo = codexProbe.state === "ok" ? codexProbe.info : null;
  return useMemo(() => ({ runBlocker: now, codexRunBlocker: codexNow, codexInfo, serverStartedAt }), [key, codexKey, codexInfo, serverStartedAt]);
}

/** Per server, this browser: check id → when readiness first reported it blocking (ISO). */
const BLOCKER_SINCE_PREFIX = "openbots.blockers.v1:";

function readBlockerSince(environmentId: string | null): Readonly<Record<string, string>> {
  if (environmentId === null) return {};
  try {
    const parsed = JSON.parse(window.localStorage.getItem(`${BLOCKER_SINCE_PREFIX}${environmentId}`) ?? "{}") as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string" && Number.isFinite(Date.parse(entry[1]))));
  } catch {
    return {};
  }
}

function writeBlockerSince(environmentId: string | null, since: Readonly<Record<string, string>>): void {
  if (environmentId === null) return;
  try {
    const key = `${BLOCKER_SINCE_PREFIX}${environmentId}`;
    if (Object.keys(since).length === 0) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(since));
  } catch {
    // Storage blocked: the blocker's start lasts for this page.
  }
}
