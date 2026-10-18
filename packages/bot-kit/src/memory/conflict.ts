/**
 * Conflict-safe saves for memory files. The Bot writes these files too, possibly while you edit,
 * and T3's `projects.writeFile` has no compare-and-swap. So a save re-reads the file first:
 *
 *   unchanged since you opened it   → write yours
 *   changed, and the changes merge  → show the merge (yours + the Bot's) and save that
 *   changed in the same lines       → stop: keep yours (overwrite), take the Bot's, or copy yours
 *   gone                            → stop: write it back as a new file, or discard
 *
 * The merge is a line-based three-way merge (diff3) over the version you opened.
 */
export type SaveCheck =
  | { readonly kind: "unchanged" }
  | { readonly kind: "changed"; readonly theirs: string }
  | { readonly kind: "gone" };

/** What the file is now compared with what the editor loaded (null: the file is gone). */
export function checkSave(loaded: string, current: string | null): SaveCheck {
  if (current === null) return { kind: "gone" };
  return current === loaded ? { kind: "unchanged" } : { kind: "changed", theirs: current };
}

export type MergeResult = { readonly clean: true; readonly text: string } | { readonly clean: false; readonly conflicts: number };

/** Lines past which the quadratic LCS is not worth it (memory files are short): such a merge is a conflict. */
export const MAX_MERGE_LINES = 2_000;

const splitLines = (text: string) => text.split("\n");

/** For each line of `a`, the index of its LCS partner in `b`, or -1. */
function lcsMap(a: ReadonlyArray<string>, b: ReadonlyArray<string>): Int32Array {
  const n = a.length;
  const m = b.length;
  const width = m + 1;
  const table = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const map = new Int32Array(n).fill(-1);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      map[i] = j;
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) i += 1;
    else j += 1;
  }
  return map;
}

/**
 * The lines `theirs` has that `base` doesn't (new or changed, blank lines left out), in order:
 * what "the Bot added" while you edited. Empty when either side is too long to compare.
 */
export function addedLines(base: string, theirs: string): ReadonlyArray<string> {
  const o = splitLines(base);
  const b = splitLines(theirs);
  if (Math.max(o.length, b.length) > MAX_MERGE_LINES) return [];
  const toBase = lcsMap(b, o);
  return b.filter((line, index) => toBase[index] === -1 && line.trim() !== "");
}

const sameLines = (left: ReadonlyArray<string>, right: ReadonlyArray<string>) => left.length === right.length && left.every((line, index) => line === right[index]);

/**
 * Three-way merge of `mine` and `theirs` over `base`. A region changed on one side only takes
 * that side; changed identically on both sides is fine; changed differently is a conflict.
 */
export function mergeText(base: string, mine: string, theirs: string): MergeResult {
  if (mine === theirs) return { clean: true, text: mine };
  if (mine === base) return { clean: true, text: theirs };
  if (theirs === base) return { clean: true, text: mine };
  const o = splitLines(base);
  const a = splitLines(mine);
  const b = splitLines(theirs);
  if (Math.max(o.length, a.length, b.length) > MAX_MERGE_LINES) return { clean: false, conflicts: 1 };
  const toMine = lcsMap(o, a);
  const toTheirs = lcsMap(o, b);
  const out: Array<string> = [];
  let conflicts = 0;
  let i = 0;
  let ai = 0;
  let bi = 0;
  const resolve = (oEnd: number, aEnd: number, bEnd: number) => {
    const oChunk = o.slice(i, oEnd);
    const aChunk = a.slice(ai, aEnd);
    const bChunk = b.slice(bi, bEnd);
    if (sameLines(aChunk, oChunk)) out.push(...bChunk);
    else if (sameLines(bChunk, oChunk) || sameLines(aChunk, bChunk)) out.push(...aChunk);
    else conflicts += 1;
  };
  for (let k = 0; k < o.length; k += 1) {
    const ak = toMine[k]!;
    const bk = toTheirs[k]!;
    // A stable line: kept by both sides, after everything consumed so far.
    if (ak < ai || bk < bi || ak === -1 || bk === -1) continue;
    resolve(k, ak, bk);
    out.push(o[k]!);
    i = k + 1;
    ai = ak + 1;
    bi = bk + 1;
  }
  resolve(o.length, a.length, b.length);
  return conflicts > 0 ? { clean: false, conflicts } : { clean: true, text: out.join("\n") };
}
