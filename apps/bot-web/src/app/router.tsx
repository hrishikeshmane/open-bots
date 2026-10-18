import { createRootRoute, createRoute, createRouter, Outlet, type AnyRoute } from "@tanstack/react-router";

import { registry } from "../features";
import { assertUniqueRoutePaths } from "./registry/collect";
import { AppShell } from "./shell/AppShell";
import { NotFound } from "./shell/NotFound";

/**
 * Routes are code-based and contributed by features (features/<f>/register.ts
 * `routes`). There is no central route file to edit. Each feature parents its
 * routes on `shell` (inside the 3-pane frame) or `root` (full-screen pages).
 */
export const rootRoute = createRootRoute({ component: Outlet, notFoundComponent: NotFound });

export const shellRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "shell",
  component: AppShell,
});

export function buildRouteTree() {
  const context = { root: rootRoute as AnyRoute, shell: shellRoute as AnyRoute };
  const shellChildren: Array<AnyRoute> = [];
  const rootChildren: Array<AnyRoute> = [];
  const claimed: Array<{ feature: string; path: string }> = [];
  for (const feature of registry.features) {
    for (const route of feature.routes?.(context) ?? []) {
      const options = route.options as { getParentRoute?: () => unknown; path?: string } | undefined;
      if (options?.path) claimed.push({ feature: feature.id, path: options.path });
      if (options?.getParentRoute?.() === rootRoute) rootChildren.push(route);
      else shellChildren.push(route);
    }
  }
  assertUniqueRoutePaths(claimed);
  return rootRoute.addChildren([shellRoute.addChildren(shellChildren), ...rootChildren]);
}

export const router = createRouter({
  routeTree: buildRouteTree(),
  defaultPreload: "intent",
  scrollRestoration: true,
});
