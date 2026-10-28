// One fresh server session for one CLI action (`openbots answer`, `openbots routines run`): read and
// operate, 5 minutes, the scripts' label, used through the adapter's `withRoutinesSession` and
// revoked as soon as the action settles, after a failure too, so an agent driving the CLI never
// holds a token. Nothing is minted when this install's server doesn't hold its port.
import { expandScopes, parseIssuedSession, SCRIPT_LABEL } from "./scriptToken.mjs";
import { wordOf } from "./statusWords.mjs";

export const OPERATE_TTL = "5m";

/** `withOperateSession(body)`. `t3Cli(args)` runs the pinned server's CLI (its stdout); `connect(options, body)` the adapter's. */
export function createOperateSession({ t3Cli, listener, url, connect, die }) {
  return async function withOperateSession(body) {
    const held = listener();
    if (held.supported && !held.ok) die(`${held.reason}: not this install's server; nothing was sent`, "NOT_THIS_INSTALL");
    const session = parseIssuedSession(t3Cli(["auth", "session", "issue", "--json", "--ttl", OPERATE_TTL, "--label", SCRIPT_LABEL, ...expandScopes(["operate"]).flatMap((scope) => ["--scope", scope])]));
    let failure = null;
    let result;
    try {
      result = await connect({ url, token: session.token }, body);
    } catch (error) {
      failure = error;
    }
    try {
      t3Cli(["auth", "session", "revoke", session.sessionId]);
    } catch {
      // it ends in 5 minutes anyway
    }
    if (failure !== null) die(failure?.message ?? String(failure), wordOf(failure, "SERVER_COMMAND_FAILED"));
    return result;
  };
}
