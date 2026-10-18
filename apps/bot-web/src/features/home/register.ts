import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { HomePage } from "./HomePage";

export default defineFeature({
  id: "home",
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/", component: HomePage })],
  commands: [
    { id: "home.go", title: "Go home", group: "Navigation", shortcut: "alt+h", run: ({ navigate }) => navigate("/") },
  ],
});
