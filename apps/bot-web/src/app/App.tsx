import { RegistryContext } from "@effect/atom-react";
import { AnchoredToastProvider, ToastProvider } from "@open-bots/bot-ui/components/toast";
import { TooltipProvider } from "@open-bots/bot-ui/components/tooltip";
import { RouterProvider, type AnyRoute } from "@tanstack/react-router";
import { useEffect } from "react";

import { watchKeptData } from "../connection/keptDataGuard";
import { appAtomRegistry } from "../lib/atomRegistry";
import { router } from "./router";

export function App() {
  // Settings opens often and its page is its own chunk: the chunk loads while the app is idle, so the
  // first open never fetches and evaluates it under the click (a 77 ms task in the production build).
  // Only the chunk: `preloadRoute` also parks a match in the router's cache, which the next
  // navigation empties while the chunk is still on its way, and the preload then reads a match that
  // is gone (a TypeError in the console on every page load).
  useEffect(() => {
    const preload = () => {
      const route = (router.routesByPath as Record<string, AnyRoute | undefined>)["/settings"];
      if (route !== undefined) void Promise.resolve(router.loadRouteChunk(route)).catch(() => undefined);
    };
    if (typeof window.requestIdleCallback !== "function") {
      const timer = window.setTimeout(preload, 2000);
      return () => window.clearTimeout(timer);
    }
    const idle = window.requestIdleCallback(preload, { timeout: 5000 });
    return () => window.cancelIdleCallback(idle);
  }, []);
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
