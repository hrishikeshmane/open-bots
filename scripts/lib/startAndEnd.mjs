// A page error as the QA scripts keep and print it: short ones whole, a long one by its start AND its
// end. A browser's refusal ends with why ("… has been blocked by CORS policy: No 'Access-Control-…"),
// after a URL that alone can be longer than the room, so a cut that keeps only the start loses it.

/** The room for one error. */
export const PAGE_ERROR_CHARS = 500;

/**
 * `text` in at most about `max` characters: whole when it fits, else its first and last halves with
 * how many were left out between them. An exception's stack is not its end: a long message keeps the
 * end of the MESSAGE, and a short one with a long stack keeps its start, as many lines as fit.
 */
export function startAndEnd(text, max = PAGE_ERROR_CHARS) {
  const whole = String(text ?? "");
  if (whole.length <= max) return whole;
  const stack = whole.search(/\n\s+at /);
  const message = stack === -1 ? whole : whole.slice(0, stack);
  if (message.length <= max) return whole.slice(0, max);
  const half = Math.floor(max / 2);
  return `${message.slice(0, half)} …(${message.length - 2 * half} more)… ${message.slice(-half)}`;
}
