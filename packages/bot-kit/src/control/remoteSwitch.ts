/**
 * Settings › Computer's remote access switch, as one state from what the launcher says
 * (`GET /v1/remote` with its `turnOn`, and `GET /v1/remote/setup`): the switch is on only when
 * remote access is on, never because it was tapped. Each state carries its plain words and the
 * one next step, so the row is never a dead end.
 */
import type { RemoteSetup, RemoteSetupCode, RemoteStatus, RemoteTurnOn } from "./devices.ts";

/** A link or a command that fixes what's missing. */
export type RemoteFix = { readonly kind: "link"; readonly label: string; readonly href: string } | { readonly kind: "command"; readonly command: string };

export type RemoteSwitch =
  | { readonly kind: "checking" }
  | { readonly kind: "on"; readonly address: string; readonly owner: string | null }
  | { readonly kind: "turning-on"; readonly step: string }
  /** Tailscale isn't ready: what's missing, and how to fix it. The switch waits. */
  | { readonly kind: "needs"; readonly code: RemoteSetupCode | null; readonly text: string; readonly fix: RemoteFix | null }
  | { readonly kind: "failed"; readonly text: string }
  | { readonly kind: "off"; readonly text: string }
  /** A launcher from before the switch could turn it on: the command still does. */
  | { readonly kind: "command-only"; readonly text: string };

export const TAILSCALE_DOWNLOAD = "https://tailscale.com/download";
export const TAILSCALE_DNS_SETTINGS = "https://login.tailscale.com/admin/dns";

/** What Tailscale still needs, in plain words, with its fix (pure). */
export function setupNeeds(setup: Pick<RemoteSetup, "code" | "problem">): { readonly text: string; readonly fix: RemoteFix | null } {
  switch (setup.code) {
    case "not_installed":
      return { text: "Remote access runs over Tailscale, privately, and it isn't on this computer yet. Install it, open it and sign in.", fix: { kind: "link", label: "Get Tailscale", href: TAILSCALE_DOWNLOAD } };
    case "not_running":
      return { text: "Tailscale is installed but not running. Open Tailscale on this computer.", fix: null };
    case "logged_out":
      return { text: "Tailscale isn't signed in on this computer. Open Tailscale and sign in.", fix: null };
    case "no_magicdns":
      return { text: "Turn on MagicDNS for your tailnet in Tailscale's admin console.", fix: { kind: "link", label: "Open DNS settings", href: TAILSCALE_DNS_SETTINGS } };
    case "no_https":
      return { text: "Turn on HTTPS certificates for your tailnet in Tailscale's admin console.", fix: { kind: "link", label: "Open DNS settings", href: TAILSCALE_DNS_SETTINGS } };
    case "tagged":
    case "no_owner":
      return { text: "Tailscale on this computer isn't signed in as you, so OpenBots can't tell your devices from anyone else's. Sign in to Tailscale as yourself.", fix: null };
    case "serve_denied":
      return { text: "Tailscale doesn't let OpenBots set up its address yet. Run this once on this computer:", fix: { kind: "command", command: "sudo tailscale set --operator=$USER" } };
    default:
      return { text: setup.problem ?? "Tailscale isn't ready for remote access.", fix: null };
  }
}

const STEPS: Record<NonNullable<RemoteTurnOn["phase"]>, string> = {
  tailscale: "Checking Tailscale…",
  serve: "Adding a private address in Tailscale…",
  check: "Checking the address through your tailnet. The first time can take a minute.",
};

/**
 * The switch's state (pure). `setup`: the read of GET /v1/remote/setup (null until it answers;
 * `missing`: a launcher without it).
 */
export function remoteSwitch(remote: RemoteStatus | null, setup: RemoteSetup | "missing" | null): RemoteSwitch {
  if (remote === null) return { kind: "checking" };
  if (remote.state === "on" && remote.urls !== null) return { kind: "on", address: remote.urls.web, owner: remote.owner };
  const turnOn = remote.turnOn;
  if (turnOn?.state === "running") return { kind: "turning-on", step: STEPS[turnOn.phase ?? "tailscale"] };
  if (remote.state === "pending") return { kind: "turning-on", step: STEPS.check };
  if (turnOn === undefined || setup === "missing") return { kind: "command-only", text: "Remote access runs over Tailscale. To turn it on, run this on this computer:" };
  if (setup === null) return { kind: "checking" };
  if (!setup.ready) return { kind: "needs", code: setup.code, ...setupNeeds(setup) };
  if (turnOn?.state === "failed" && turnOn.error !== null) return { kind: "failed", text: `It didn't turn on: ${turnOn.error.message}` };
  return { kind: "off", text: remote.off?.reason ? `Off: ${remote.off.reason}` : "Reach OpenBots from your phone, privately over Tailscale." };
}
