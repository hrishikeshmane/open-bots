/**
 * Pairs with a server and saves the launcher key its link brought, as one step: until it is over,
 * nothing else goes to that server (serverPort.ts `whilePairing`), so no request with the sign-in it
 * replaces goes by the new key.
 *
 * One server at an address of this computer: another one saved there before goes, with its key and what
 * was kept of it. A yes about that port couldn't be told from the other's.
 */
import type { CommandResult, EnvironmentId, PairInput } from "@open-bots/t3-adapter";

import { runCommand } from "../lib/commands";
import { t3 } from "./client";
import { setLauncherControl, type LauncherControl } from "./control";
import { savedBeside, whilePairing } from "./serverPort";

export async function pairServer(input: PairInput, key: Pick<LauncherControl, "url" | "token" | "away"> | null): Promise<CommandResult<EnvironmentId>> {
  const result = await whilePairing(key, async () => {
    const paired = await runCommand(t3.servers.pair, input);
    if (key === null || !paired.ok) return paired;
    for (const other of savedBeside(paired.value)) {
      await runCommand(t3.servers.remove, other as EnvironmentId);
      setLauncherControl(other, null);
    }
    setLauncherControl(paired.value, key);
    return paired;
  });
  // What the new connection asked before its key was saved was refused.
  if (key !== null && result.ok) void runCommand(t3.servers.retry, result.value);
  return result;
}
