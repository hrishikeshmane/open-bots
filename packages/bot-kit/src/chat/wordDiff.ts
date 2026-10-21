/**
 * A word-level diff of the owner's edit against the Bot's draft (research 25 §5 row 7: "edit
 * highlighting"): words the owner added, words they removed, the rest as it was. Pure.
 *
 * Words and the whitespace between them are tokens; the common start and end are trimmed first
 * (an edit is usually one place), then the middle is diffed by longest common subsequence. A
 * middle too large for that (over MAX_CELLS) is shown as one removed run and one added run: still
 * honest, just coarse.
 */
export type DiffPart = { readonly kind: "same" | "added" | "removed"; readonly text: string };

/** The LCS table's ceiling (cells), so a long rewrite never stalls a render. */
export const MAX_CELLS = 250_000;

/** Words and runs of whitespace, as tokens (punctuation stays with its word). */
export function diffTokens(text: string): ReadonlyArray<string> {
  return text.match(/\s+|\S+/g) ?? [];
}

function push(out: Array<DiffPart>, kind: DiffPart["kind"], text: string): void {
  if (text === "") return;
  const last = out.at(-1);
  if (last !== undefined && last.kind === kind) out[out.length - 1] = { kind, text: last.text + text };
  else out.push({ kind, text });
}

/** The parts that turn `before` into `after`, in reading order; joined, the same and added parts are `after`. */
export function wordDiff(before: string, after: string): ReadonlyArray<DiffPart> {
  const a = diffTokens(before);
  const b = diffTokens(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const out: Array<DiffPart> = [];
  push(out, "same", a.slice(0, start).join(""));
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  if (midA.length * midB.length > MAX_CELLS) {
    push(out, "removed", midA.join(""));
    push(out, "added", midB.join(""));
  } else {
    // lcs[i][j]: the longest common subsequence of midA[i..] and midB[j..].
    const width = midB.length + 1;
    const lcs = new Uint32Array((midA.length + 1) * width);
    for (let i = midA.length - 1; i >= 0; i -= 1) {
      for (let j = midB.length - 1; j >= 0; j -= 1) {
        lcs[i * width + j] = midA[i] === midB[j] ? lcs[(i + 1) * width + j + 1]! + 1 : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < midA.length || j < midB.length) {
      if (i < midA.length && j < midB.length && midA[i] === midB[j]) {
        push(out, "same", midA[i]!);
        i += 1;
        j += 1;
      } else if (j < midB.length && (i === midA.length || lcs[i * width + j + 1]! >= lcs[(i + 1) * width + j]!)) {
        push(out, "added", midB[j]!);
        j += 1;
      } else {
        push(out, "removed", midA[i]!);
        i += 1;
      }
    }
  }
  push(out, "same", a.slice(endA).join(""));
  return tidy(out);
}

/**
 * Reads as words, not as spaces: a lone space kept between two changes joins them (one struck
 * run, one tinted run), and a change that is only whitespace counts as no change of words.
 */
function tidy(parts: ReadonlyArray<DiffPart>): ReadonlyArray<DiffPart> {
  const out: Array<DiffPart> = [];
  // One change at a time: every removed and added word up to the next unchanged word, with the
  // spaces between them on both sides, as one struck run then one tinted run.
  let group: { removed: string; added: string } | null = null;
  const flush = () => {
    if (group === null) return;
    push(out, "removed", group.removed);
    push(out, "added", group.added);
    group = null;
  };
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]!;
    if (part.kind !== "same") {
      group ??= { removed: "", added: "" };
      if (part.kind === "removed") group.removed += part.text;
      else group.added += part.text;
      continue;
    }
    const next = parts[index + 1];
    if (group !== null && /^\s+$/.test(part.text) && next !== undefined && next.kind !== "same") {
      group.removed += part.text;
      group.added += part.text;
      continue;
    }
    flush();
    push(out, "same", part.text);
  }
  flush();
  // A lone change that starts with the space its next part starts with too reads better ending
  // with it ("the [revised ]quote", not "the[ revised] quote"): slide it one place. Both texts stay the same.
  for (let index = 1; index + 1 < out.length; index += 1) {
    const [prev, part, next] = [out[index - 1]!, out[index]!, out[index + 1]!];
    if (prev.kind !== "same" || next.kind !== "same" || part.kind === "same") continue;
    let { text } = part;
    let after = next.text;
    let before = prev.text;
    while (/^\s/.test(text) && after.startsWith(text[0]!) && /\S/.test(text)) {
      before += text[0];
      text = text.slice(1) + text[0];
      after = after.slice(1);
    }
    out[index - 1] = { kind: "same", text: before };
    out[index] = { kind: part.kind, text };
    out[index + 1] = { kind: "same", text: after };
  }
  return out;
}

/** True when the edit changes any word (whitespace alone is no change). */
export function changesWords(before: string, after: string): boolean {
  const words = (text: string) => text.split(/\s+/).filter(Boolean).join(" ");
  return words(before) !== words(after);
}
