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
import { repliesAskYou } from "@open-bots/bot-kit/roster";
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
import { useChannels } from "../channels/store";
import { cachedPreview, usePreviewVersion } from "../roster/previews";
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
  // Held channel messages (each surface's, its bound Bot's) and a fresh hand-back in a home chat's
  // newest reply (the roster's previews) need you too: one rule, bot-kit status `needsYou`.
  const shell = useShellState(directory.environmentId);
  const open = useOpenHandoffs();
  const channels = useChannels(null);
  const previews = usePreviewVersion();
  const count = useMemo(() => {
    const held = new Map<string, number>();
    for (const view of channels.list?.surfaces ?? []) if (view.bot && !view.bot.gone && view.session.held > 0) held.set(view.bot.botId, (held.get(view.bot.botId) ?? 0) + view.session.held);
    const handBackAt = (slug: string): number | null => {
      const home = directory.records.find((record) => record.slug === slug)?.homeThread ?? null;
      const preview = home && directory.environmentId ? cachedPreview(directory.environmentId, home.id) : null;
      if (!home || !preview || preview.streaming || !repliesAskYou({ ...home, lastMessage: preview })) return null;
      const at = Date.parse(preview.at ?? "");
      return Number.isFinite(at) ? at : null;
    };
    return botsNeedingYou(directory.records, shell?.threads ?? NO_THREADS, open.status === "ready" ? botsWaitingOnOwner(open.records) : undefined, { held, handBackAt });
    // `previews`: a new preview may change a hand-back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directory.records, directory.environmentId, shell?.threads, open, channels.list, previews]);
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
