/**
 * The installable app's overlay (registry `overlays`, mounted once in the shell): starts or removes
 * the service worker as the launcher says (`~/lib/pwa`), shows "Update ready · Reload" while a new
 * build waits (a toast that stays, in the app's toast lane: above a chat's composer, clear of the
 * phone's home bar), opens what a notification asks for when the worker focuses this window, keeps the
 * count of Bots that need you (the Tasks page's `botsWaiting`) on the title (before the page's name), favicon and app badge, and re-registers this browser's Web Push
 * subscription when the launcher's key or the browser's endpoint changed (`~/lib/webpush`), and
 * tells the launcher which Bot's chat this tab shows (`~/lib/presence`: no push while you watch it).
 */
import { toastManager } from "@open-bots/bot-ui/components/toast";
import { useEffect, useMemo } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";

import { launcherControlClient } from "../../connection/control";
import { botName, useBotDirectory } from "../../lib/bots";
import { usePresenceReporter } from "../../lib/presence";
import { useRooms } from "../../lib/rooms";
import { applyUpdate, onWorkerOpen, startServiceWorker, useServiceWorkerState, useUpdateReady } from "../../lib/pwa";
import { syncDevicePush } from "../../lib/webpush";
import { useTasks } from "../tasks/useTasks";
import { applyBadge, pageTitle } from "./badge";
import { useWatchedChat } from "./watchedChat";

export function PwaOverlay() {
  const router = useRouter();
  const updateReady = useUpdateReady();
  const worker = useServiceWorkerState();
  const directory = useBotDirectory();
  // The chat on screen, under the Settings modal too (./watchedChat): what the launcher counts as watching.
  const chatPath = useWatchedChat();
  usePresenceReporter(chatPath?.slug ?? null, chatPath?.threadId ?? null);

  useEffect(() => {
    void startServiceWorker();
  }, []);

  // A notification click while the app is open: navigate in place (sw.ts checked the path).
  useEffect(
    () =>
      onWorkerOpen((path) => {
        void router.history.push(path);
        // After the address changes: TanStack's history writes it in a microtask, so a listener
        // reading `location.search` at once (a card link's `?card=`) would still see the old one.
        window.setTimeout(() => window.dispatchEvent(new Event("openbots:navigated")), 0);
      }),
    [router],
  );

  // The Bots that need you (bot-kit tasks `buildTasks` `botsWaiting`, from the Tasks page's own rows,
  // by status needsYou's rule): the number the launcher puts on a push ("3 Bots need you") and on the
  // app's icon, so the badge means one thing whether the app is open or not. The page and the
  // sidebar's Tasks row show their own count, the rows.
  const count = useTasks().botsWaiting;
  // The page the tab names (QA Q-14), the count before it.
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const rooms = useRooms().rooms;
  const page = useMemo(
    () => pageTitle(pathname, { bot: (slug) => botName(directory.records.find((record) => record.slug === slug) ?? null, slug), room: (slug) => rooms.find((room) => room.slug === slug)?.name ?? null }),
    [pathname, directory.records, rooms],
  );
  useEffect(() => applyBadge(count, page), [count, page]);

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
