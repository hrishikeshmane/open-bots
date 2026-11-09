import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { useMemo } from "react";

import { defineFeature, type Command } from "../../app/registry/types";
import { useShell } from "../../app/shell/ShellContext";
import { RosterAvatar } from "../roster/parts";
import { fixtureRoster, parseMode } from "./fixtures";

const NONE: ReadonlyArray<Command> = [];

/**
 * On `/dev/worst-case` only: the page's Bots in the real palette, shaped as the roster's jump
 * entries. The dataset is read from the address as the palette opens (its list mounts then).
 */
function useWorstCaseCommands(): ReadonlyArray<Command> {
  const mode = useShell().pathname === "/dev/worst-case" ? parseMode(new URLSearchParams(window.location.search).get("data")) : null;
  return useMemo(
    () =>
      mode === null
        ? NONE
        : fixtureRoster(mode).view.order.map((row) => ({
            id: row.slug,
            title: row.name,
            ...(row.statusLine ? { description: row.statusLine } : {}),
            keywords: ["worst", row.slug],
            icon: <RosterAvatar badge="list" row={row} size={28} />,
            run: () => {},
          })),
    [mode],
  );
}

/**
 * Dev builds only: `/dev/worst-case`, every surface over worst-case data behind a Demo / Worst case
 * switch (break-ui; scripts/qa/worst-case-e2e.ts screenshots it).
 */
export default defineFeature({
  id: "worst-case",
  routes: ({ shell }) =>
    import.meta.env.DEV ? [createRoute({ getParentRoute: () => shell, path: "/dev/worst-case", component: lazyRouteComponent(() => import("./WorstCasePage"), "WorstCasePage") })] : [],
  paletteSources: import.meta.env.DEV ? [{ id: "worst-case.rows", group: "Worst case", placement: "top", useCommands: useWorstCaseCommands }] : [],
});
