import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { credentialHint, credentialLookingDirs } from "../src/control/config.mjs";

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
      "~/.corp-sso looks like credentials (cookie); add it to OPEN_BOTS_SECRET_DIRS in /srv/openbots/config/host.env so Bots can't read it",
    );
  });
});
