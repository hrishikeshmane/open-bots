import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { redactLog, redactLogLine, redactShared, serverLogLine, serverLogText, threadFreeLine } from "../src/logRedact.mjs";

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

  it("covers JSON and logged fields, URL-encoded links, cookies and device tokens (sec-beta P3)", () => {
    assert.equal(redactLogLine('{"controlToken":"c0ffee1234","url":"http://x"}'), '{"controlToken":"[redacted]","url":"http://x"}');
    assert.equal(redactLogLine('{ "pairingToken" : "a\\"b", "ok": true }'), '{ "pairingToken" : "[redacted]", "ok": true }');
    assert.equal(redactLogLine("  controlToken: 'c0ffee1234',"), "  controlToken: '[redacted]',");
    assert.equal(redactLogLine("next=%2Fpair%23token%3Dabc123%26controlToken%3Ddef456%26x%3D1"), "next=%2Fpair%23token%3D[redacted]%26controlToken%3D[redacted]%26x%3D1");
    assert.equal(redactLogLine("open: /pair#token=abc&controlTicket=t1ck3t"), "open: /pair#token=[redacted]&controlTicket=[redacted]");
    assert.equal(redactLogLine("GET / cookie: sid=s3cr3t; theme=dark"), "GET / cookie: [redacted]");
    assert.equal(redactLogLine("Set-Cookie: sid=s3cr3t; HttpOnly"), "Set-Cookie: [redacted]");
    assert.equal(redactLogLine(`device obd_dev_0123456789abcdef.${"A".repeat(43)} claimed`), "device obd_[redacted] claimed");
    assert.equal(redactLogLine(`browser obb_brw_0123456789abcdef.${"A".repeat(43)} redeemed`), "browser obb_[redacted] redeemed");
    assert.equal(redactLogLine('{"name":"Ana","count":3}'), '{"name":"Ana","count":3}', "other fields stay");
    assert.equal(redactLogLine("  code: 'ENOENT',"), "  code: 'ENOENT',", "an error's code stays");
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

describe("redactShared: what a tester pastes into a public bug report", () => {
  const opts = { homes: ["/home/ana", "/local/home/ana"], hostnames: ["dev-box-7f3a.corp.example.com"] };

  it("turns the home folder (both spellings) into ~ and another user's into /home/<user>", () => {
    const out = redactShared("state /local/home/ana/.openbots (in it)\nstate /home/ana/.openbots; server data /home/bo/t3\n/Users/cy/x and /home/anabel/y", opts);
    assert.equal(out, "state ~/.openbots (in it)\nstate ~/.openbots; server data /home/<user>/t3\n/Users/<user>/x and /home/<user>/y");
  });

  it("hides another account's home: Linux, macOS, /local/home, /var/home, WSL", () => {
    const cases = [
      ["server data /home/bo/t3", "server data /home/<user>/t3"],
      ["at /Users/cy/Library/x", "at /Users/<user>/Library/x"],
      ["at /local/home/bo/.openbots", "at /local/home/<user>/.openbots"],
      ["at /var/home/bo/.openbots", "at /var/home/<user>/.openbots"],
      ["copied to /mnt/c/Users/Cy Doe/x", "copied to /mnt/c/Users/<user> Doe/x"],
      ["copied to /mnt/d/Users/cy/x", "copied to /mnt/d/Users/<user>/x"],
      ["on /System/Volumes/Data/Users/cy/x", "on /System/Volumes/Data/Users/<user>/x"],
      // After every character a path can follow in a log or a command line.
      ['OPEN_BOTS_HOME=/home/bo/x "/home/bo/y" \'/home/bo/z\' `/home/bo/q` (/home/bo/w) [/home/bo/v] </home/bo/u> a,/home/bo/t;/home/bo/s', 'OPEN_BOTS_HOME=/home/<user>/x "/home/<user>/y" \'/home/<user>/z\' `/home/<user>/q` (/home/<user>/w) [/home/<user>/v] </home/<user>/u> a,/home/<user>/t;/home/<user>/s'],
      ["PATH=/usr/bin:/home/bo/bin file:///home/bo/a.html", "PATH=/usr/bin:/home/<user>/bin file:///home/<user>/a.html"],
      ["/home/bo at the start\n/Users/cy on the next line", "/home/<user> at the start\n/Users/<user> on the next line"],
    ];
    for (const [text, want] of cases) assert.equal(redactShared(text, opts), want, text);
  });

  it("hides a home wherever it sits in the text, whatever comes before it: the name never gets through", () => {
    // Each of these let a name through when the pattern matched only where a path starts.
    const cases = [
      ["/export/home/bo/notes", "/export/home/<user>/notes"],
      ["/net/fileserver/home/bo/notes", "/net/fileserver/home/<user>/notes"],
      ["/nfs/home/bo", "/nfs/home/<user>"],
      ["/data/home/bo/x", "/data/home/<user>/x"],
      ["/u/home/bo", "/u/home/<user>"],
      ["/proc/4242/root/home/bo/x", "/proc/4242/root/home/<user>/x"],
      ["/Volumes/Macintosh HD/Users/bo/x", "/Volumes/Macintosh HD/Users/<user>/x"],
      ["cc -I/home/bo/include -L/home/bo/lib", "cc -I/home/<user>/include -L/home/<user>/lib"],
      ["node x.js >/home/bo/out.log", "node x.js >/home/<user>/out.log"],
      ["tar -C/home/bo -xf a.tgz", "tar -C/home/<user> -xf a.tgz"],
      ["{/home/bo/a,/home/bo/b}", "{/home/<user>/a,/home/<user>/b}"],
    ];
    for (const [text, want] of cases) {
      assert.equal(redactShared(text, opts), want, text);
      assert.doesNotMatch(redactShared(text, opts), /\bbo\b/, text);
    }
    // A folder merely named home is hidden like a home (a garbled folder is not the harm; a name is).
    assert.equal(redactShared("/srv/state/home/app/current", opts), "/srv/state/home/<user>/current");
  });

  it("hides this computer's name, short or full, and any tailnet name", () => {
    const out = redactShared("host dev-box-7f3a.corp.example.com (dev-box-7f3a) remote access: on, https://box.tail1234.ts.net\nmy-dev-box-7f3a-2 stays", opts);
    assert.equal(out, "host <this computer> (<this computer>) remote access: on, https://<tailnet name>\nmy-dev-box-7f3a-2 stays");
  });

  it("still redacts secrets, and leaves ordinary words and short or local names alone", () => {
    assert.match(redactShared("open: http://127.0.0.1:5394/pair#token=ABCDEF123456&controlToken=xyz", opts), /#token=\[redacted\]&controlToken=\[redacted\]$/);
    assert.equal(redactShared("server at http://127.0.0.1:4993 on localhost, box", { homes: ["/"], hostnames: ["localhost", "box"] }), "server at http://127.0.0.1:4993 on localhost, box");
  });
});

describe("openbots logs shows OpenBots' words after a fresh start, not the server's start noise (qa-2 g-05)", () => {
  // Built at runtime: the copy guard reads strings, and these are the server's own lines.
  const NAME = ["T", "3"].join("");
  const SCHEME = `${NAME.toLowerCase()}code`;
  const ENV = `${NAME}CODE_OTEL_SDK_DISABLED`;
  const runtime = `/home/me/.openbots/runtime/${NAME.toLowerCase()}-0.1.15-linux-x64-glibc-compat`;
  const names = Array.from({ length: 65 }, (_, index) => `${index + 1}_${index % 3 === 0 ? "ProjectionThreads" : "Projection"}Step${index}`);
  // The shape of a fresh start's server.log (values and paths made up).
  const log = [
    "",
    `=== 2026-12-13T21:16:46.923Z starting ${runtime}/${NAME.toLowerCase()}.bin serve --host 127.0.0.1 --port 4873 --base-dir /home/me/.openbots/${NAME.toLowerCase()}`,
    "[21:16:48.803] INFO (#35): Agent scopes are off: XDG_RUNTIME_DIR is not set",
    `[21:16:48.815] WARN (#27): ${ENV} is set, so no telemetry is exported, whatever configured it`,
    "[21:16:48.975] INFO (#27): Running database migrations",
    "[21:16:49.590] INFO (#27): Migrations ran successfully",
    "  migrations: [",
    ...names.map((name) => `    '${name}',`),
    "    ... 33 more items",
    "  ]",
    "[21:16:50.393] INFO (#615): Listening on http://127.0.0.1:4873",
    `${NAME} Code server is ready.`,
    "Connection string: http://127.0.0.1:4873",
    "Token: 3d8f0a5c9e6b4f21a7c0",
    "Pairing URL: http://127.0.0.1:4873/pair#token=3d8f0a5c9e6b4f21a7c0",
    `App link: ${SCHEME}://pair?pairingUrl=http%3A%2F%2F127.0.0.1%3A4873%2Fpair%23token%3D3d8f0a5c9e6b4f21a7c0`,
    "",
    " ".repeat(37),
    "  █▀▀▀▀▀█ █ ▄ ▄█ █ ▀▀██ ▄█▀ █▀▀▀▀▀█  ",
    "  ▀▀▀▀▀▀▀ █▄▀ █▄█ ▀▄█ ▀▄▀▄█ ▀▀▀▀▀▀▀  ",
    " ".repeat(37),
    "",
    "",
    "[21:17:02.100] INFO (#700): a later line",
  ].join("\n");

  it("folds the migrations, the app link, the telemetry switch, the start header and the QR block, and keeps the secrets out", () => {
    const out = serverLogText(log);
    assert.equal(
      out,
      [
        "",
        "=== 2026-12-13T21:16:46.923Z starting the server on http://127.0.0.1:4873",
        "[21:16:48.803] INFO (#35): Agent scopes are off: XDG_RUNTIME_DIR is not set",
        "[21:16:48.815] WARN (#27): Telemetry is off, so none is sent",
        "[21:16:49.590] INFO (#27): Prepared the database (98 steps)",
        "[21:16:50.393] INFO (#615): Listening on http://127.0.0.1:4873",
        "The server is ready.",
        "Connection string: http://127.0.0.1:4873",
        "Token: [redacted]",
        "Pairing URL: http://127.0.0.1:4873/pair#token=[redacted]",
        "  [QR code redacted]",
        "[21:17:02.100] INFO (#700): a later line",
      ].join("\n"),
    );
    assert.doesNotMatch(out, new RegExp(`${NAME}|${SCHEME}|thread|left out`, "i"));
  });

  it("keeps --raw's text (redactLog) as written, with its secrets redacted", () => {
    const raw = redactLog(log);
    assert.match(raw, /Running database migrations/);
    assert.match(raw, /'4_ProjectionThreadsStep3',/);
    assert.match(raw, new RegExp(`App link: ${SCHEME}://`));
    assert.match(raw, new RegExp(`${ENV} is set`));
    assert.match(raw, /--base-dir /);
    assert.doesNotMatch(raw, /3d8f0a5c9e6b4f21a7c0/);
  });

  it("folds a list the tail starts inside, a short list, a restart's progress lines, and keeps an unfinished run", () => {
    assert.equal(serverLogText(["    '97_IssueTrackerBindings',", "    '98_ProjectionThreadsX',", "    ... 2 more items", "  ]", "[x] INFO: next"].join("\n")), "  … prepared the database (4 steps)\n[x] INFO: next");
    assert.equal(serverLogText(["[x] INFO (#2): Migrations ran successfully", "  migrations: [ '101_ProjectionThreadsA' ]", "[x] INFO: next"].join("\n")), "[x] INFO (#2): Prepared the database (1 step)\n[x] INFO: next");
    const restart = ["[x] INFO (#2): Running database migrations", "[x] INFO (#2): Upgrading database (1 of 2)", "  migration: '101_A'", "  progress: '1 of 2'", "[x] INFO (#2): Upgrading database (2 of 2)", "  migration: '102_B'", "  progress: '2 of 2'", "[x] INFO (#2): Migrations ran successfully", "  migrations: [ '101_A', '102_B' ]", "[x] INFO: next"];
    assert.equal(serverLogText(restart.join("\n")), "[x] INFO (#2): Prepared the database (2 steps)\n[x] INFO: next");
    const failed = ["[x] INFO (#2): Running database migrations", "[x] ERROR (#2): migration 101 failed: disk full"];
    assert.equal(serverLogText(failed.join("\n")), failed.join("\n"));
  });

  it("says a stack frame inside the server's runtime copy as the server", () => {
    assert.equal(serverLogLine(`    at f (file://${runtime}/server-C0-zsrJx.mjs:88:999)`), "    at f (the server:88:999)");
  });
});
