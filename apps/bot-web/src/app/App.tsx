import { RegistryContext } from "@effect/atom-react";
import { AnchoredToastProvider, ToastProvider } from "@open-bots/bot-ui/components/toast";
import { TooltipProvider } from "@open-bots/bot-ui/components/tooltip";
import { RouterProvider } from "@tanstack/react-router";
import { useEffect } from "react";

import { appAtomRegistry } from "../lib/atomRegistry";
import { router } from "./router";

export function App() {
  // Settings opens often and its page is its own chunk: it loads while the app is idle, so the first
  // open never evaluates it under the click (a 77 ms task in the production build).
  useEffect(() => {
    const preload = () => void router.preloadRoute({ to: "/settings" }).catch(() => undefined);
    if (typeof window.requestIdleCallback !== "function") {
      const timer = window.setTimeout(preload, 2000);
      return () => window.clearTimeout(timer);
    }
    const idle = window.requestIdleCallback(preload, { timeout: 5000 });
    return () => window.cancelIdleCallback(idle);
  }, []);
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
