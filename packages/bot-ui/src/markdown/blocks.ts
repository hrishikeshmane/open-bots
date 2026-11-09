/**
 * Top-level blocks of a markdown text that render independently: rendering each one through the
 * pipeline and putting the results side by side gives the same document as rendering the whole
 * text (each block is a slice of it, without the blank lines between). BotMarkdown memoizes per
 * block, so a reply streaming in re-parses only its last block, not everything above it.
 *
 * A split falls only where nothing can carry across it: a run of blank lines outside a fenced
 * code block, followed by a line that starts at column 0 (an indented line continues a list item
 * or indented code) and is not a list item while the block above has a list (it would continue
 * that list, as one loose list). Constructs whose reach is not local are merged instead:
 * - raw HTML (`<tag`, `</`, `<!`, `<?`, autolinks), container directives (`:::`), display math
 *   (`$$` opening a line: its formula may hold blank lines, as in T3's markdownStreamBlocks) and
 *   fences not at column 0 (inside a list or quote): an unclosed element, a formatting tag, a
 *   formula or a container carries into every later block, so their block and everything after
 *   it are one;
 * - link reference and footnote definitions (`[x]: …`): they change references anywhere, so every
 *   block from the first one with a `[` (where a reference could be) to the end is one;
 * - a carriage return or a BOM anywhere: the whole text is one block.
 * Text only grows while it streams, so blocks above the last one keep their text.
 */

const FENCE_OPEN = /^(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
/** A fence anywhere but column 0 (indented, or inside a list item or block quote). */
const NESTED_FENCE = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*[ \t>]*(?:`{3,}|~{3,})/;
const LIST_ITEM = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
/** Raw HTML, an autolink, a container directive, display math: they reach into what follows. */
const CARRIES = /<[A-Za-z!/?]|:::|^ {0,3}\$\$/;
/** A definition may sit in a list or quote, and its label may span lines: any `]:` counts. */
const DEFINITION = /\]:/;
const BLANK = /^[ \t]*$/;
const INDENTED = /^[ \t]/;

/** A whitespace-only line's width (tabs to the next multiple of 4, as CommonMark counts). */
function columns(line: string): number {
  let width = 0;
  for (const char of line) width = char === "\t" ? width + 4 - (width % 4) : width + 1;
  return width;
}

export function markdownBlocks(text: string): ReadonlyArray<string> {
  if (text.includes("\r") || text.includes("\uFEFF")) return [text];
  const lines = text.split("\n");
  /** The first line of each block. */
  const starts: Array<number> = [0];
  const carries: Array<boolean> = [false];
  const brackets: Array<boolean> = [false];
  /** The block has a list: a list item after a blank line may continue it (one loose list). */
  const lists: Array<boolean> = [false];
  /** The last line of each block that can render (the blank lines after it render nothing). */
  const ends: Array<number> = [lines.length - 1];
  let definitions = false;
  let fence: { readonly char: string; readonly length: number } | null = null;
  let content = false;
  let afterBlank = false;
  for (const [index, line] of lines.entries()) {
    if (fence !== null) {
      ends[starts.length - 1] = index;
      const close = FENCE_CLOSE.exec(line);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length) fence = null;
      continue;
    }
    if (BLANK.test(line)) {
      if (content) afterBlank = true;
      // Four columns of whitespace or more is a line of indented code, even at its end ("  " past
      // the indent): the block keeps it, as the whole text would. Anywhere else it renders nothing.
      if (content && columns(line) >= 4) ends[starts.length - 1] = index;
      continue;
    }
    const item = LIST_ITEM.test(line);
    if (afterBlank && !INDENTED.test(line) && !(item && lists[starts.length - 1])) {
      starts.push(index);
      carries.push(false);
      brackets.push(false);
      lists.push(false);
    }
    afterBlank = false;
    content = true;
    const block = starts.length - 1;
    ends[block] = index;
    if (item) lists[block] = true;
    const open = FENCE_OPEN.exec(line);
    // A backtick fence's info string cannot hold a backtick (CommonMark): that line is inline code.
    if (open && !(open[1]![0] === "`" && open[2]!.includes("`"))) {
      fence = { char: open[1]![0]!, length: open[1]!.length };
      continue;
    }
    if (CARRIES.test(line) || NESTED_FENCE.test(line)) carries[block] = true;
    if (line.includes("[")) brackets[block] = true;
    if (DEFINITION.test(line)) definitions = true;
  }
  // From the first block that reaches past itself, everything is one block.
  let merged = carries.indexOf(true);
  if (definitions) {
    const reference = brackets.indexOf(true);
    merged = merged === -1 ? reference : Math.min(merged, reference);
  }
  const bounds = merged === -1 ? starts : starts.slice(0, merged + 1);
  // Each block ends at its last content line, so the blank lines a later paragraph arrives after
  // never change its text (and its memoized render holds). A merged block, or a fence still open
  // at the end, keeps the rest of the text as it is.
  return bounds.map((start, block) => {
    const last = block === merged || (fence !== null && block === bounds.length - 1) ? lines.length - 1 : (ends[block] ?? lines.length - 1);
    return lines.slice(start, last + 1).join("\n");
  });
}
