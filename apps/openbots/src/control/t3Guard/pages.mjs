// T3 guard group: Pages (B-DESIGN §3 B3, slice S3 opens html_render and html_preview). The group interface
// is documented in index.mjs. Empty until S3: a tool not in TOOLS stays on the bots settings'
// deny list and never reaches check.

export const TOOLS = Object.freeze([]);

export function check() {
  return { deny: "Pages are not open to Bots yet" };
}

export const VERIFY_CASES = Object.freeze([]);

export const SANDBOX_ALLOW_READ = Object.freeze([]);
