import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { isPhoneCredential } from "../../connection/control";
import { computerOnlyPage } from "../connection/LocalOnly";
import { SetupScreen } from "./SetupScreen";

/**
 * Setup (/welcome): one calm screen shown only while something keeps Bots from running (Connect
 * Claude, or the one other thing that blocks); after the first pairing it opens the first Bot's
 * chat when nothing does. The full checklist is Settings › Advanced › Diagnostics.
 */
export default defineFeature({
  id: "onboarding",
  // Set up is the computer's: a phone gets "Change this on your computer." (LocalOnly.tsx).
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/welcome", component: computerOnlyPage("Set up", SetupScreen) })],
  commands: [
    {
      id: "onboarding.setup",
      title: "Set up",
      group: "Setup",
      keywords: ["welcome", "first run", "setup", "login", "sign in", "wizard"],
      when: () => !isPhoneCredential(),
      run: ({ navigate }) => navigate("/welcome"),
    },
    {
      id: "onboarding.readiness",
      title: "Diagnostics: every check",
      group: "Setup",
      keywords: ["readiness", "checklist", "sandbox", "mcp", "provider", "ready", "diagnostics"],
      when: () => !isPhoneCredential(),
      run: ({ navigate }) => navigate("/settings#diagnostics"),
    },
  ],
});
