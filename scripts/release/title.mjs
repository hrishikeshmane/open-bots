#!/usr/bin/env node
// Says in a draft release's title how the check on the newest macOS went. release.yml makes the draft
// at once as "OpenBots <version> (NOT opened on macOS 27)"; its `title` job runs this when that check ends:
//
//   node scripts/release/title.mjs --result <needs.mac-newest.result> --version V --sums <this run's SHA256SUMS>
//
//   success    the warning goes
//   failure    the title says the check FAILED and not to publish, and this exits 1
//   cancelled  nothing changes. GitHub's word for a job no machine took, too
//
// It changes a title only, and only of a release that is still a draft and is this run's: its tag points
// at this run's commit, and its SHA256SUMS is the file this run made. Anything else is said and left alone.
// GitHub can't change a release on a condition, so the draft is read right before the change, and a
// release published in that very moment makes this red.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

/** The draft's titles. release.yml writes the first one itself; release.test.mjs keeps the two the same. */
export const titles = (version) => ({
  notOpened: `OpenBots ${version} (NOT opened on macOS 27)`,
  failed: `OpenBots ${version} (macOS 27 check FAILED, do not publish)`,
  passed: `OpenBots ${version}`,
});

const PAGE = 100;

/** GitHub's API for one repository; `url`, `repo` and `token` are what a workflow run has. */
function github({ url, repo, token }) {
  const ask = async (method, path, body) => {
    const response = await fetch(`${url}/repos/${repo}/${path}`, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "x-github-api-version": "2022-11-28", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${method} ${path}`);
    return response.json();
  };
  return {
    /** The commit `tag` points at now, through an annotated tag's own object. */
    async commitOf(tag) {
      let { object } = await ask("GET", `git/ref/tags/${encodeURIComponent(tag)}`);
      if (object.type === "tag") ({ object } = await ask("GET", `git/tags/${object.sha}`));
      return object.sha;
    },
    /** Every release of `tag`, drafts too (only a token that may write is shown those). */
    async releasesOf(tag) {
      const found = [];
      for (let page = 1; ; page += 1) {
        const releases = await ask("GET", `releases?per_page=${PAGE}&page=${page}`);
        found.push(...releases.filter((release) => release.tag_name === tag));
        if (releases.length < PAGE) return found;
      }
    },
    // With its tag: a draft changed without one loses it (GitHub names it untagged-…), and then nothing finds it by its tag.
    retitle: (id, name, tag) => ask("PATCH", `releases/${id}`, { name, tag_name: tag }),
  };
}

/** This run's draft, or why there is none to change: `{ draft }` or `{ why, published }`. */
async function ownDraft(api, { tag, commit, sumsDigest }) {
  const at = await api.commitOf(tag);
  if (at !== commit) return { why: `${tag} points at ${at} now, not at this run's commit ${commit}` };
  const releases = await api.releasesOf(tag);
  if (releases.some((release) => release.draft !== true)) return { why: `${tag} is already published`, published: true };
  const own = releases.filter((release) => release.assets.some((asset) => asset.name === "SHA256SUMS" && asset.digest === `sha256:${sumsDigest}`));
  if (own.length !== 1) return { why: `${tag} has ${releases.length} draft(s), and ${own.length} with the files this run built` };
  return { draft: own[0] };
}

/** What to say and whether the job is red, after changing the title when it may: `{ level, text, red }`. */
export async function retitle(api, { result, version, ...run }) {
  const words = titles(version);
  const failed = result === "failure";
  // "abandoned": what GitHub calls a job no machine took.
  if (result === "cancelled" || result === "abandoned") return { level: "warning", text: "The macOS 27 check didn't run to its end (cancelled, or no machine took it), so the draft's title stays as it is. Re-run that job, or open the app on a Mac with macOS 27, before you publish.", red: false };
  if (result !== "success" && !failed) return { level: "error", text: `The macOS 27 check ended as ${JSON.stringify(result)}, which this doesn't know: the title stays as it is.`, red: true };
  const verdict = failed ? "The macOS 27 check FAILED: do not publish this release." : "The app opened on macOS 27.";
  const { draft, why, published = false } = await ownDraft(api, run);
  if (draft === undefined) return { level: failed || !published ? "error" : "warning", text: `${verdict} No title was changed: ${why}.`, red: failed || !published };
  const title = failed ? words.failed : words.passed;
  // A pass takes away the two warnings above and nothing else: a title a person wrote stays.
  if (!failed && ![words.notOpened, words.failed].includes(draft.name)) return { level: "notice", text: `${verdict} The draft's title has no warning of this workflow's: ${JSON.stringify(draft.name)}.`, red: false };
  const now = await api.retitle(draft.id, title, run.tag);
  if (now.draft !== true) return { level: "error", text: `${verdict} The release was published in the same moment, so its public title is now ${JSON.stringify(title)}: check it.`, red: true };
  return { level: failed ? "error" : "notice", text: `${verdict} The draft's title is now ${JSON.stringify(title)}.`, red: failed };
}

async function main() {
  const { values } = parseArgs({ options: { result: { type: "string" }, version: { type: "string" }, sums: { type: "string" } } });
  const { GITHUB_API_URL: url, GITHUB_REPOSITORY: repo, GITHUB_REF_NAME: tag, GITHUB_SHA: commit, GH_TOKEN: token } = process.env;
  for (const [name, value] of Object.entries({ "--result": values.result, "--version": values.version, "--sums": values.sums, GITHUB_API_URL: url, GITHUB_REPOSITORY: repo, GITHUB_REF_NAME: tag, GITHUB_SHA: commit, GH_TOKEN: token })) {
    if (!value) throw new Error(`${name} is missing`);
  }
  const sumsDigest = crypto.createHash("sha256").update(fs.readFileSync(values.sums)).digest("hex");
  const said = await retitle(github({ url, repo, token }), { result: values.result, version: values.version, tag, commit, sumsDigest });
  console.log(`::${said.level}::${said.text}`);
  if (said.red) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().catch((error) => {
    console.log(`::error::The draft's title could not be set: ${error.message}`);
    process.exitCode = 1;
  });
}
