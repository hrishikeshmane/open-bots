/**
 * What Settings › Advanced says is wrong with apps, and an own icon's tile, which follows the
 * variant it shows (dark glyph on white, light glyph on a dark tile).
 */
import type { ExecutorStatus } from "@open-bots/bot-kit/control";
import { describe, expect, it } from "vite-plus/test";
import { appsProblems, ownIconTileClass } from "./parts";

describe("appsProblems (Settings › Advanced)", () => {
  const managed = (turnOn: NonNullable<ExecutorStatus["turnOn"]>): ExecutorStatus => ({ configured: true, mode: "managed", url: null, version: null, reachable: false, error: null, keyFile: null, dataDir: null, protection: null, sidecar: null, findings: [], problems: [], turnOn });

  it("says which program holds the apps' port, as it says why apps didn't start", () => {
    expect(appsProblems(managed({ state: "failed", error: "port 4312 on this computer is in use by another program (pid 4242, python3)", at: null, reason: "port" }))).toEqual(["Apps can't start: port 4312 on this computer is in use by another program (pid 4242, python3)."]);
    expect(appsProblems(managed({ state: "failed", error: null, at: null, reason: "port" }))).toEqual(["Apps can't start: another program on this computer is using their port."]);
    expect(appsProblems(managed({ state: "failed", error: "exited with code 1", at: null, reason: "start" }))).toEqual(["Apps didn't start: exited with code 1"]);
    expect(appsProblems({ ...managed({ state: "failed", error: "x", at: null, reason: "port" }), reachable: true })).toEqual([]);
  });
});

describe("ownIconTileClass", () => {
  it("puts a dark variant on T3's card tile, dark in light theme too", () => {
    const tile = ownIconTileClass({ url: "/v1/executor/icons/notion-dark.svg", theme: "dark" });
    expect(tile).toContain("bg-card");
    expect(tile).toContain("light:bg-neutral-900");
    expect(tile).not.toContain("bg-white");
    expect(tile).toContain("dark:ring-1 dark:ring-border-soft");
  });

  it("keeps a light or unthemed variant on white, in dark theme too", () => {
    for (const theme of ["light", null] as const) {
      const tile = ownIconTileClass({ url: "/v1/executor/icons/x.svg", theme });
      expect(tile).toContain("bg-white");
      expect(tile).not.toContain("bg-card");
      expect(tile).toContain("dark:ring-1 dark:ring-border-soft");
    }
  });
});
