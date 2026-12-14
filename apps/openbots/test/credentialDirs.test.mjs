import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { credentialHint, credentialLines, credentialLookingDirs } from "../src/control/config.mjs";

const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

describe("credentialLookingDirs (review M1)", () => {
  it("names credential-looking folders Bots may still read, and none that are denied", () => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-credential-dirs-")));
    roots.push(home);
    const touch = (rel) => {
      fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
      fs.writeFileSync(path.join(home, rel), "x");
    };
    touch(".corp-login/cookie"); // a cookie inside: flagged
    touch(".cache/vendor-cli/credentials"); // under an XDG dir: flagged
    touch(".oci/config"); // a cloud CLI's folder: flagged by name
    fs.mkdirSync(path.join(home, ".auth-helper")); // the folder's own name says auth
    touch(".ssh/id_ed25519"); // HOST_SECRET_DIRS: never listed
    touch(".denied-tool/token"); // in $OPEN_BOTS_SECRET_DIRS: never listed
    touch(".editor/settings.json"); // nothing credential-looking
    touch("notes/token.txt"); // not a dot folder
    touch(".state-root/secret"); // the state root (skip)
    const found = credentialLookingDirs({ home, env: { OPEN_BOTS_SECRET_DIRS: ".denied-tool" }, skip: [path.join(home, ".state-root")] });
    assert.deepEqual(
      found.map(({ dir, why }) => [path.relative(home, dir), why]).sort(),
      [[".auth-helper", ".auth-helper"], [".cache/vendor-cli", "credentials"], [".corp-login", "cookie"], [".oci", ".oci"]],
    );
    assert.equal(
      credentialHint({ dir: path.join(home, ".corp-sso"), why: "cookie" }, { short: (p) => p.replace(home, "~"), hostEnv: "/srv/openbots/config/host.env" }),
      "~/.corp-sso looks like credentials (it holds \"cookie\"); add it to OPEN_BOTS_SECRET_DIRS in /srv/openbots/config/host.env so Bots can't read it",
    );
  });

  it("status says many as one line, and --verbose gives each and the host.env line that keeps Bots out (mac-pass: 15 made a wall)", () => {
    const home = "/home/sam";
    const short = (p) => p.replace(home, "~");
    const hostEnv = "/home/sam/.openbots/config/host.env";
    const found = Array.from({ length: 15 }, (_, i) => ({ dir: `${home}/.tool-${i}`, why: "token" }));
    const lines = credentialLines(found, { short, hostEnv, home });
    assert.deepEqual(lines, ["! 15 folders in your home look like sign-ins Bots could still read (~/.tool-0, ~/.tool-1, ~/.tool-2 and 12 more): `openbots status --verbose` lists each, with the line for ~/.openbots/config/host.env that keeps Bots out"]);
    const verbose = credentialLines(found, { short, hostEnv, home, verbose: true, existing: ".corp-sso" });
    assert.equal(verbose.length, 2 + 15, "the summary, the line, then every folder: nothing of the information is dropped");
    assert.match(verbose[0], /^! 15 folders in your home look like sign-ins Bots could still read\. To keep Bots out of all of them, put this line in ~\/\.openbots\/config\/host\.env/);
    assert.equal(verbose[1], `    OPEN_BOTS_SECRET_DIRS=.corp-sso:${found.map((_, i) => `.tool-${i}`).join(":")}`, "what is already denied stays in the line");
    assert.equal(verbose[2], '    ~/.tool-0 (it holds "token")');
    // A folder found by its own name says so, never its name again (qa-2 g-19).
    assert.equal(credentialLines([{ dir: `${home}/.oci`, why: ".oci" }, ...found.slice(0, 1)], { short, hostEnv, home, verbose: true }).at(-2), "    ~/.oci (its name)");
    // One folder: the one hint, as before; none: nothing.
    assert.deepEqual(credentialLines(found.slice(0, 1), { short, hostEnv, home }), [`! ${credentialHint(found[0], { short, hostEnv })}`]);
    assert.deepEqual(credentialLines([], { short, hostEnv, home }), []);
  });
});
