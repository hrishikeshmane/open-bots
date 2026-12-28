// The title of a draft release after the macOS 27 check (scripts/release/title.mjs), run as the
// workflow runs it, against a stand-in for GitHub's API on this computer. No real release is touched.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { titles } from "../release/title.mjs";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "release", "title.mjs");
const REPO = "someone/openbots";
const TAG = "v1.2.3";
const COMMIT = "c".repeat(40);
const OTHER = "d".repeat(40);
const TAG_OBJECT = "a".repeat(40);
const SUMS = `${"1".repeat(64)}  openbots-1.2.3.tgz\n`;
const digest = (text) => `sha256:${crypto.createHash("sha256").update(text).digest("hex")}`;
const { notOpened, failed, passed } = titles("1.2.3");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-title-"));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const sumsFile = path.join(scratch, "SHA256SUMS");
fs.writeFileSync(sumsFile, SUMS);

const release = (more = {}) => ({ id: 7, tag_name: TAG, name: notOpened, body: "the notes", draft: true, assets: [{ name: "openbots-1.2.3.tgz", digest: digest("x") }, { name: "SHA256SUMS", digest: digest(SUMS) }], ...more });

/** Runs the script against `releases` (changed in place, as GitHub would). `onPatch(release)`: before a change is made. */
async function run(result, releases, { commit = COMMIT, annotated = true, onPatch = () => {}, status = null } = {}) {
  const asked = [];
  const server = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    asked.push({ method: request.method, url: request.url, token: request.headers.authorization, body: body === "" ? null : JSON.parse(body) });
    const answer = (value, code = 200) => response.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (status !== null) return answer({}, status);
    const { pathname, searchParams } = new URL(request.url, "http://x");
    const at = pathname.slice(`/repos/${REPO}/`.length);
    if (request.method === "GET" && at === `git/ref/tags/${TAG}`) return answer({ object: annotated ? { type: "tag", sha: TAG_OBJECT } : { type: "commit", sha: commit } });
    if (request.method === "GET" && at === `git/tags/${TAG_OBJECT}`) return answer({ object: { type: "commit", sha: commit } });
    if (request.method === "GET" && at === "releases") return answer(releases.slice((Number(searchParams.get("page")) - 1) * 100, Number(searchParams.get("page")) * 100));
    const one = releases.find((each) => at === `releases/${each.id}`);
    // As GitHub does: a draft changed without its tag loses it.
    if (request.method === "PATCH" && one) return onPatch(one), Object.assign(one, one.draft ? { tag_name: "untagged-0" } : {}, JSON.parse(body)), answer(one);
    return answer({}, 404);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const env = { PATH: process.env.PATH, GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`, GITHUB_REPOSITORY: REPO, GITHUB_REF_NAME: TAG, GITHUB_SHA: COMMIT, GH_TOKEN: "stand-in" };
  const child = spawn(process.execPath, [SCRIPT, "--result", result, "--version", "1.2.3", "--sums", sumsFile], { env, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (said += chunk));
  const code = await new Promise((resolve) => child.once("close", resolve));
  server.close();
  return { code, said, asked, writes: asked.filter((each) => each.method !== "GET") };
}

describe("a draft release's title after the macOS 27 check", () => {
  it("passed: the warning goes, and nothing but the title and the draft's own tag is sent", async () => {
    const releases = [release({ id: 9, tag_name: "v1.2.2", draft: false, name: "OpenBots 1.2.2" }), release()];
    const before = structuredClone(releases);
    const { code, said, writes } = await run("success", releases);
    assert.equal(code, 0, said);
    assert.deepEqual(writes.map(({ method, url, body }) => ({ method, url, body })), [{ method: "PATCH", url: `/repos/${REPO}/releases/7`, body: { name: passed, tag_name: TAG } }]);
    assert.deepEqual(releases, [before[0], { ...before[1], name: passed }]);
  });

  it("failed: the title says so and not to publish, never as a missing machine, and the job is red", async () => {
    const releases = [release()];
    const { code, said } = await run("failure", releases);
    assert.equal(code, 1);
    assert.equal(releases[0].name, failed);
    assert.match(failed, /FAILED, do not publish/);
    assert.doesNotMatch(failed, /NOT opened/);
    assert.match(said, /^::error::The macOS 27 check FAILED: do not publish/);
  });

  it("cancelled, or no machine took it (GitHub says cancelled, or abandoned): GitHub isn't even asked", async () => {
    for (const [name, result] of [[notOpened, "cancelled"], [failed, "cancelled"], [notOpened, "abandoned"], [failed, "abandoned"]]) {
      const releases = [release({ name })];
      const { code, said, asked } = await run(result, releases);
      assert.equal(code, 0);
      assert.deepEqual(asked, []);
      assert.equal(releases[0].name, name, "a failed check stays failed when its re-run gets no machine");
      assert.match(said, /^::warning::.*no machine took it/);
    }
  });

  it("a re-run that passes takes a failure's title away; a title a person wrote stays", async () => {
    const releases = [release({ name: failed })];
    assert.equal((await run("success", releases)).code, 0);
    assert.equal(releases[0].name, passed);
    const own = [release({ name: "OpenBots 1.2.3, the spring one" })];
    const { code, writes } = await run("success", own);
    assert.deepEqual([code, writes], [0, []]);
  });

  it("already published: left alone, whatever the check said", async () => {
    for (const [result, red] of [["success", 0], ["failure", 1]]) {
      // A leftover draft of the same tag beside it changes nothing.
      for (const releases of [[release({ draft: false })], [release(), release({ id: 8, draft: false })]]) {
        const { code, said, writes } = await run(result, releases);
        assert.deepEqual([code, writes], [red, []], said);
        assert.match(said, /v1\.2\.3 is already published/);
      }
    }
  });

  it("another commit's draft: left alone, by where the tag points and by the files it holds", async () => {
    for (const result of ["success", "failure"]) {
      for (const annotated of [true, false]) {
        const moved = await run(result, [release()], { commit: OTHER, annotated });
        assert.deepEqual([moved.code, moved.writes], [1, []]);
        assert.match(moved.said, new RegExp(`points at ${OTHER} now, not at this run's commit ${COMMIT}`));
      }
      for (const releases of [[release({ assets: [{ name: "SHA256SUMS", digest: digest("another build's") }] })], [release({ assets: [] })], [release({ tag_name: "v1.2.4" })], [], [release(), release({ id: 8 })]]) {
        const { code, said, writes } = await run(result, releases);
        assert.deepEqual([code, writes], [1, []], said);
        assert.match(said, /with the files this run built/);
      }
    }
  });

  it("finds the draft on a later page, with a tag that has no object of its own", async () => {
    const releases = [...Array.from({ length: 100 }, (_, index) => release({ id: 100 + index, tag_name: `v0.0.${index}`, draft: false })), release()];
    assert.equal((await run("success", releases, { annotated: false })).code, 0);
    assert.equal(releases.at(-1).name, passed);
  });

  it("published in the very moment of the change: red, and said", async () => {
    const { code, said } = await run("success", [release()], { onPatch: (one) => (one.draft = false) });
    assert.equal(code, 1);
    assert.match(said, /published in the same moment/);
  });

  it("GitHub refusing, or a result this doesn't know: red, nothing changed, and the token is never said", async () => {
    const refused = await run("success", [release()], { status: 403 });
    assert.equal(refused.code, 1);
    assert.match(refused.said, /GitHub answered 403/);
    const unknown = await run("skipped", [release()]);
    assert.deepEqual([unknown.code, unknown.asked], [1, []]);
    for (const { said } of [refused, unknown]) assert.doesNotMatch(said, /stand-in/);
  });
});
