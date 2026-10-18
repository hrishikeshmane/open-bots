/** Path helpers shared by config checks and rule generation. */
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";

/** Resolve symlinks for an existing path, or for its nearest existing ancestor. */
export const realPath = (path: string): string => {
  const absolute = resolve(path);
  const rest: string[] = [];
  let current = absolute;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) return absolute;
    rest.unshift(basename(current));
    current = parent;
  }
  return resolve(realpathSync(current), ...rest);
};

/**
 * Every spelling of a path a rule must cover: as typed and with symlinks resolved. On hosts where
 * `$HOME=/home/u` is a symlink to `/local/home/u`, a deny rule for only one spelling would let the
 * agent read the other.
 */
export const pathForms = (path: string): string[] => [...new Set([resolve(path), realPath(path)])];

export const isInside = (child: string, parent: string): boolean => {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
};

/** Whether two paths name the same location once symlinks are resolved. */
export const samePath = (a: string, b: string): boolean => realPath(a) === realPath(b);
