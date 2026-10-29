import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { hostedPage } from "../../app/shell/mainHost";
import { HomePage } from "./HomePage";

// The shell hosts Home (`mainHosts`), so it stays as it was under the Settings modal.
export default defineFeature({
  id: "home",
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/", component: hostedPage() })],
  mainHosts: [{ path: "/", component: HomePage }],
  commands: [
    { id: "home.go", title: "Go home", group: "Navigation", shortcut: "alt+h", run: ({ navigate }) => navigate("/") },
  ],
});
