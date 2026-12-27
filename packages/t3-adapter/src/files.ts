/**
 * Files inside a project's workspace, through T3 (`projects.readFile`,
 * `projects.writeFile`, `projects.searchContents`, `projects.listEntries`). Paths are
 * workspace-relative; T3 refuses anything that resolves outside the root.
 * Writes outside project roots go through the launcher control API instead.
 */
import { createAtomCommandScheduler, createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts/rpc";

import { wrapCommand } from "./commands.ts";
import type { T3Runtime } from "./runtime.ts";
import type { FileContents, FileListInput, FileListResult, FileRef, FileSearchInput, FileSearchResult } from "./types.ts";

/** Default match limit; T3 accepts up to 500 (PROJECT_SEARCH_CONTENTS_MAX_LIMIT). */
const DEFAULT_SEARCH_LIMIT = 200;

export function makeFiles(rt: T3Runtime) {
  const { atomRuntime } = rt.core;
  const scheduler = createAtomCommandScheduler();
  const read = createEnvironmentRpcCommand(atomRuntime, { label: "t3-adapter:files:read", tag: WS_METHODS.projectsReadFile });
  const write = createEnvironmentRpcCommand(atomRuntime, {
    label: "t3-adapter:files:write",
    tag: WS_METHODS.projectsWriteFile,
    scheduler,
    // Writes to one file stay in order.
    concurrency: {
      mode: "serial",
      key: ({ environmentId, input }) => JSON.stringify([environmentId, input.cwd, input.relativePath]),
    },
  });
  const search = createEnvironmentRpcCommand(atomRuntime, {
    label: "t3-adapter:files:search",
    tag: WS_METHODS.projectsSearchContents,
  });
  const list = createEnvironmentRpcCommand(atomRuntime, {
    label: "t3-adapter:files:list",
    tag: WS_METHODS.projectsListEntries,
  });

  return {
    read: wrapCommand(
      read,
      (ref: FileRef) => ({ environmentId: ref.environmentId, input: { cwd: ref.workspaceRoot, relativePath: ref.path } }),
      (result): FileContents => ({
        path: result.relativePath,
        contents: result.contents,
        byteLength: result.byteLength,
        truncated: result.truncated,
      }),
    ),
    write: wrapCommand(
      write,
      (input: FileRef & { readonly contents: string }) => ({
        environmentId: input.environmentId,
        input: { cwd: input.workspaceRoot, relativePath: input.path, contents: input.contents },
      }),
      (result) => ({ path: result.relativePath }),
    ),
    search: wrapCommand(
      search,
      (input: FileSearchInput) => ({
        environmentId: input.environmentId,
        input: {
          cwd: input.workspaceRoot,
          query: input.query,
          limit: input.limit ?? DEFAULT_SEARCH_LIMIT,
          caseSensitive: input.caseSensitive ?? false,
          wholeWord: input.wholeWord ?? false,
          useRegex: input.regex ?? false,
        },
      }),
      (result): FileSearchResult => ({
        matches: result.matches.map((match) => ({
          path: match.path,
          line: match.lineNumber,
          text: match.lineContent,
          ranges: match.matchRanges.map((range) => ({ start: range.start, end: range.end })),
        })),
        truncated: result.truncated,
      }),
    ),
    /** A directory's immediate children, ignored entries included (no recursion, no index). */
    list: wrapCommand(
      list,
      (input: FileListInput) => ({ environmentId: input.environmentId, input: { cwd: input.workspaceRoot, directoryPath: input.directory } }),
      (result): FileListResult => toFileList(result),
    ),
  };
}

/** T3's listing → ours (pure, tested). */
export function toFileList(result: { readonly entries: ReadonlyArray<{ readonly path: string; readonly kind: string }>; readonly truncated: boolean }): FileListResult {
  return { entries: result.entries.map((entry) => ({ path: entry.path, kind: entry.kind })), truncated: result.truncated };
}

export type Files = ReturnType<typeof makeFiles>;
