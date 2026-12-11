/**
 * Paced streaming: how much of a streaming reply to show now, so uneven chunks from the provider
 * (T3 delivers text a paragraph at a time, up to 400 ms apart) read as steady typing.
 *
 *   startReveal   the pacing state for a reply that mounts; `fromStart` for one arriving live
 *   stepReveal    the next state at time `now`: one step at most every `stepMs` (`longStepMs` past
 *                 `longAfter` characters), at the backlog's catch-up rate (it clears in
 *                 `catchUpMs`) but never under `floorCps`, ending on a word, never inside an open
 *                 link, a fence line or a line of bare block marks; once the stream is done, all of it
 *   revealedText  the Markdown to render for a state: the shown prefix with its open emphasis and
 *                 inline code closed, so half a `**` never shows as literal stars
 *
 * Pure: the caller owns the clock and the frames.
 */

export interface RevealPace {
  readonly stepMs: number;
  readonly longStepMs: number;
  /** Characters after which a step takes `longStepMs` (a long reply re-renders more per step). */
  readonly longAfter: number;
  readonly floorCps: number;
  readonly catchUpMs: number;
}

/** The defaults; bot-web reads the durations from theme.css (`--duration-stream-*`). */
export const REVEAL_PACE: RevealPace = { stepMs: 48, longStepMs: 144, longAfter: 1_500, floorCps: 70, catchUpMs: 700 };

export interface Reveal {
  /** Characters of the text shown. */
  readonly shown: number;
  /** When the last step was taken (the caller's clock, ms). */
  readonly at: number;
  /** Characters a second, set when the text last grew. */
  readonly rate: number;
  /** The text length the rate was set for. */
  readonly target: number;
}

export function startReveal(text: string, now: number, fromStart: boolean, pace: RevealPace = REVEAL_PACE): Reveal {
  const shown = fromStart ? 0 : text.length;
  return { shown, at: now - pace.stepMs, rate: catchUpRate(text.length - shown, pace), target: text.length };
}

const catchUpRate = (backlog: number, pace: RevealPace) => Math.max(pace.floorCps, (backlog * 1_000) / pace.catchUpMs);

const SPACE = /\s/;
/** A word ends at `index`: whitespace there, a word before it. */
const wordEndsAt = (text: string, index: number) => index > 0 && index < text.length && SPACE.test(text[index]!) && !SPACE.test(text[index - 1]!);

export function stepReveal(text: string, state: Reveal, now: number, done: boolean, pace: RevealPace = REVEAL_PACE): Reveal {
  if (done) return state.shown === text.length ? state : { shown: text.length, at: now, rate: state.rate, target: text.length };
  // A shorter text (a reply edited, a block taken out): start over from what still fits.
  const shown = Math.min(state.shown, text.length);
  const grew = text.length !== state.target;
  const rate = grew ? catchUpRate(text.length - shown, pace) : state.rate;
  const next = grew || shown !== state.shown ? { ...state, shown, rate, target: text.length } : state;
  const interval = text.length > pace.longAfter ? pace.longStepMs : pace.stepMs;
  const elapsed = now - state.at;
  if (elapsed < interval) return next;
  // After a pause (caught up, or a tab in the background) a step is never worth more than two.
  const goal = shown + Math.max(1, (rate * Math.min(elapsed, 2 * interval)) / 1_000);
  const cut = safeCut(text, shown, goal);
  return cut === null ? next : { shown: cut, at: now, rate, target: text.length };
}

/**
 * The furthest safe word end after `shown` and at most `goal`; else the first one past `goal` (a
 * long word shows whole, never in halves); null while none has arrived yet.
 */
function safeCut(text: string, shown: number, goal: number): number | null {
  const scan = scanMarks(text);
  let best: number | null = null;
  for (let index = shown + 1; index < text.length; index += 1) {
    if (!wordEndsAt(text, index) || !scan.safeAt(index)) continue;
    if (index <= goal) best = index;
    else return best ?? index;
  }
  return best;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
/** A line that is only block marks so far: `##`, `>`, `-`, `1.`, a table's `|`, nested (`> -`). */
const BARE_MARKS = /^\s*(?:(?:#{1,6}|>|[-*+|]|\d{1,9}[.)])\s*)+$/;
const TABLE_ROW = /^\s*\|/;

interface MarkScan {
  /** Whether the text may be cut just before `index`. */
  readonly safeAt: (index: number) => boolean;
}

/**
 * One pass over the text: where links open and close (outside code), and each line's start, so
 * `safeAt` answers per cut without scanning the prefix again.
 */
function scanMarks(text: string): MarkScan {
  // Per character: 1 inside an open `[label` or `](destination` on its line, 0 elsewhere.
  const inLink = new Uint8Array(text.length + 1);
  const lines: Array<{ readonly start: number; readonly end: number; readonly fence: boolean; readonly code: boolean }> = [];
  let fenced: string | null = null;
  let start = 0;
  while (start <= text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline;
    const line = text.slice(start, end);
    const fence = FENCE.exec(line);
    const isFence = fence !== null && (fenced === null || fence[1]!.startsWith(fenced));
    lines.push({ start, end, fence: isFence, code: fenced !== null && !isFence });
    if (isFence) fenced = fenced === null ? fence[1]!.slice(0, 3) : null;
    else if (fenced === null) markLinks(text, start, end, inLink);
    if (newline === -1) break;
    start = newline + 1;
  }
  const lineAt = (index: number) => {
    let low = 0;
    let high = lines.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (lines[middle]!.start <= index) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  return {
    safeAt: (index) => {
      if (inLink[index] === 1) return false;
      const number = lineAt(index);
      const line = lines[number]!;
      if (line.fence) return false;
      if (line.code) return true;
      const before = text.slice(line.start, index);
      if (BARE_MARKS.test(before)) return false;
      // A table shows from its first body row: its header alone reads as a line of pipes.
      if (TABLE_ROW.test(before)) {
        const lineText = (at: number) => (at < 0 ? "" : text.slice(lines[at]!.start, lines[at]!.end));
        if (!TABLE_ROW.test(lineText(number - 1)) || !TABLE_ROW.test(lineText(number - 2))) return false;
      }
      return true;
    },
  };
}

/** Marks the open stretches of links on one line (`[label` until `]`, `](dest` until `)`), outside inline code. */
function markLinks(text: string, from: number, to: number, inLink: Uint8Array) {
  let open = -1;
  let destination = false;
  let depth = 0;
  for (let index = from; index < to; index += 1) {
    const char = text[index]!;
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (char === "`" && !destination) {
      const run = runLength(text, index, "`");
      const close = text.indexOf("`".repeat(run), index + run);
      if (close !== -1 && close < to) {
        index = close + run - 1;
        continue;
      }
    }
    if (destination) {
      if (char === "(") depth += 1;
      else if (char === ")" && --depth === 0) {
        inLink.fill(1, open + 1, index + 1);
        open = -1;
        destination = false;
      }
      continue;
    }
    if (char === "[" && open === -1) open = index;
    else if (char === "]" && open !== -1) {
      if (text[index + 1] === "(") {
        destination = true;
        depth = 1;
        index += 1;
      } else if (index + 1 === text.length) {
        // `[label]` at the end of what came: a `(` may be next.
        inLink.fill(1, open + 1, to + 1);
        return;
      } else open = -1;
    }
  }
  // Still open at the line's end: no cut inside it, nor right after it.
  if (open !== -1) inLink.fill(1, open + 1, to + 1);
}

const runLength = (text: string, index: number, char: string) => {
  let end = index;
  while (text[end] === char) end += 1;
  return end - index;
};

const WORD = /[\p{L}\p{N}]/u;

/**
 * The shown prefix as Markdown that renders as it will once complete: open `*`, `**`, `_`, `__`,
 * `~~` and inline code closed at its end (the cut always ends on a word, so a closer sits
 * flanked). Fenced code needs nothing: an open fence renders as code to the end.
 */
export function revealedText(text: string, state: Reveal): string {
  if (state.shown >= text.length) return text;
  const prefix = text.slice(0, state.shown);
  return prefix + closers(prefix);
}

function closers(prefix: string): string {
  const stack: Array<string> = [];
  let code: string | null = null;
  let fenced: string | null = null;
  let lineStart = 0;
  for (let index = 0; index < prefix.length; index += 1) {
    if (index === lineStart) {
      const newline = prefix.indexOf("\n", index);
      const line = prefix.slice(index, newline === -1 ? prefix.length : newline);
      lineStart = newline === -1 ? prefix.length + 1 : newline + 1;
      const fence = FENCE.exec(line);
      if (fence !== null && (fenced === null || fence[1]!.startsWith(fenced))) {
        fenced = fenced === null ? fence[1]!.slice(0, 3) : null;
        stack.length = 0;
        code = null;
        index = lineStart - 1;
        continue;
      }
      if (fenced !== null) {
        index = lineStart - 1;
        continue;
      }
      // A blank line ends the paragraph: what it left open stays literal.
      if (line.trim() === "") {
        stack.length = 0;
        code = null;
      }
    }
    const char = prefix[index]!;
    if (code !== null) {
      if (char === "`") {
        const run = runLength(prefix, index, "`");
        if (run === code.length) code = null;
        index += run - 1;
      }
      continue;
    }
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (char === "`") {
      const run = runLength(prefix, index, "`");
      code = "`".repeat(run);
      index += run - 1;
      continue;
    }
    if (char !== "*" && char !== "_" && char !== "~") continue;
    const run = runLength(prefix, index, char);
    const before = prefix[index - 1] ?? " ";
    const after = prefix[index + run] ?? " ";
    index += run - 1;
    if (char === "~" && run !== 2) continue;
    const delimiter = char.repeat(Math.min(run, 3));
    const canOpen = !SPACE.test(after) && (char !== "_" || !WORD.test(before));
    const canClose = !SPACE.test(before) && (char !== "_" || !WORD.test(after));
    const top = stack.at(-1);
    if (canClose && top !== undefined && top[0] === char) {
      // `***` closing a `**` and a `*` (or the reverse) closes both.
      let left = delimiter.length;
      while (left > 0 && stack.at(-1)?.[0] === char) left -= stack.pop()!.length;
    } else if (canOpen) {
      if (delimiter.length === 3) stack.push(char, char.repeat(2));
      else stack.push(delimiter);
    }
  }
  return (code ?? "") + stack.reverse().join("");
}
