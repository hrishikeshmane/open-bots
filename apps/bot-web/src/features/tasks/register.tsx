import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { ListChecksIcon } from "lucide-react";

import { defineFeature } from "../../app/registry/types";
import { TasksNav } from "./TasksNav";

/**
 * Tasks (docs/design/tasks.md): one page of what waits on you, what is working and what finished
 * today, across every Bot and group chat. The sidebar's Tasks row (above the Bots), ⌥T or `g t`,
 * and the palette's first list reach it.
 */
export default defineFeature({
  id: "tasks",
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/tasks", component: lazyRouteComponent(() => import("./TasksPage"), "TasksPage") })],
  sidebar: [{ id: "tasks.nav", order: 60, slot: "main", component: TasksNav }],
  commands: [
    { id: "tasks.go", title: "Tasks", group: "Navigation", rest: 5, icon: <ListChecksIcon />, shortcut: "alt+t", keywords: ["waiting", "needs you", "working", "done today", "inbox", "todo"], run: ({ navigate }) => navigate("/tasks") },
    { id: "tasks.go-seq", title: "Tasks", group: "Navigation", shortcut: "g t", palette: false, run: ({ navigate }) => navigate("/tasks") },
  ],
});
