import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { redactLog, redactLogLine, serverLogLine, serverLogText, threadFreeLine } from "../src/logRedact.mjs";

describe("openbots logs redacts T3's start banner (fresh-install QA FI-14)", () => {
  // The shape of T3's banner in <state>/logs/t3.log (values made up).
  const banner = [
    "[22:24:04.041] INFO: T3 Code is ready",
    "Token: 3d8f0a5c9e6b4f21a7c0",
    "Pairing URL: http://127.0.0.1:4873/pair#token=3d8f0a5c9e6b4f21a7c0",
    "",
    "  █▀▀▀▀▀█ █ ▄ ▄█ █ ▀▀██ ▄█▀ █▀▀▀▀▀█  ",
    "  █ ███ █ █▀ █▀██▄▀▄▀█▀▄█▀▄ █ ███ █  ",
    "  ▀▀▀▀▀▀▀ █▄▀ █▄█ ▀▄█ ▀▄▀▄█ ▀▀▀▀▀▀▀  ",
    "",
    "GET /api/x Authorization: Bearer abcdefghijklmnop0123",
    "an ordinary line with the word token in it",
  ].join("\n");

  it("hides the token, the link's token and the QR code, and keeps everything else", () => {
    const out = redactLog(banner);
    assert.doesNotMatch(out, /3d8f0a5c9e6b4f21a7c0/);
    assert.doesNotMatch(out, /abcdefghijklmnop0123/);
    assert.doesNotMatch(out, /█/);
    assert.match(out, /^Token: \[redacted\]$/m);
    assert.match(out, /^Pairing URL: http:\/\/127\.0\.0\.1:4873\/pair#token=\[redacted\]$/m);
    assert.equal(out.match(/\[QR code redacted\]/g)?.length, 1, "one line per QR code");
    assert.match(out, /T3 Code is ready/);
    assert.match(out, /an ordinary line with the word token in it/);
    assert.equal(out.split("\n").length, banner.split("\n").length - 2, "the QR rows collapse to one line");
  });

  it("covers the other spellings a link or a header carries", () => {
    assert.equal(redactLogLine("open: http://127.0.0.1:5174/pair?host=x&control=y#token=abc&controlToken=def"), "open: http://127.0.0.1:5174/pair?host=x&control=y#token=[redacted]&controlToken=[redacted]");
    assert.equal(redactLogLine("pairing code: QWERTY12"), "pairing code: [redacted]");
    assert.equal(redactLogLine("credential=xyz"), "credential=xyz", "not after a ? # or &");
    assert.equal(redactLogLine("?code=xyz&state=1"), "?code=[redacted]&state=1");
  });
});

describe("openbots logs says the server's names the way OpenBots does (QA pass 2, B8)", () => {
  // Built at runtime: the copy guard reads strings, and these are T3's own lines.
  const NAME = ["T", "3"].join("");
  it("rewrites T3's product names in its lines, at the start of a line too", () => {
    assert.equal(serverLogLine(`${NAME} Code server is ready.`), "The server is ready.");
    assert.equal(serverLogLine(`[22:24:04.041] INFO: ${NAME} Code is ready`), "[22:24:04.041] INFO: The server is ready");
    assert.equal(serverLogLine(`Note: the ${NAME} server restarted`), "Note: the server restarted");
    assert.equal(serverLogLine(`Shell command executed in a ${NAME} Code terminal`), "Shell command executed in a server terminal");
  });

  it("says the remote link for T3's relay, and no other name for it (QA v0.2, C3; v0.4 bug 12)", () => {
    const connect = "remote link";
    assert.equal(serverLogLine(`[00:09:19.115] INFO (#4659): agent activity publishing standby; waiting for ${NAME} Connect link reconciliation`), `[00:09:19.115] INFO (#4659): agent activity publishing standby; waiting for ${connect} reconciliation`);
    assert.equal(serverLogLine(`Failed to read the ${NAME} Connect link`), `Failed to read the ${connect}`);
    assert.equal(serverLogLine(`Failed to start the stored ${NAME} Connect tunnel`), `Failed to start the stored ${connect} tunnel`);
  });

  it("says the server's runtime binary in a stack frame as the server, line and column kept (QA v0.5 bug 11)", () => {
    const dir = "/home/me/.openbots/runtime/t3-0.0.46-nightly.20261012.3021-linux-x64-glibc-compat";
    assert.equal(serverLogLine(`    at server.startup (file://${dir}/t3.bin:362827:7) {`), "    at server.startup (the server:362827:7) {");
    assert.equal(serverLogLine(`      at file://${dir}/t3.bin:4673:91`), "      at the server:4673:91");
    assert.equal(serverLogLine(`'    at Object.<anonymous> (file://${dir}/t3.bin:256048:15)\\n' +`), "'    at Object.<anonymous> (the server:256048:15)\\n' +");
    assert.equal(serverLogLine("spawned /home/me/.openbots/runtime/t3-0.0.46-linux-x64/t3 serve"), "spawned the server serve");
    assert.doesNotMatch(serverLogText(`boom\n    at file://${dir}/t3.bin:1:2`), /t3\.bin|runtime/);
    // Not the server's binary: kept.
    assert.equal(serverLogLine("read /home/me/runtime/t3-notes/t3.txt"), "read /home/me/runtime/t3-notes/t3.txt");
  });

  it("never touches a bare T3, a T3: token, a key=value field, JSON, quotes, a path or an id (review of fix/v02-copy)", () => {
    for (const line of [
      `command: ls ${NAME}`,
      `Compare ${NAME} and T4`,
      `Bash(ls ${NAME})`,
      `code=${NAME} status=500`,
      `ERR ${NAME}:42`,
      `[${NAME}] boot`,
      `${NAME} is starting on port 4773`,
      `{"app":"${NAME} Code","mode":"${NAME} Connect"}`,
      `app=${NAME} Code`,
      "(Use `t3.bin --trace-warnings ...`)",
      "canUseTool will not be invoked for: mcp__t3-code__*",
      `${NAME}CODE_HOME=/x`,
      `OPEN_BOTS_${NAME}_PORT=4773`,
      `logs in /tmp/${NAME}/logs and ~/${NAME}-state`,
      `wrote ${NAME}.json and ${NAME}-pin.json`,
      `the Bot ran "ls ${NAME}"`,
    ]) {
      assert.equal(serverLogLine(line), line);
    }
    assert.equal(serverLogText(`${NAME} Code server is ready.\nToken: 3d8f0a5c9e6b4f21a7c0`), "The server is ready.\nToken: [redacted]");
  });
});

describe("openbots logs never says the server's word thread (QA v0.5 bug 11)", () => {
  const id = "db7672d9-c507-43a6-a14d-30d48d5f77dc";
  // The shape of the server's log (values made up).
  const log = [
    "[04:36:43.352] WARN (#8998): Provider resume failed; attempting a fresh native session",
    "  {",
    "    driver: 'acpRegistry',",
    `    providerThreadId: 'provider-thread:provider:acpRegistry:native-thread:pending%3Arun%3Athread%3A${id}%3Aordinal%3A1',`,
    `    runId: 'run:thread:${id}:ordinal:3',`,
    "    reason: 'resume_failed',",
    "    errorTag: 'ProviderAdapterResumeThreadError'",
    "  }",
    "    '54_ProjectionThreadsAutoSettleDisabledAt',",
    `      '  [cause]: RuntimeRequestResponseExecutionError: Failed to respond to runtime request runtime-request:x%3Athread%3A${id} on thread ${id} via provider session provider-session:fake:thread:${id}.\\n' +`,
    "[04:37:00.000] INFO: Thread turn started for 2 threads",
  ].join("\n");

  it("leaves out detail lines holding an id, says [id] inside a message and chat for the word, and counts what it left out", () => {
    const out = serverLogText(log);
    assert.doesNotMatch(out, /thread/i);
    assert.match(out, /^    driver: 'acpRegistry',$/m);
    assert.match(out, /^    reason: 'resume_failed',$/m);
    assert.match(out, new RegExp(`request \\[id\\] on chat ${id} via provider session \\[id\\]\\.\\\\n' \\+$`, "m"));
    assert.match(out, /^\[04:37:00\.000\] INFO: Chat turn started for 2 chats$/m);
    assert.match(out, /^\(4 lines of internal ids left out: `logs --raw` shows the log as written\)$/m);
  });

  it("leaves out only id fields: an error's own message and cause keep their reason (review)", () => {
    assert.equal(threadFreeLine("  message: 'Failed to resume thread: claude exited 1 (not logged in)',"), "  message: 'Failed to resume chat: claude exited 1 (not logged in)',");
    assert.equal(threadFreeLine("  cause: ProviderAdapterResumeThreadError: spawn EACCES"), "  cause: [id]: spawn EACCES");
    for (const line of ["    threadId: 'abc',", "    _tag: 'ProviderAdapterResumeThreadError',", "    errorTag: 'ProviderAdapterResumeThreadError'", "    '60_ThreadSnapshotWindowIndexes',"]) assert.equal(threadFreeLine(line), null, line);
    assert.match(serverLogText("  message: 'Failed to resume thread: claude exited 1 (not logged in)',"), /not logged in/);
  });

  it("rewrites only id shapes, never another word with thread in it (review)", () => {
    assert.equal(threadFreeLine("pthread_create failed: Resource temporarily unavailable"), "pthread_create failed: Resource temporarily unavailable");
    assert.equal(threadFreeLine("see run:thread:x and provider-session:a%253Athread%253Ab"), "see [id] and [id]");
  });

  it("keeps a line without the word as it was, and --raw's text (redactLog) as written", () => {
    assert.equal(threadFreeLine("    driver: 'acpRegistry',"), "    driver: 'acpRegistry',");
    assert.equal(threadFreeLine(`    runId: 'run:thread:${id}:ordinal:3',`), null);
    assert.match(redactLog(log), /providerThreadId/);
    assert.doesNotMatch(serverLogText("[04:37:00.000] INFO: ready"), /left out/);
  });
});
