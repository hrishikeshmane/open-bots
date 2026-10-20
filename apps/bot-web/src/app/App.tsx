import { RegistryContext } from "@effect/atom-react";
import { AnchoredToastProvider, ToastProvider } from "@open-bots/bot-ui/components/toast";
import { TooltipProvider } from "@open-bots/bot-ui/components/tooltip";
import { RouterProvider } from "@tanstack/react-router";

import { appAtomRegistry } from "../lib/atomRegistry";
import { router } from "./router";

export function App() {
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
