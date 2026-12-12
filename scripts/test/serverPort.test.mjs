// How a QA script reads the server's port from the environment (scripts/lib/serverPort.mjs).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { serverPortFromEnv } from "../lib/serverPort.mjs";

describe("serverPortFromEnv", () => {
  it("reads the current name, else the fallback", () => {
    assert.equal(serverPortFromEnv({ OPEN_BOTS_SERVER_PORT: "5623" }), "5623");
    assert.equal(serverPortFromEnv({}, "4773"), "4773");
  });
  it("refuses the old name alone, naming the new one", () => {
    assert.throws(() => serverPortFromEnv({ OPEN_BOTS_T3_PORT: "4881" }), /set OPEN_BOTS_SERVER_PORT=4881 instead/);
  });
  it("refuses the two names when they disagree, accepts them when they agree", () => {
    assert.throws(() => serverPortFromEnv({ OPEN_BOTS_SERVER_PORT: "5623", OPEN_BOTS_T3_PORT: "4881" }), /disagree/);
    assert.equal(serverPortFromEnv({ OPEN_BOTS_SERVER_PORT: "5623", OPEN_BOTS_T3_PORT: "5623" }), "5623");
  });
});
