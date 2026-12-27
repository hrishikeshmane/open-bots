// What a release holds and how its tag is cut (scripts/release/): the names the workflow checks,
// install.sh downloads and `openbots update` asks for must be one list.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { checkAssets, expectedAssets, releaseNotes, releaseVersion } from "../release/assets.mjs";
import { SCAN_TRAILER, tagMessage, tagProblem } from "../release/tag.mjs";
import { titles } from "../release/title.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const names = (version) => expectedAssets(version).map((asset) => asset.name);

describe("a release's files", () => {
  it("the launcher, the web app and the desktop app share one version", () => {
    assert.match(releaseVersion(root), /^\d+\.\d+\.\d+/);
  });

  it("are the package, the installer and the desktop app for each target", () => {
    assert.deepEqual(names("1.2.3"), [
      "openbots-1.2.3.tgz",
      "install.sh",
      "OpenBots-1.2.3-arm64.dmg",
      "OpenBots-1.2.3-arm64-mac.zip",
      "OpenBots-1.2.3-x86_64.AppImage",
      "OpenBots-1.2.3-amd64.deb",
      "OpenBots-1.2.3-arm64.AppImage",
      "OpenBots-1.2.3-arm64.deb",
    ]);
  });

  it("a folder that lacks one, or holds something else, is refused", () => {
    assert.deepEqual(checkAssets([...names("1.2.3"), "SHA256SUMS"], "1.2.3"), { missing: [], extra: [] });
    assert.deepEqual(checkAssets(names("1.2.3").slice(1), "1.2.3").missing, ["openbots-1.2.3.tgz"]);
    assert.deepEqual(checkAssets([...names("1.2.3"), "builder-debug.yml"], "1.2.3").extra, ["builder-debug.yml"]);
    assert.deepEqual(checkAssets(names("1.2.2"), "1.2.3").missing.length, 7, "another version's files are not this release's");
  });

  it("install.sh asks for the names the release publishes", () => {
    const installer = read("install.sh");
    for (const asset of ["openbots-$version.tgz", "OpenBots-$version-arm64-mac.zip", "OpenBots-$version-x86_64.AppImage", "OpenBots-$version-arm64.AppImage"]) {
      assert.ok(installer.includes(asset), `install.sh doesn't name ${asset}`);
      assert.ok(names("9.9.9").includes(asset.replace("$version", "9.9.9")), `${asset} isn't a release file`);
    }
  });

  it("the notes say how to install and what a Mac asks, in words a person reads", () => {
    const notes = releaseNotes("1.2.3", expectedAssets("1.2.3").map((asset) => ({ ...asset, size: 2 * 1048576 })));
    assert.match(notes, /curl -fsSL https:\/\/raw\.githubusercontent\.com\/hrishikeshmane\/open-bots\/main\/install\.sh \| sh/);
    assert.match(notes, /Open Anyway/);
    // The dialog's highlighted button deletes the download: the notes say which one to press.
    assert.match(notes, /Click Done, not Move to Trash/);
    assert.ok(notes.indexOf("Click Done") < notes.indexOf("Open Anyway"), "Done comes before Open Anyway");
    // What nobody has tried on the real thing is said, not left out.
    assert.match(notes, /## What this alpha hasn't been tried on/);
    for (const untried of [/Always on across a real reboot on Linux/, /Linux desktop app on a real desktop/, /An iPhone/, /Windows/]) assert.match(notes, untried);
    assert.match(notes, /On Linux it has no network at all/);
    assert.doesNotMatch(notes, /\brooms?\b/i);
    // A Mac person is told what is missing there, rather than left to look for it.
    assert.match(notes, /A Bot's own browser works on Linux only today/);
    assert.doesNotMatch(notes, /playwright|headless/i);
    assert.match(notes, /\| \[OpenBots-1\.2\.3-amd64\.deb\]\(https:\/\/github\.com\/hrishikeshmane\/open-bots\/releases\/download\/v1\.2\.3\/OpenBots-1\.2\.3-amd64\.deb\) \| 2\.0 MB \|/);
    assert.doesNotMatch(notes, /\bT3\b/);
  });
});

describe("a release's tag", () => {
  const commit = "a".repeat(40);
  const ok = { tag: "v1.2.3", type: "tag", message: tagMessage("1.2.3", commit), commit, version: "1.2.3" };

  it("records the private-word scan of the commit it points at", () => {
    assert.equal(tagMessage("1.2.3", commit), `OpenBots 1.2.3\n\n${SCAN_TRAILER}: passed on ${commit}\n`);
    assert.equal(tagProblem(ok), null);
  });

  it("is refused when it is another version's, lightweight, unrecorded, or recorded for another commit", () => {
    assert.match(tagProblem({ ...ok, tag: "v1.2.4" }), /a release's tag is v1\.2\.3/);
    assert.match(tagProblem({ ...ok, type: "commit", message: "" }), /lightweight tag/);
    assert.match(tagProblem({ ...ok, message: "OpenBots 1.2.3\n" }), /doesn't record the private-word scan/);
    assert.match(tagProblem({ ...ok, commit: "b".repeat(40) }), /cut it again on the commit it tags/);
    assert.match(tagProblem({ ...ok, message: `${SCAN_TRAILER}: skipped\n` }), /doesn't record/);
  });
});

describe("the release workflow", () => {
  const workflow = read(".github/workflows/release.yml");

  it("pins every action to a full commit", () => {
    const uses = [...workflow.matchAll(/^\s*(?:- )?uses:\s*(\S+)/gm)].map((match) => match[1]);
    assert.ok(uses.length > 5);
    for (const action of uses) assert.match(action, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, `${action} isn't pinned to a commit`);
  });

  const jobText = (id) => new RegExp(`\\n  ${id}:\\n(?:(?: {4}.*)?\\n)+`).exec(workflow)[0];

  it("writes to the repo in two jobs only, and only on a version tag: the draft, and its title", () => {
    assert.equal([...workflow.matchAll(/^\s+contents: write$/gm)].length, 2);
    for (const id of ["release", "title"]) {
      assert.ok(jobText(id).includes("contents: write"), id);
      assert.match(jobText(id), /^    if: .*github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/tags\/v'\)/m, id);
      assert.match(jobText(id), /^    runs-on: ubuntu-24\.04$/m, id);
      assert.doesNotMatch(jobText(id), /launchCheck/, "it never runs the built app");
    }
    assert.match(jobText("release"), /gh release create "\$TAG" release-assets\/\* --draft --verify-tag/);
    assert.doesNotMatch(workflow, /--draft=false"?\s*$/m, "nothing publishes the draft");
    assert.doesNotMatch(workflow, /npm publish|id-token: write/);
  });

  it("drafts at once as NOT opened on macOS 27, waiting for no Mac of that kind", () => {
    const release = jobText("release");
    assert.match(release, /^    needs: \[package, assemble\]$/m);
    assert.match(jobText("assemble"), /^    needs: \[package, desktop\]$/m);
    assert.doesNotMatch(release, /mac-newest|always\(\)/);
    const said = /title="(OpenBots \$VERSION [^"]+)"/.exec(release)[1];
    assert.equal(said.replace("$VERSION", "1.2.3"), titles("1.2.3").notOpened, "the words title.mjs takes away again");
    assert.equal([...release.matchAll(/--title "\$title"/g)].length, 2, "a new draft, and one a later run fills again");
  });

  it("opens the shipped Mac app on macOS 27, reading only, and a hang there is a failure, not a missing machine", () => {
    const newest = jobText("mac-newest");
    assert.match(newest, /^    needs: desktop$/m);
    assert.match(newest, /name: desktop-mac-arm64\n/, "the very file the release attaches");
    assert.doesNotMatch(newest, /continue-on-error|permissions:|secrets\.|github\.token|GH_TOKEN/);
    // GitHub calls a job past its own limit cancelled, as one no machine took: each step's limit must come first.
    const [job, ...steps] = [...newest.matchAll(/^ +timeout-minutes: (\d+)$/gm)].map((match) => Number(match[1]));
    assert.equal(steps.length, [...newest.matchAll(/^      - /gm)].length, "every step has a limit");
    assert.ok(steps.reduce((sum, minutes) => sum + minutes, 0) < job, "and together they are under the job's");
  });

  it("says in the title how that went once it ended, however it did, and only after the draft is there", () => {
    const title = jobText("title");
    assert.match(title, /^    if: always\(\) && .* && needs\.release\.result == 'success'$/m);
    assert.match(title, /^    needs: \[package, release, mac-newest\]$/m);
    assert.match(title, /MAC_NEWEST: \$\{\{ needs\.mac-newest\.result \}\}\n/);
    assert.match(title, /run: node scripts\/release\/title\.mjs --result "\$MAC_NEWEST" --version "\$VERSION" --sums /);
    assert.doesNotMatch(title, /gh release|name: desktop|name: package\n|continue-on-error/, "one script, and none of the built files");
  });

  it("never skips the private-word scan by weakening it: the tag carries the record, and the workflow checks it", () => {
    assert.match(workflow, /node scripts\/release\/tag\.mjs --verify "\$TAG"/);
    assert.doesNotMatch(workflow, /--publishable/);
    assert.doesNotMatch(workflow, /OPEN_BOTS_PRIVATE_SCAN/);
  });

  it("hands signing secrets to a tag or manual run only, never to a pull request or the weekly run", () => {
    const names = ["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"];
    for (const name of names) {
      assert.ok(workflow.includes(`(github.event_name == 'push' || github.event_name == 'workflow_dispatch') && secrets.${name} || ''`), name);
    }
    assert.equal([...workflow.matchAll(/secrets\./g)].length, names.length, "no other secret is read");
    assert.doesNotMatch(workflow, /pull_request_target/);
  });

  it("runs a dry run every week, which cannot draft, plus the package stages a tag skips", () => {
    const on = workflow.slice(workflow.indexOf("\non:\n"), workflow.indexOf("\npermissions:\n"));
    assert.match(on, /^  schedule:\n    - cron: "[\d* ]+"$/m);
    assert.deepEqual([...on.matchAll(/^  (\w+):/gm)].map((match) => match[1]), ["push", "pull_request", "workflow_dispatch", "schedule"]);
    assert.match(on, /^  push:\n    tags: \["v\*"\]$/m, "a push runs on a version tag only");
    const more = workflow.slice(workflow.indexOf("\n  package-more:\n"), workflow.indexOf("\n  assemble:\n"));
    assert.match(more, /^    if: github\.event_name != 'push'$/m, "a tag's path stays as it was");
    for (const stage of ["suite", "lifecycle", "setup", "run", "uninstall", "cron"]) assert.match(more, new RegExp(`\\b${stage}\\b`), stage);
    assert.doesNotMatch(more, /permissions:/);
  });
});
