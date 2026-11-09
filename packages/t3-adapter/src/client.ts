/**
 * One adapter instance for an app: the runtime plus every area. bot-web
 * creates exactly one (`~/connection/client.ts`) so all features share the
 * same subscriptions.
 */
import { makeAccess } from "./access.ts";
import { makeAttachments } from "./attachments.ts";
import { makeBots, type BotsOptions } from "./bots.ts";
import { makeComputer } from "./computer.ts";
import { makeFiles } from "./files.ts";
import { makeRoutines } from "./routines.ts";
import { makeSearch } from "./search.ts";
import { makeT3Runtime, type T3Host } from "./runtime.ts";
import { makeServers } from "./servers.ts";
import { makeShell } from "./shell.ts";
import { makeThread, type EditCheck } from "./thread.ts";
import type { CodexApprovalCheck } from "./codexBots.ts";
import { makeUsage } from "./usage.ts";
import { makeVoice } from "./voice.ts";

export interface T3ClientOptions {
  readonly bots?: BotsOptions;
  /** What a codex-bots approval would do (the launcher's approval check); without it none is approved. */
  readonly codexApprovalCheck?: CodexApprovalCheck;
  /** May a Claude Bot's session edit grant allow these files (the launcher's edit check)? Without it no grant starts. */
  readonly editCheck?: EditCheck;
}

export function makeT3Client(host: T3Host, options: T3ClientOptions = {}) {
  const runtime = makeT3Runtime(host);
  const servers = makeServers(runtime);
  const shell = makeShell(runtime);
  return {
    servers,
    shell,
    thread: makeThread(runtime, shell, {
      ...(options.bots?.allowAnyProvider === undefined ? {} : { devBotProvider: options.bots.allowAnyProvider }),
      ...(options.codexApprovalCheck === undefined ? {} : { codexApprovalCheck: options.codexApprovalCheck }),
      ...(options.editCheck === undefined ? {} : { editCheck: options.editCheck }),
    }),
    files: makeFiles(runtime),
    attachments: makeAttachments(runtime),
    routines: makeRoutines(runtime),
    search: makeSearch(runtime),
    bots: makeBots(runtime, servers, options.bots),
    usage: makeUsage(runtime),
    computer: makeComputer(runtime),
    access: makeAccess(runtime),
    voice: makeVoice(runtime),
  };
}

export type T3Client = ReturnType<typeof makeT3Client>;
export type { BotsOptions };
