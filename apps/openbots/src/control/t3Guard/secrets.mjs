// T3 guard group: Secrets (B-DESIGN §3 B4, slice S4 opens request_secret). The group interface
// is documented in index.mjs. Empty until S4: a tool not in TOOLS stays on the bots settings'
// deny list and never reaches check.

export const TOOLS = Object.freeze([]);

export function check() {
  return { deny: "Secrets are not open to Bots yet" };
}

export const VERIFY_CASES = Object.freeze([]);

export const SANDBOX_ALLOW_READ = Object.freeze([]);
