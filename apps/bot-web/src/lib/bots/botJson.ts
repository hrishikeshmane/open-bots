/**
 * A Bot's bot.json. Through the server's file read on the computer; on a phone through the
 * launcher (`GET /v1/bots/:slug/spec`): a phone's server session has no `filesystem:read` (Fable
 * r1 change 3: with it, a stolen phone could read any file the server's user can), and the
 * launcher reads only a Bot folder's own regular bot.json.
 *
 * What a read found is one of three facts, never two at once (qa-fresh L-01): the text, a folder
 * with no bot.json (`none`: the server said so), or a read that didn't get an answer (`failed`:
 * not connected yet, offline, an error). Only `none` may ever read as "no such Bot".
 */
import type { EnvironmentId } from "@open-bots/t3-adapter";

import { t3 } from "../../connection/client";
import { isPhoneCredential, launcherControlClient } from "../../connection/control";
import { appAtomRegistry } from "../atomRegistry";
import { runCommand } from "../commands";

export type BotJsonRead = { readonly ok: true; readonly value: { readonly contents: string } } | { readonly ok: false; readonly error: string };

/** What one read of a folder's bot.json found. */
export type BotJsonOutcome = { readonly kind: "found"; readonly contents: string } | { readonly kind: "none" } | { readonly kind: "failed"; readonly error: string };

/** T3's (and the launcher's) error for a file that isn't there: the one failure that is an answer. */
export const MISSING_FILE = /not found|no such file|enoent|does not exist/i;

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

/** A read's result as what it found. */
export function botJsonOutcome(result: BotJsonRead): BotJsonOutcome {
  if (result.ok) return { kind: "found", contents: result.value.contents };
  return MISSING_FILE.test(result.error) ? { kind: "none" } : { kind: "failed", error: result.error };
}

/**
 * Whether a read of this server's files can get an answer now: through the server, only once its
 * connection is up (a read before that fails at once, "… is not connected", and asks nothing); a
 * phone reads through the launcher, which needs no server connection.
 */
export function botJsonReadable(environmentId: EnvironmentId): boolean {
  return isPhoneCredential() || appAtomRegistry.get(t3.servers.connectionAtom(environmentId))?.ready === true;
}
