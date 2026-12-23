// Whether a file's name matches one part of a shell pattern (`*`, `?`, `[…]`), for reading a Bot's
// command: rather too often than not at all, and in time that grows with the name, never more.

const STAR = Symbol("*");
const ANY = Symbol("?");

/** The part's tokens, stars in a row as one, or null when its brackets can't be told. */
function tokens(part, loose) {
  const out = [];
  const star = () => {
    if (out.at(-1) !== STAR) out.push(STAR);
  };
  for (let at = 0; at < part.length; at += 1) {
    const char = part[at];
    if (char === "*") star();
    else if (char === "?") loose ? star() : out.push(ANY);
    else if (char === "[") {
      // `[a`, `[]a]`, `[[:alpha:]]`, `[a[b]`: whether and where it ends is read differently.
      const end = part.indexOf("]", at + 1);
      if (end < 0 || !/^[!^]?[^\\\][!^]/.test(part.slice(at + 1, end + 1)) || part.slice(at + 1, end).includes("[")) return null;
      loose ? star() : out.push(ANY);
      at = end;
    } else if (loose && char > "\x7f") star();
    else out.push(char);
  }
  return out;
}

/** Greedy, with one place to go back to: the last star. */
function matches(list, name, spend) {
  let at = 0;
  let i = 0;
  let star = -1;
  let from = 0;
  let steps = 1;
  while (i < name.length) {
    steps += 1;
    const token = list[at];
    if (token === STAR) {
      star = at;
      from = i;
      at += 1;
    } else if (token === ANY || token === name[i]) {
      at += 1;
      i += 1;
    } else if (star >= 0) {
      from += 1;
      i = from;
      at = star + 1;
    } else break;
  }
  spend(steps);
  if (i < name.length) return false;
  while (list[at] === STAR) at += 1;
  return at === list.length;
}

/**
 * A test for the names `part` may stand for, or null when it can't be told. A `[…]` counts as any
 * character. A name beyond ASCII is matched loosely: how many characters it has is the shell's
 * language setting's to say, and a Mac's shell writes accents its own way.
 */
export function filePattern(part, spend) {
  spend(part.length * 4);
  const strict = tokens(part, false);
  const loose = tokens(part, true);
  if (strict === null || loose === null) return null;
  const least = strict.filter((token) => token !== STAR).length;
  return (name) => {
    spend(name.length / 4);
    // eslint-disable-next-line no-control-regex
    if (/[^\x00-\x7f]/.test(name)) return matches(loose, name, spend);
    return least <= name.length && matches(strict, name, spend);
  };
}
