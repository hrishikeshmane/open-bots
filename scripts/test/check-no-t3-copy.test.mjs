import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { findRunCopy, findSeatCopy, findT3Copy, findThreadCopy, namesRun, namesSeat, namesT3, namesThread } from "../check-no-t3-copy.mjs";

// Built at runtime so this file holds no such string itself.
const NAME = ["T", "3"].join("");

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-t3-copy-"));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  return root;
}

describe("findT3Copy (the server is an internal abstraction)", () => {
  it("flags a user-facing string, template text and JSX text, never comments or identifiers", () => {
    const root = tree({
      "apps/bot-web/src/Page.tsx": [
        `// ${NAME} in a comment is fine`,
        `/* and ${NAME} here */`,
        `import { make${NAME}Client } from "./x";`,
        `const ${NAME}Runtime = make${NAME}Client();`,
        `export const label = "Open in ${NAME}";`,
        "export const line = `running: " + NAME + " ${version}`;",
        `export function Card() { return <p className="x">The ${NAME} server says hi</p>; }`,
        `const ok = "no mention"; const lower = "${NAME.toLowerCase()} started (pid 4)";`,
        `export const id = "${NAME.toLowerCase()}"; export const pin = "see ${NAME.toLowerCase()}-pin.json";`,
        `export function Row() { return <li data-testid="${NAME.toLowerCase()}-row" className="${NAME.toLowerCase()}">Run <code>npm run ${NAME.toLowerCase()} -- pair</code></li>; }`,
        `export const brand = "Built on ${NAME}Code";`,
      ].join("\n"),
      "packages/bot-kit/src/copy.ts": [
        `// t3-copy-ok: a developer log line`,
        `log("looking at ${NAME} again");`,
        `const shown = "${NAME}'s own UI"; // t3-copy-ok: not shown (why)`,
        `export const error = "${NAME} took too long";`,
      ].join("\n"),
      "apps/openbots/bin/cli.mjs": `say(\`server \${version} is up\`);\nsay("already running: ${NAME} " + v);\n`,
      "apps/bot-web/src/Page.test.tsx": `expect(text).toContain("${NAME}");\n`,
      // The scripts the README has a person run print CLI output too; QA scripts are contributors' only.
      "scripts/setup.mjs": `log("cloning vendor/${NAME.toLowerCase()}code (no network)");\nlog("to work on OpenBots: \`npm run dev\` (a dev ${NAME} on :4773)");\n`,
      "scripts/qa/some-e2e.ts": `log("the ${NAME} server is up");\n`,
    });
    try {
      const found = findT3Copy({ root, internal: new Map() }).map((entry) => `${entry.file}:${entry.line}`);
      assert.deepEqual(found.sort(), [
        "apps/bot-web/src/Page.tsx:5",
        "apps/bot-web/src/Page.tsx:6",
        "apps/bot-web/src/Page.tsx:7",
        "apps/bot-web/src/Page.tsx:8",
        // `npm run t3 -- pair`: the hints say `npm run openbots --` now (fix/cli-polish).
        "apps/bot-web/src/Page.tsx:10",
        "apps/bot-web/src/Page.tsx:11",
        "apps/openbots/bin/cli.mjs:2",
        "packages/bot-kit/src/copy.ts:4",
        "scripts/setup.mjs:2",
      ].sort());
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("is case-insensitive, but leaves command, file and env names as typed", () => {
    const lower = NAME.toLowerCase();
    for (const prose of [`${lower} exited (code 1)`, `could not start ${lower}`, `${NAME}Code`, `${NAME} Code`, `${lower}code is down`, `\`${lower} \``]) {
      assert.equal(namesT3(prose), true, prose);
    }
    // CLI output (fix/cli-polish): the dev script's old name, the old log file, a package spec.
    for (const output of [`npm run ${lower} -- pair`, `npm run -s ${lower} -- status`, `see logs/${lower}.log`, `launcher installed (${lower}@0.0.46)`]) {
      assert.equal(namesT3(output), true, output);
    }
    for (const name of [
      lower,
      `${lower}code`,
      `${lower}-`,
      `see ${lower}-pin.json`,
      `run npm run ${lower}:bump`,
      `the ${lower}-code checkout`,
      `set OPEN_BOTS_${NAME}_PORT`,
      `logs in ~/.${lower}/runtime`,
      `cloning vendor/${lower}code from the main checkout`,
      `https://github.com/pingdotgg/${lower}code.git`,
      `@${lower}code/${lower}-web`,
      `${NAME}CODE_HOME`,
      `GET /.well-known/${lower}/environment`,
    ]) {
      assert.equal(namesT3(name), false, name);
    }
  });

  it("skips the internal-only files it is told about", () => {
    const root = tree({ "apps/bot-web/src/dev/Cases.tsx": `export const a = "${NAME} only in dev";\n` });
    try {
      assert.equal(findT3Copy({ root, internal: new Map() }).length, 1);
      assert.equal(findT3Copy({ root, internal: new Map([["apps/bot-web/src/dev/Cases.tsx", "dev only"]]) }).length, 0);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("finds none in this repository", () => {
    assert.deepEqual(findT3Copy(), []);
  });
});

describe("findThreadCopy (a chat, to a person)", () => {
  it("catches what QA pass 2 found: card footers, page copy, a header label, readiness titles, refusal reasons, CLI output", () => {
    const root = tree({
      "packages/bot-ui/src/chat/Cards.tsx": [
        `export const a = (live) => (live ? null : "Answer it in the thread that asked");`,
        `export function B() { return <p>Waiting for an answer in the original thread</p>; }`,
      ].join("\n"),
      "apps/bot-web/src/features/chat/BotChatPage.tsx": [
        `export const c = "This Bot has no home thread yet.";`,
        `export function D() { return <PageHeader title="Thread" />; }`,
        `export function E() { return <p className="x">Thread not found. It may have been deleted, or it lives on another server.</p>; }`,
        "export const f = (n) => `Its home chat and ${n} other thread${n === 1 ? \"\" : \"s\"}`;",
        "export const counts = (shell) => `${shell.projects.length} projects · ${shell.threads.length} threads`;",
      ].join("\n"),
      "apps/bot-web/src/features/bots/ExportPage.tsx": `export const g = [["Chats", "the home chat and every thread stay on this server"]];\n`,
      "packages/bot-kit/src/readiness/index.ts": `export const h = () => "Thread titles fail until the Bots instance is set up";\n`,
      "packages/t3-adapter/src/editGrant.ts": `export const i = (chat) => (chat === null ? "the thread is not loaded" : null);\n`,
      "apps/openbots/bin/openbots.mjs": "say(`thread titles run on ${id}`);\n",
    });
    try {
      const found = findThreadCopy({ root, internal: new Map() }).map((entry) => `${entry.file}:${entry.line}`);
      assert.deepEqual(found.sort(), [
        "apps/bot-web/src/features/bots/ExportPage.tsx:1",
        "apps/bot-web/src/features/chat/BotChatPage.tsx:1",
        "apps/bot-web/src/features/chat/BotChatPage.tsx:2",
        "apps/bot-web/src/features/chat/BotChatPage.tsx:3",
        "apps/bot-web/src/features/chat/BotChatPage.tsx:4",
        "apps/bot-web/src/features/chat/BotChatPage.tsx:5",
        "apps/openbots/bin/openbots.mjs:1",
        "packages/bot-kit/src/readiness/index.ts:1",
        "packages/bot-ui/src/chat/Cards.tsx:1",
        "packages/bot-ui/src/chat/Cards.tsx:2",
        "packages/t3-adapter/src/editGrant.ts:1",
      ].sort());
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("leaves code identifiers, ids, routes and marked strings alone", () => {
    for (const code of ["thread", "threads", "threads.projects", "thread-removed", "thread.updated", "/threads/$environmentId/$threadId", "t3-adapter:thread-view:", "data-thread-item", "^thread:project:("]) {
      assert.equal(namesThread(code), false, code);
    }
    for (const prose of ["see thread:project:abc in the log", "GET /api/orchestration/threads/x failed", "the uses of ?thread= ids", "mcp__t3-code__t3_thread_send is denied"]) {
      assert.equal(namesThread(prose), false, prose);
    }
    for (const copy of ["Thread", "Threads", "No threads yet", " other threads"]) assert.equal(namesThread(copy), true, copy);
    assert.equal(namesThread("thread", "jsx"), true, "JSX text is always copy");
    const root = tree({
      "packages/bot-kit/src/chat/destination.ts": [`// thread-copy-ok: a Slack thread`, `export const a = "in a thread";`, `export const icon = "thread";`].join("\n"),
      "packages/t3-adapter/src/verify/prompt.ts": `export const b = "send it to the thread";\n`,
    });
    try {
      assert.deepEqual(findThreadCopy({ root }), []);
      assert.equal(findThreadCopy({ root, internal: new Map() }).length, 1, "the harness folder is internal");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("counts a marker only inside a comment, never inside a string (round-4 review)", () => {
    const root = tree({
      "apps/openbots/src/control/copy.mjs": [
        'const a = "Writer has no seat here (seat-copy-ok)";',
        'const b = "Open the thread thread-copy-ok";',
        'const c = "T3 is down t3-copy-ok";',
        'const d = `the thread ${"thread-copy-ok"} is gone`;',
        'const e = "Writer has no seat here"; // seat-copy-ok: a test of the comment form',
        "/* thread-copy-ok: a block comment above */",
        'const f = "Open the thread";',
      ].join("\n"),
    });
    try {
      assert.deepEqual(findSeatCopy({ root, internal: new Map() }).map((entry) => entry.line), [1]);
      assert.deepEqual(findThreadCopy({ root, internal: new Map() }).map((entry) => entry.line), [2, 4]);
      assert.deepEqual(findT3Copy({ root, internal: new Map() }).map((entry) => entry.line), [3]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("catches \"seat\" in a sentence a person reads, never code or a marked string (v0.5 QA)", () => {
    assert.equal(namesSeat("Writer has no seat in this room any more."), true);
    assert.equal(namesSeat("seatOf"), false);
    assert.equal(namesSeat("Seats"), true);
    const root = tree({
      "apps/openbots/src/control/roomHost.mjs": [
        "const a = `${name} has no seat in this room any more.`;",
        'const b = "room-seat";',
        '// seat-copy-ok: another app\'s own words, matched, never shown',
        'const c = /^Your seat type doesn\'t include usage$/;',
      ].join("\n"),
    });
    try {
      assert.deepEqual(findSeatCopy({ root, internal: new Map() }).map((entry) => entry.line), [1]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("catches a sentence's \"thread:\" and a one-word label a person reads, never an id or a key (review of fix/qa-2-ui)", () => {
    assert.equal(namesThread("Reply in the thread: it waits"), true);
    assert.equal(namesThread("see thread:9f1c in the log"), false);
    const root = tree({
      "apps/bot-web/src/Labels.tsx": [
        `export function A() { return <button aria-label="thread" className="capitalize" type="button" />; }`,
        `export const b = { label: "threads", icon: "thread", kind: "thread" };`,
        `export function C(p) { return <span className="capitalize">{p.many ? "threads" : "thread"}</span>; }`,
        `export const d = { title: open ? "thread" : null };`,
        `export const keywords = ["other chats", "threads"];`,
        `export function E() { return <i data-thread="t1" />; }`,
      ].join("\n"),
    });
    try {
      const found = findThreadCopy({ root, internal: new Map() }).map((entry) => `${entry.line} ${entry.text}`);
      assert.deepEqual(found, ["1 thread", "2 threads", "3 threads", "3 thread", "4 thread"]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("finds none in this repository", () => {
    assert.deepEqual(findThreadCopy(), []);
  });
});

describe("findRunCopy (\"run\" is a routine's word, never a Bot's turn)", () => {
  it("catches what QA v0.2 found, in strings, JSX text and across a template's parts", () => {
    const root = tree({
      "apps/bot-web/src/features/roster/RosterOverlay.tsx": "export function A() { return <p>Each stops like its chat's Stop button: the current run ends.</p>; }\n",
      "apps/bot-web/src/features/chat/CardLink.tsx": 'export const b = () => "This request closed when the run stopped.";\n',
      "apps/bot-web/src/features/details/OverviewSection.tsx": "export const c = (n) => `${n} runs · tokens not reported`;\n",
      "packages/bot-ui/src/chat/Row.tsx": 'export const d = "1 run · last week";\n',
    });
    try {
      assert.deepEqual([...new Set(findRunCopy({ root, internal: new Map() }).map((entry) => entry.file))].sort(), [
        "apps/bot-web/src/features/chat/CardLink.tsx",
        "apps/bot-web/src/features/details/OverviewSection.tsx",
        "apps/bot-web/src/features/roster/RosterOverlay.tsx",
        "packages/bot-ui/src/chat/Row.tsx",
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("also catches \"this run\" and \"a run\" (review of fix/v02-copy)", () => {
    for (const text of ["It stopped this run.", "A push when a run you started finishes"]) assert.equal(namesRun(text), true, text);
  });

  it("leaves the verb, routine copy, routine screens and marked lines alone", () => {
    for (const text of ["Bots can run · 2 to review", "Run now", "It runs on this model", "Routine run · Today 7:30 AM", "Paused by today's automatic-run limit", "the routine's runs"]) assert.equal(namesRun(text), false, text);
    const root = tree({
      "apps/bot-web/src/features/details/RoutineDialog.tsx": 'export const a = "Each run starts its own chat; the run is a fire";\n',
      "apps/bot-web/src/features/details/ChatsSection.tsx": ["// run-copy-ok: a routine's runs", "export const b = (n) => `${n} runs · last week`;"].join("\n"),
    });
    try {
      assert.deepEqual(findRunCopy({ root }), []);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("finds none in this repository", () => {
    assert.deepEqual(findRunCopy(), []);
  });
});
