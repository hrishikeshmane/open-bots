/**
 * A Bot's bot.json. Through the server's file read on the computer; on a phone through the
 * launcher (`GET /v1/bots/:slug/spec`): a phone's server session has no `filesystem:read` (Fable
 * r1 change 3: with it, a stolen phone could read any file the server's user can), and the
 * launcher reads only a Bot folder's own regular bot.json. A missing file reads as "not found"
 * either way (MISSING_FILE).
 */
import type { EnvironmentId } from "@open-bots/t3-adapter";

import { t3 } from "../../connection/client";
import { isPhoneCredential, launcherControlClient } from "../../connection/control";
import { runCommand } from "../commands";

export type BotJsonRead = { readonly ok: true; readonly value: { readonly contents: string } } | { readonly ok: false; readonly error: string };

/** The Bot folder's slug: the last segment of its path. */
const slugOf = (workspaceRoot: string) => workspaceRoot.replace(/[/\\]+$/, "").split(/[/\\]/).at(-1) ?? "";

export async function readBotJson(input: { readonly environmentId: EnvironmentId; readonly workspaceRoot: string }): Promise<BotJsonRead> {
  if (isPhoneCredential()) {
    const client = launcherControlClient();
    if (client === null) return { ok: false, error: "no launcher" };
    const result = await client.botSpec(slugOf(input.workspaceRoot));
    return result.ok ? { ok: true, value: { contents: result.value.contents } } : { ok: false, error: result.status === 404 ? "not found: bot.json" : result.error };
  }
  return runCommand(t3.files.read, { environmentId: input.environmentId, workspaceRoot: input.workspaceRoot, path: "bot.json" });
}
