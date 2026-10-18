/**
 * The installable app's overlay (registry `overlays`, mounted once in the shell): starts or removes
 * the service worker as the launcher says (`~/lib/pwa`), shows "Update ready · Reload" while a new
 * build waits (a toast that stays, in the app's toast lane: above a chat's composer, clear of the
 * phone's home bar), opens what a notification asks for when the worker focuses this window, keeps the
 * needs-you count on the title, favicon and app badge, and re-registers this browser's Web Push
 * subscription when the launcher's key or the browser's endpoint changed (`~/lib/webpush`), and
 * tells the launcher which Bot's chat this tab shows (`~/lib/presence`: no push while you watch it).
 */
import { botsWaitingOnOwner } from "@open-bots/bot-kit/handoffs";
import type { ThreadSummary } from "@open-bots/t3-adapter";
import { toastManager } from "@open-bots/bot-ui/components/toast";
import { useEffect, useMemo } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";

import { launcherControlClient } from "../../connection/control";
import { useShell } from "../../app/shell/ShellContext";
import { useShellState } from "../../connection/hooks";
import { useBotDirectory } from "../../lib/bots";
import { useOpenHandoffs } from "../../lib/handoffs";
import { botChatOfPath, usePresenceReporter } from "../../lib/presence";
import { applyUpdate, onWorkerOpen, startServiceWorker, useServiceWorkerState, useUpdateReady } from "../../lib/pwa";
import { syncDevicePush } from "../../lib/webpush";
import { applyBadge, botsNeedingYou } from "./badge";

const NO_THREADS: ReadonlyArray<ThreadSummary> = [];

export function PwaOverlay() {
  const router = useRouter();
  const updateReady = useUpdateReady();
  const worker = useServiceWorkerState();
  const directory = useBotDirectory();
  const { selection } = useShell();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // The Bot's chat itself (its home chat or a side chat; not its memory or edit pages): what the launcher counts as watching.
  const chatPath = selection.kind === "bot" ? botChatOfPath(pathname, selection.slug) : null;
  usePresenceReporter(chatPath?.slug ?? null, chatPath?.threadId ?? null);

  useEffect(() => {
    void startServiceWorker();
  }, []);

  // A notification click while the app is open: navigate in place (sw.ts checked the path).
  useEffect(
    () =>
      onWorkerOpen((path) => {
        void router.history.push(path);
        window.dispatchEvent(new Event("openbots:navigated"));
      }),
    [router],
  );

  // Bots that need you, in any of their chats (the launcher's badge counts the same way), and those
  // whose chat holds a handoff or an answer waiting for your tap (the ledger's).
  const shell = useShellState(directory.environmentId);
  const open = useOpenHandoffs();
  const count = useMemo(
    () => botsNeedingYou(directory.records, shell?.threads ?? NO_THREADS, open.status === "ready" ? botsWaitingOnOwner(open.records) : undefined),
    [directory.records, shell?.threads, open],
  );
  useEffect(() => applyBadge(count), [count]);

  // Once the worker runs: this browser's subscription, kept in step with the launcher's list.
  useEffect(() => {
    if (worker !== "on") return;
    const client = launcherControlClient();
    if (client === null) return;
    void client.notifications().then((result) => (result.ok ? syncDevicePush(result.value) : undefined));
  }, [worker]);

  useEffect(() => {
    if (!updateReady) return;
    // Stays until Reload or a swipe: a new build applies at the next cold start anyway.
    const id = toastManager.add({ title: "Update ready", timeout: 0, priority: "low", actionProps: { children: "Reload", onClick: () => void applyUpdate() } });
    return () => toastManager.close(id);
  }, [updateReady]);

  return null;
}
