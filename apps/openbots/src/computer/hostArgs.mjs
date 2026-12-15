// The host's refusal and its checks of a tool call's arguments (T3's shapes for the preview tools):
// what host.mjs throws before a call reaches the browser. Pure; no state.

export const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TIMEOUT_MS = 60_000;

/** A refusal the socket answers as `{ ok: false, error: { code, message } }`. */
export class HostError extends Error {
  constructor(code, message, { status } = {}) {
    super(message);
    this.code = code;
    if (status) this.status = status;
  }
}
export const badArgs = (message) => new HostError("bad_args", message);

// ---------------------------------------------------------------- argument checks (T3's shapes)

export const isText = (value) => typeof value === "string" && value.trim() !== "";
export const finite = (value) => typeof value === "number" && Number.isFinite(value);

export function timeoutOf(args) {
  if (args.timeoutMs === undefined) return DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(args.timeoutMs) || args.timeoutMs <= 0 || args.timeoutMs > MAX_TIMEOUT_MS) throw badArgs("timeoutMs must be a whole number of milliseconds, at most 60000.");
  return args.timeoutMs;
}

export function oneOptionalTarget(args) {
  for (const key of ["locator", "selector"]) if (args[key] !== undefined && !isText(args[key])) throw badArgs(`${key} must be a non-empty string.`);
  if (args.locator !== undefined && args.selector !== undefined) throw badArgs("Provide at most one of selector or locator.");
}

/** Click and hover: exactly one of locator, selector, or the x/y pair (T3's singlePointerTarget). */
export function pointerTarget(args) {
  oneOptionalTarget(args);
  const hasX = args.x !== undefined;
  const hasY = args.y !== undefined;
  if (hasX !== hasY) throw badArgs("Coordinates require both x and y.");
  if (hasX && (!finite(args.x) || !finite(args.y))) throw badArgs("x and y must be numbers.");
  const modes = Number(args.locator !== undefined) + Number(args.selector !== undefined) + Number(hasX);
  if (modes !== 1) throw badArgs("Provide exactly one target.");
}
