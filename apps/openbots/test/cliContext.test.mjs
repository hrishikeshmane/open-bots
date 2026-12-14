import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createCliContext } from "../src/cli/context.mjs";

const portsOf = (t3, web, control) => ({ t3: { port: t3, source: "default" }, web: { port: web, source: "default" }, control: { port: control, source: "default" } });

describe("the openbots command's shared state (src/cli/context.mjs)", () => {
  it("names the ports and URLs of whatever ports it holds now: a first start or a set-aside variable replaces them", () => {
    const cli = createCliContext(["node", "openbots", "status"], {}, { version: "1.2.3" });
    cli.ports = portsOf(4801, 4802, 4803);
    assert.deepEqual([cli.t3Port, cli.webPort, cli.ctlPort, cli.t3Url, cli.webUrl], [4801, 4802, 4803, "http://127.0.0.1:4801", "http://127.0.0.1:4802"]);
    cli.ports = { ...cli.ports, t3: { port: 4811, source: "recorded" }, web: { port: 4812, source: "recorded" } };
    assert.deepEqual([cli.t3Port, cli.webPort, cli.ctlPort, cli.t3Url, cli.webUrl], [4811, 4812, 4803, "http://127.0.0.1:4811", "http://127.0.0.1:4812"]);
  });

  it("reads --verbose and the dev spelling from the arguments before the options are parsed", () => {
    assert.equal(createCliContext(["node", "openbots", "status", "--verbose"], {}, { version: "1" }).verbose, true);
    assert.equal(createCliContext(["node", "openbots", "--dev", "status"], {}, { version: "1" }).cliWords("run `openbots start`"), "run `npm run openbots -- start`");
    assert.equal(createCliContext(["node", "openbots", "status"], { OPEN_BOTS_DEV: "1" }, { version: "1" }).devCli, true);
    assert.equal(createCliContext(["node", "openbots", "status"], {}, { version: "1" }).cliWords("run `openbots start`"), "run `openbots start`");
  });
});
