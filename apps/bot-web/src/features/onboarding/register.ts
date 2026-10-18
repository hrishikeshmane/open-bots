import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { isPhoneCredential } from "../../connection/control";
import { computerOnlyPage } from "../connection/LocalOnly";
import { ReadinessPage } from "./ReadinessPage";

/**
 * First-run readiness (/welcome): server, providers, the bots instance, sandbox, MCP policy,
 * then "Create your first Bot" (F2's /bots/new). Shown after the first pairing; skippable.
 */
export default defineFeature({
  id: "onboarding",
  // Set up is the computer's: a phone gets "Change this on your computer." (LocalOnly.tsx).
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/welcome", component: computerOnlyPage("Set up", ReadinessPage) })],
  commands: [
    {
      id: "onboarding.readiness",
      title: "Readiness checklist",
      group: "Setup",
      keywords: ["welcome", "first run", "setup", "login", "sandbox", "mcp", "provider", "ready"],
      when: () => !isPhoneCredential(),
      run: ({ navigate }) => navigate("/welcome"),
    },
  ],
});
