/**
 * Duration tokens (packages/bot-ui/src/styles/theme.css `--duration-*`) read from JS.
 *
 * Never `parseFloat` one: the production CSS is minified, and the minifier rewrites a custom
 * property's time to its shortest spelling (`480ms` becomes `.48s`), so parseFloat reads 0.48 and
 * takes it for milliseconds. Dev builds keep `480ms`, which hid it (post-MVP QA 2, B1: every tap
 * on a phone was a long press).
 */

/** A CSS `<time>`: a number (`480`, `.48`, `0.48`, `4.8e2`) and its unit, `ms` or `s`, any case. */
const TIME = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(ms|s)$/i;

/**
 * A CSS time (`480ms`, `.48s`, `0.48s`, `1s`, with any surrounding whitespace) in milliseconds.
 * Empty, unitless (other than `0`), negative or anything else that isn't a time gives `fallback`.
 */
export function parseCssTime(value: string | null | undefined, fallback: number): number {
  const text = (value ?? "").trim();
  if (text === "0" || text === "+0" || text === "-0") return 0;
  const match = TIME.exec(text);
  if (match === null) return fallback;
  const ms = Number(match[1]) * (match[2]!.toLowerCase() === "s" ? 1000 : 1);
  return Number.isFinite(ms) && ms >= 0 ? ms : fallback;
}

/** What `getComputedStyle` gives; a test passes its own. */
export type CssPropertyReader = Pick<CSSStyleDeclaration, "getPropertyValue">;

/** A duration token on `:root` in milliseconds, or `fallback` when it is unset or isn't a time. */
export function readCssDuration(name: string, fallback: number, styles?: CssPropertyReader): number {
  const from = styles ?? (typeof document === "undefined" ? null : getComputedStyle(document.documentElement));
  return parseCssTime(from?.getPropertyValue(name), fallback);
}
