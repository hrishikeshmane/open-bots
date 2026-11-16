import { describe, expect, it } from "vite-plus/test";

import type { RemoteSetup, RemoteStatus, RemoteTurnOn } from "./devices.ts";
import { remoteSwitch, setupNeeds, TAILSCALE_DOWNLOAD } from "./remoteSwitch.ts";

const idle: RemoteTurnOn = { state: "idle", phase: null, startedAt: null, endedAt: null, error: null, warning: null };
const off: RemoteStatus = { state: "off", host: null, ports: null, owner: null, urls: null, verifiedAt: null, off: null, problem: null, devices: 0, turnOn: idle };
const ready: RemoteSetup = { ready: true, code: null, problem: null, host: "box.tail1234.ts.net", owner: "you@example.com", others: 0 };
const missing: RemoteSetup = { ready: false, code: "not_installed", problem: "Tailscale isn't installed on this computer.", host: null, owner: null, others: 0 };

describe("the remote access switch", () => {
  it("is on only when the launcher says on, whatever was tapped", () => {
    expect(remoteSwitch(off, ready).kind).toBe("off");
    expect(remoteSwitch({ ...off, turnOn: { ...idle, state: "running", phase: "serve" } }, ready)).toEqual({ kind: "turning-on", step: "Adding a private address in Tailscale…" });
    expect(remoteSwitch({ ...off, state: "pending" }, ready).kind).toBe("turning-on");
    const on = remoteSwitch({ ...off, state: "on", owner: "you@example.com", urls: { web: "https://box.tail1234.ts.net", server: "https://box.tail1234.ts.net", launcher: "https://box.tail1234.ts.net" }, turnOn: { ...idle, state: "done" } }, ready);
    expect(on).toEqual({ kind: "on", address: "https://box.tail1234.ts.net", owner: "you@example.com" });
    expect(remoteSwitch(null, ready).kind).toBe("checking");
    expect(remoteSwitch(off, null).kind).toBe("checking");
  });

  it("says what Tailscale still needs before it offers to turn on, with the fix", () => {
    const needs = remoteSwitch(off, missing);
    expect(needs.kind).toBe("needs");
    expect(needs.kind === "needs" && needs.fix).toEqual({ kind: "link", label: "Get Tailscale", href: TAILSCALE_DOWNLOAD });
    // A failed try with Tailscale not ready says what to fix, not the failure.
    expect(remoteSwitch({ ...off, turnOn: { ...idle, state: "failed", error: { message: "x", word: "TAILSCALE_PROBLEM" } } }, missing).kind).toBe("needs");
    expect(setupNeeds({ code: "no_https", problem: null }).fix).toMatchObject({ kind: "link", href: "https://login.tailscale.com/admin/dns" });
    expect(setupNeeds({ code: "serve_denied", problem: null }).fix).toEqual({ kind: "command", command: "sudo tailscale set --operator=$USER" });
    expect(setupNeeds({ code: "serve_unreadable", problem: "Tailscale didn't say what it serves." }).text).toBe("Tailscale didn't say what it serves.");
    for (const code of ["not_installed", "not_running", "logged_out", "no_magicdns", "no_https", "tagged", "no_owner", "serve_denied"] as const) {
      expect(setupNeeds({ code, problem: null }).text).not.toMatch(/\bt3\b|thread/i);
    }
  });

  it("a failed try says why and can be tried again; an older launcher keeps the command", () => {
    expect(remoteSwitch({ ...off, turnOn: { ...idle, state: "failed", error: { message: "port 443 is taken", word: "TAILSCALE_PROBLEM" } } }, ready)).toEqual({ kind: "failed", text: "It didn't turn on: port 443 is taken" });
    const { turnOn: _turnOn, ...older } = off;
    expect(remoteSwitch(older, ready).kind).toBe("command-only");
    expect(remoteSwitch(off, "missing").kind).toBe("command-only");
    expect(remoteSwitch({ ...off, off: { at: null, reason: "Funnel was turned on." } }, ready)).toEqual({ kind: "off", text: "Off: Funnel was turned on." });
  });
});
