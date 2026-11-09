// The events worker's one way to an app: a READ tool through Executor, with the launcher's own key
// (control/executor.mjs `executorRequest`, the same path every app call takes). Before anything is
// sent, bot-kit `assertReadCall` checks the tool against the read's allowlist (list, search and
// get tools by exact name, no write word) and the catalog's kind (a query); anything else is
// refused here, in code. An answer that asks for an approval is refused too: a read never needs one.
// The Bot gets no grant from this: the poller holds the read scope.
import { executorRequest } from "../control/executor.mjs";
import { loadEventsKit } from "./kit.mjs";

/** The only Executor route the worker calls. */
export const TOOLS_CALL_ROUTE = "/v1/tools/call";

export class ReadFailed extends Error {
  constructor(message, code = "read_failed") {
    super(message);
    this.name = "ReadFailed";
    this.code = code;
  }
}

/**
 * Calls one read tool: `{ appId, read, tool, kind, input }` (kind: the catalog's). Resolves the
 * tool's value; throws bot-kit's ReadRefused for anything that isn't an allowed read, ReadFailed
 * when Executor or the app said no.
 */
export async function callReadTool(config, call, { request = executorRequest, kit = null } = {}) {
  const events = kit ?? (await loadEventsKit());
  events.assertReadCall({ read: call.read, tool: call.tool, kind: call.kind });
  if (config === null || (config.mode !== "managed" && config.mode !== "external")) throw new ReadFailed("Apps aren't running on this computer", "apps_off");
  if (typeof call.appId !== "string" || call.appId === "") throw new ReadFailed("no app to read from", "no_app");
  const answer = await request(config, "POST", TOOLS_CALL_ROUTE, { body: { app: call.appId, tool: call.tool, kind: "query", input: call.input ?? {} } });
  if (answer?.status === "approval-required") throw new events.ReadRefused({ message: `${call.tool} asked for an approval: a read never does` });
  if (answer?.status !== "completed") throw new ReadFailed(`${call.tool} answered ${JSON.stringify(answer?.status ?? null)}`);
  if (answer.toolError === true) throw new ReadFailed(`${call.tool} failed: ${JSON.stringify(answer.value ?? null).slice(0, 200)}`, "tool_error");
  return answer.value ?? null;
}
