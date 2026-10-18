import { runT3Command, type CommandResult, type T3Command } from "@open-bots/t3-adapter";

import { appAtomRegistry } from "./atomRegistry";

export { describeError } from "@open-bots/t3-adapter";

/**
 * Runs an adapter command (`t3.servers.pair`, `t3.files.write`, …) and
 * resolves to `{ ok: true, value }` or `{ ok: false, error }` with a readable
 * message. Use this from event handlers.
 */
export function runCommand<I, A>(command: T3Command<I, A>, input: I): Promise<CommandResult<A>> {
  return runT3Command(appAtomRegistry, command, input);
}
