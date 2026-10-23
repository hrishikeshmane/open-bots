/**
 * The two Slack app manifests OpenBots ships, fixed from day one (docs/hld/channels.md §2.1, the
 * locked-down guide docs/guide/channels-slack-locked-down.md): in an approval-gated workspace a
 * scope added later means asking again. Both use Socket Mode (an outbound connection, no request
 * URL) and token rotation off. Deliberately absent from both: `users:read` (OpenBots never looks
 * up a name), `assistant:write` (Slack's AI pane), `chat:write.customize`, admin and search
 * scopes; the locked-down one also leaves out every channel scope and slash commands. Pure.
 */
import type { SlackProfile } from "./session.ts";

export const LOCKED_DOWN_SCOPES: ReadonlyArray<string> = ["chat:write", "im:history", "im:read", "im:write", "reactions:write", "files:read", "files:write"];
export const FULL_EXTRA_SCOPES: ReadonlyArray<string> = ["app_mentions:read", "channels:history", "commands"];
/** Scopes no OpenBots manifest asks for (high-review tiers in gated workspaces, or never needed). */
export const NEVER_SCOPES: ReadonlyArray<string> = ["users:read", "users:read.email", "assistant:write", "chat:write.customize", "search:read", "admin", "channels:read", "groups:history", "mpim:history"];

export const PROFILE_LABELS: Readonly<Record<SlackProfile, string>> = Object.freeze({ "locked-down": "Workspace-approved, DM only", full: "Full" });

/** The app's display name as Slack takes it (35 characters, no line breaks), "My Bot" when empty. */
export function manifestName(name: string | null | undefined): string {
  const clean = String(name ?? "").replace(/[\u0000-\u001f\u007f]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 35);
  return clean === "" ? "My Bot" : clean;
}

/** The manifest for `profile`, named `name` (the bound Bot's). */
export function slackManifest(profile: SlackProfile, name?: string | null): Record<string, unknown> {
  const display = manifestName(name);
  const full = profile === "full";
  return {
    display_information: { name: display, description: full ? "My OpenBots assistant" : "My OpenBots assistant (DM only)" },
    features: {
      app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      bot_user: { display_name: display, always_online: true },
    },
    oauth_config: { scopes: { bot: full ? [...LOCKED_DOWN_SCOPES, ...FULL_EXTRA_SCOPES] : [...LOCKED_DOWN_SCOPES] } },
    settings: {
      event_subscriptions: { bot_events: full ? ["message.im", "app_mention", "message.channels"] : ["message.im"] },
      interactivity: { is_enabled: false },
      org_deploy_enabled: false,
      socket_mode_enabled: true,
      token_rotation_enabled: false,
    },
  };
}

/** Slack's one-click "create from a manifest" link. */
export function createAppUrl(manifest: Record<string, unknown>): string {
  return `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(manifest))}`;
}

/** Why each scope of the locked-down profile (the guide's table, for the connect sheet). */
export const SCOPE_REASONS: ReadonlyArray<readonly [scope: string, why: string]> = [
  ["chat:write", "post the Bot's replies in your DM"],
  ["im:history", "read the messages you send the Bot, and catch up on ones sent while your computer was asleep"],
  ["im:read", "find the DM between you and the app"],
  ["im:write", "open that DM to send a notification before you've written first"],
  ["reactions:write", "the ⏳ reaction that says \"working on it\""],
  ["files:read", "receive files you attach (saved to the Bot's inbox/)"],
  ["files:write", "asked for now so a later version can send you files without a new approval; OpenBots doesn't send files yet"],
];

/** The steps at Slack after a Disconnect (OpenBots can revoke the bot token, not the app-level one). */
export const SLACK_REVOKE_STEPS: ReadonlyArray<string> = [
  "Slack: Basic Information › App-Level Tokens › Revoke the app-level token.",
  "Slack: OAuth & Permissions › Revoke tokens (or remove the app from the workspace).",
];
