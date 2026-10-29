/**
 * The creation intro's trigger (bot-kit `bots/intro.ts`, `~/lib/bots` sendIntro): mounted once in
 * the shell, it sends a new Bot's pending intro the first time its home chat is on screen, i.e.
 * exactly `/bots/<slug>`, never the Bot's other pages. A template's Connect apps step
 * (`/bots/<slug>/apps?setup=1`) therefore comes first, and the Bot's session starts with the
 * apps the owner just granted. Renders nothing; a failed send is an error toast with Retry.
 * Nothing goes while the Bot's instance or model can't run here (`botSendProblem`; QA-2 B3 review:
 * a model this host lacks would quietly run on Opus), and nothing before the launcher answered
 * (which models this host has comes from it); it goes once the Bot moves.
 */
import { toast } from "~/lib/toast";
import { useEffect, useRef } from "react";

import { useServerInfo } from "../../connection/hooks";
import { launcherControlClient } from "../../connection/control";
import { botSendProblem, sendIntro, useBotRecord, type BotRecord } from "../../lib/bots";
import { launcherInfo, useLauncher } from "../connection/launcher";
import { chatSlugOf } from "./introRoute";
import { useShell } from "../../app/shell/ShellContext";

export function IntroSender() {
  // The page the shell shows: a home chat under the Settings modal is still open.
  const pathname = useShell().pathname;
  const slug = chatSlugOf(pathname);
  return slug === null ? null : <BotIntro key={slug} slug={slug} />;
}

function BotIntro(props: { readonly slug: string }) {
  const { directory, record } = useBotRecord(props.slug);
  const environmentId = directory.environmentId;
  const info = useServerInfo(environmentId);
  const probe = useLauncher();
  const hostModels = launcherInfo(probe)?.models ?? null;
  const due = record !== null && record.state?.intro?.status === "pending" && record.homeThread !== null && record.spec !== null;
  // The provider list tells which driver the Bot runs on (Claude asks through T3's question card);
  // the launcher's answer, which models run here.
  const ready = due && environmentId !== null && info !== null && probe.state !== "checking";
  // Re-run when it clears (a model move updates the home chat before or after the state).
  const problem = record === null ? null : botSendProblem(record, hostModels);
  const instanceId = record?.homeThread?.providerInstanceId ?? record?.state?.providerInstanceId ?? null;
  const driver = info?.providers.find((provider) => provider.instanceId === instanceId)?.driver ?? null;
  // The latest inputs, for Retry from a toast that outlives this render.
  const latest = useRef<{ record: BotRecord; driver: string | null; problem: string | null } | null>(null);
  latest.current = ready && record !== null ? { record, driver, problem } : null;
  const sentHere = useRef(false);

  // Once per due record (its stored revision): sendIntro shares an attempt in flight and checks
  // the state itself, so a re-render or another tab never sends a second one. After T3 refused an
  // attempt (recorded in the state, whose revision then changes) it is not sent again by itself
  // in this page: the toast's Retry takes the next attempt, so a refusal never loops.
  useEffect(() => {
    if (!ready || environmentId === null) return;
    if (sentHere.current && latest.current?.record.state?.intro?.attempt !== undefined) return;
    sentHere.current = true;
    const send = async () => {
      const control = launcherControlClient();
      const current = latest.current;
      if (control === null || current === null) return;
      // A Bot on an instance Bots may not use, or a model this host lacks, keeps its intro pending (the chat offers the move).
      const result = await sendIntro({ environmentId, control, record: current.record, driver: current.driver, providerProblem: current.problem });
      if (!result.ok) toast({ type: "error", title: result.error, actionProps: { children: "Retry", onClick: () => void send() } });
    };
    void send();
  }, [ready, environmentId, record?.stateRevision, problem]);

  return null;
}
