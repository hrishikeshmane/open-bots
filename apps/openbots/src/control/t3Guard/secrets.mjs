// T3 guard group: Secrets (B-DESIGN §3 B4). The group interface is documented in index.mjs.
//
// request_secret stays closed (TOOLS is empty), so `check` below never runs; every secret lives
// in Executor. T3 writes a
// `delivery: "file"` answer to `<T3 secretsDir>/files/<32 hex>` (SecretRequests.saveToFile, pin
// a9e709f), a dir every thread of every Bot shares for 24 hours. A sandbox read re-allow there
// lets one Bot read another Bot's delivered keys. Measured on Claude 2.1.302, macOS:
//   - allowRead `<files>` re-allows the dir inside the secrets denyRead: `ls` lists every Bot's
//     files and `cat` reads each one;
//   - allowRead `<files>/*` hides the listing, but any file whose name is known still reads;
//   - the secret store's own `*.bin` files stay unreadable either way.
// Either way another Bot's file is in reach. Opening this tool needs a per-Bot delivery dir first,
// then TOOLS = ["request_secret"] and SANDBOX_ALLOW_READ for that dir.

export const TOOLS = Object.freeze([]);

/** Where a Bot's secret card may come from: its owner's own chat, live. */
const OWNER_ONLY = "a secret card needs the owner in this chat";

export function check(call, ctx) {
  if (call.tool !== "request_secret") return { deny: `${call.tool} is not a secrets tool` };
  const input = call.input;
  if (input.delivery !== "file") return { deny: 'request_secret: ask with delivery: "file" (a secretRef has no use in a Bot)' };
  if (Object.hasOwn(input, "value")) return { deny: "request_secret: ask the owner with a card instead of passing value" };
  if (ctx.origin !== "owner") return { deny: `request_secret: ${OWNER_ONLY}` };
  if (ctx.subagent || ctx.nativeAgent) return { deny: `request_secret: ${OWNER_ONLY}, not a helper's` };
  return { action: "secret-card" };
}

export const VERIFY_CASES = Object.freeze([]);

export const SANDBOX_ALLOW_READ = Object.freeze([]);
