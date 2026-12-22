// One terminal line redrawn in place while something takes time: setup's rows, and `start` and `stop`.

/** `text` in at most `width - 1` characters (the last column left free, so nothing wraps), cut with "…"; as is when the width is unknown. */
export function fitWidth(text, width) {
  if (!Number.isInteger(width) || width < 2) return text;
  const chars = [...text];
  return chars.length < width ? text : `${chars.slice(0, width - 2).join("")}…`;
}

/**
 * A line a terminal redraws in place (`\r`, erase the line, the text), written only when its text
 * changes: a download's progress comes once per chunk (mac-pass: 19,666 redraws for the server's
 * 143 MB, about 1 MB of output, for 143 different lines). `write(text)` writes to the terminal.
 * It is cut to the terminal's width (`columns()`, ending in "…"): a longer one wraps, and erasing
 * the line clears only its last row, so the rows above stayed on screen (at 40 columns).
 */
export function liveLine(write, { columns = () => process.stdout.columns } = {}) {
  let shown = null;
  return {
    show(text) {
      if (text === shown) return false;
      write(`\r\x1b[2K${fitWidth(text, columns())}`);
      shown = text;
      return true;
    },
    clear() {
      if (shown !== null) write("\r\x1b[2K");
      shown = null;
    },
  };
}
