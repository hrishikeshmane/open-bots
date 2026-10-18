import { RegistryContext } from "@effect/atom-react";
import { TooltipProvider } from "@open-bots/bot-ui/components/tooltip";
import { RouterProvider } from "@tanstack/react-router";

import { appAtomRegistry } from "../lib/atomRegistry";
import { router } from "./router";

export function App() {
  return (
    <RegistryContext.Provider value={appAtomRegistry}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </RegistryContext.Provider>
  );
}
