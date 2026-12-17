import { RegistryContext } from "@effect/atom-react";
import { AnchoredToastProvider, ToastProvider } from "@open-bots/bot-ui/components/toast";
import { TooltipProvider } from "@open-bots/bot-ui/components/tooltip";
import { RouterProvider, type AnyRoute } from "@tanstack/react-router";
import { useEffect } from "react";

import { watchKeptData } from "../connection/keptDataGuard";
import { afterChatPreload } from "../features/details/lazyPanel";
import { appAtomRegistry } from "../lib/atomRegistry";
import { router } from "./router";

export function App() {
  // Settings opens often and its page is its own chunk: the chunk loads while the app is idle, so the
  // first open never fetches and evaluates it under the click (a 77 ms task in the production build).
  // At the moment the Bot panel's code is fetched (features/details/lazyPanel `afterChatPreload`:
  // once a chat is in, else a while after the shell first draws), never before: at the app's first
  // idle moment it landed before a chat could be typed in on 2 of 3 cold loads.
  // Only the chunk: `preloadRoute` also parks a match in the router's cache, which the next
  // navigation empties while the chunk is still on its way, and the preload then reads a match that
  // is gone (a TypeError in the console on every page load).
  useEffect(
    () =>
      afterChatPreload(() => {
        const route = (router.routesByPath as Record<string, AnyRoute | undefined>)["/settings"];
        if (route !== undefined) void Promise.resolve(router.loadRouteChunk(route)).catch(() => undefined);
      }),
    [],
  );
  // A server that signs this browser out deletes what the browser kept of it, on any screen.
  useEffect(() => watchKeptData(), []);
  return (
    <RegistryContext.Provider value={appAtomRegistry}>
      <TooltipProvider>
        {/* T3's toasts, mounted as its routes/__root.tsx does: top-right (a phone: across the top), under the chat's pill. */}
        <ToastProvider>
          <AnchoredToastProvider>
            <RouterProvider router={router} />
          </AnchoredToastProvider>
        </ToastProvider>
      </TooltipProvider>
    </RegistryContext.Provider>
  );
}
