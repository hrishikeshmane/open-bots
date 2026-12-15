import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "sync-ui.mjs");
const WEB = "apps/web/src";
// Built at run time, so this file imports nothing from T3 itself (check-t3-imports).
const RUNTIME = ["@t3tools", "client-runtime"].join("/");

function git(cwd, args, date) {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
  if (date) Object.assign(env, { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function commit(repo, files, date) {
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(repo, WEB, rel);
    if (content === null) fs.rmSync(file);
    else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
  }
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", date], date);
  return git(repo, ["rev-parse", "HEAD"]);
}

/**
 * A scratch upstream: `old` (an earlier pin), `pin` (the pin: gone.tsx deleted, kept.tsx changed),
 * `later` (after the pin: fresh.tsx added, kept.tsx changed again), checked out at `pin`.
 */
function scratch() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-sync-ui-"));
  const repo = path.join(root, "t3");
  fs.mkdirSync(repo);
  git(repo, ["init", "-q"]);
  const old = commit(repo, { "components/ui/kept.tsx": "export const kept = 1;\n", "components/ui/gone.tsx": "export const gone = 1;\n" }, "2026-10-19T00:00:00Z");
  const pin = commit(repo, { "components/ui/kept.tsx": "export const kept = 2;\n", "components/ui/gone.tsx": null }, "2026-10-28T00:00:00Z");
  const later = commit(repo, { "components/ui/kept.tsx": "export const kept = 3;\n", "components/ui/fresh.tsx": "export const fresh = 1;\n", "components/ui/next.tsx": "export const next = 1;\n" }, "2026-10-29T00:00:00Z");
  git(repo, ["checkout", "-q", pin]);
  const pkg = path.join(root, "bot-ui");
  fs.mkdirSync(path.join(pkg, "src", "components"), { recursive: true });
  return { root, repo, pkg, old, pin, later };
}

function run(ctx, args) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env: { ...process.env, OPEN_BOTS_SYNC_UI_T3_ROOT: ctx.repo, OPEN_BOTS_SYNC_UI_PACKAGE_DIR: ctx.pkg },
  });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

const manifestOf = (ctx) => JSON.parse(fs.readFileSync(path.join(ctx.pkg, "sync-manifest.json"), "utf8"));
const local = (ctx, rel) => fs.readFileSync(path.join(ctx.pkg, rel), "utf8");

describe("sync-ui and entries recorded after the pin (research 29 §2 gaps a and b)", () => {
  it("adds a post-pin copy with --at, checks it against its own commit, and update keeps it", () => {
    const ctx = scratch();
    try {
      assert.match(run(ctx, ["add", "components/ui/kept.tsx"]).out, /added src\/components\/kept\.tsx/);
      const added = run(ctx, ["add", "--at", ctx.later.slice(0, 10), "components/ui/fresh.tsx"]);
      assert.equal(added.code, 0, added.out);
      const fresh = manifestOf(ctx).files.find((file) => file.upstream === "components/ui/fresh.tsx");
      assert.equal(fresh.commit, ctx.later);
      assert.match(local(ctx, "src/components/fresh.tsx"), new RegExp(`fresh\\.tsx @ ${ctx.later.slice(0, 10)} by`));

      // Missing at the pin, but not removed upstream: the copy is verified against its commit.
      const checked = run(ctx, ["check"]);
      assert.equal(checked.code, 0, checked.out);
      assert.doesNotMatch(checked.out, /REMOVED/);
      assert.match(checked.out, /POST-PIN: components\/ui\/fresh\.tsx \[copy\]/);
      assert.match(checked.out, /0 changed upstream, 0 hand-edited, 1 post-pin/);

      // A hand edit of a post-pin copy fails the check.
      fs.appendFileSync(path.join(ctx.pkg, "src/components/fresh.tsx"), "// edited\n");
      const edited = run(ctx, ["check"]);
      assert.equal(edited.code, 1);
      assert.match(edited.out, /HAND-EDITED copy: src\/components\/fresh\.tsx/);

      // update never moves a post-pin copy back to the older pin.
      fs.writeFileSync(path.join(ctx.pkg, "src/components/fresh.tsx"), "stale\n");
      assert.match(run(ctx, ["update"]).out, /keep src\/components\/fresh\.tsx: recorded at/);
      assert.equal(local(ctx, "src/components/fresh.tsx"), "stale\n");
      assert.equal(manifestOf(ctx).files.find((file) => file.upstream === "components/ui/fresh.tsx").commit, ctx.later);
    } finally {
      fs.rmSync(ctx.root, { recursive: true, force: true });
    }
  });

  it("still reports a pinned copy that changed or was removed upstream", () => {
    const ctx = scratch();
    try {
      const manifest = {
        upstreamRoot: WEB,
        files: [
          { upstream: "components/ui/gone.tsx", local: "src/components/gone.tsx", mode: "copy", commit: ctx.old },
          { upstream: "components/ui/kept.tsx", local: "src/components/kept.tsx", mode: "adapted", commit: ctx.old },
          { upstream: "components/ui/next.tsx", local: "src/components/next.tsx", mode: "adapted", commit: ctx.later },
        ],
      };
      fs.writeFileSync(path.join(ctx.pkg, "sync-manifest.json"), JSON.stringify(manifest));
      const checked = run(ctx, ["check"]);
      assert.match(checked.out, /REMOVED upstream: components\/ui\/gone\.tsx/);
      assert.match(checked.out, /CHANGED upstream: components\/ui\/kept\.tsx \[adapted\] since/);
      assert.match(checked.out, /POST-PIN: components\/ui\/next\.tsx \[adapted\]/);
      assert.match(checked.out, /2 changed upstream, 0 hand-edited, 1 post-pin/);
    } finally {
      fs.rmSync(ctx.root, { recursive: true, force: true });
    }
  });

  it("puts a top-level module with the lib copies and rewrites a client-runtime import to the adapter's", () => {
    const ctx = scratch();
    try {
      ctx.pin = commit(ctx.repo, { "panelLayout.ts": `import { minuteTick } from "${RUNTIME}/clock";\nexport const tick = minuteTick;\n` }, "2026-10-28T01:00:00Z");
      const added = run(ctx, ["add", "panelLayout.ts"]);
      assert.equal(added.code, 0, added.out);
      assert.match(local(ctx, "src/lib/panelLayout.ts"), /from "@open-bots\/t3-adapter\/client-runtime\/clock"/);
      commit(ctx.repo, { "store.ts": `import { thing } from "${RUNTIME}/state/shell";\n` }, "2026-10-28T02:00:00Z");
      assert.match(run(ctx, ["add", "store.ts"]).out, /add packages\/t3-adapter\/src\/client-runtime\/state\/shell\.ts re-exporting it/);
    } finally {
      fs.rmSync(ctx.root, { recursive: true, force: true });
    }
  });

  it("sends a copy's import of T3's translation library to bot-ui's English stand-in", () => {
    const ctx = scratch();
    try {
      ctx.pin = commit(ctx.repo, { "components/ui/label.tsx": 'import { useGT } from "gt-react";\nexport const useLabel = useGT;\n', "panel.ts": 'import { msg } from "gt-react";\nexport const title = msg("Panel");\n' }, "2026-10-28T01:00:00Z");
      const added = run(ctx, ["add", "components/ui/label.tsx", "panel.ts"]);
      assert.equal(added.code, 0, added.out);
      assert.match(local(ctx, "src/components/label.tsx"), /from "\.\.\/lib\/gt"/);
      assert.match(local(ctx, "src/lib/panel.ts"), /from "\.\/gt"/);
      assert.equal(run(ctx, ["check"]).code, 0);
    } finally {
      fs.rmSync(ctx.root, { recursive: true, force: true });
    }
  });

  it("tries a refused fetch of a copy's commit again before the check fails on it (CI run 49542914223)", () => {
    const ctx = scratch();
    try {
      assert.equal(run(ctx, ["add", "--at", ctx.later.slice(0, 10), "components/ui/fresh.tsx"]).code, 0);
      // The submodule as CI has it: a shallow clone at the pin, without the copy's commit.
      const shallow = path.join(ctx.root, "shallow");
      git(ctx.repo, ["config", "uploadpack.allowAnySHA1InWant", "true"]);
      fs.mkdirSync(shallow);
      git(shallow, ["init", "-q"]);
      git(shallow, ["remote", "add", "origin", `file://${ctx.repo}`]);
      git(shallow, ["fetch", "-q", "--depth", "1", "origin", ctx.pin]);
      git(shallow, ["checkout", "-q", ctx.pin]);
      assert.notEqual(spawnSync("git", ["cat-file", "-t", ctx.later], { cwd: shallow }).status, 0, "the shallow clone lacks the copy's commit");
      // A git whose first fetch is refused the way GitHub refused CI's.
      const bin = path.join(ctx.root, "bin");
      fs.mkdirSync(bin);
      const realGit = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
      const count = path.join(ctx.root, "fetches");
      fs.writeFileSync(path.join(bin, "git"), `#!/bin/sh\nif [ "$1" = fetch ]; then echo x >> '${count}'; if [ "$(wc -l < '${count}')" -eq 1 ]; then echo "fatal: could not read Username for 'https://github.com': No such device or address" >&2; exit 128; fi; fi\nexec '${realGit}' "$@"\n`, { mode: 0o755 });
      const result = spawnSync(process.execPath, [SCRIPT, "check"], { encoding: "utf8", env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, OPEN_BOTS_SYNC_UI_T3_ROOT: shallow, OPEN_BOTS_SYNC_UI_PACKAGE_DIR: ctx.pkg } });
      const out = `${result.stdout}${result.stderr}`;
      assert.equal(result.status, 0, out);
      assert.match(out, /the fetch failed \(.*could not read Username.*\); trying again in 5 s/);
      assert.equal(fs.readFileSync(count, "utf8").split("\n").filter(Boolean).length, 2, "fetched twice: refused, then got it");
    } finally {
      fs.rmSync(ctx.root, { recursive: true, force: true });
    }
  });

  it("refuses --at an older commit than the pin, or a path that isn't there", () => {
    const ctx = scratch();
    try {
      assert.match(run(ctx, ["add", "--at", ctx.old, "components/ui/kept.tsx"]).out, /older than the pin/);
      assert.match(run(ctx, ["add", "--at", ctx.later, "components/ui/nope.tsx"]).out, /does not exist at/);
      assert.match(run(ctx, ["add", "--at", "main", "components/ui/kept.tsx"]).out, /needs a T3 commit sha/);
    } finally {
      fs.rmSync(ctx.root, { recursive: true, force: true });
    }
  });
});
