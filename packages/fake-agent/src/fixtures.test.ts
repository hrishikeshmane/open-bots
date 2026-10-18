import { describe, expect, it } from "vite-plus/test";

import { summarize } from "./dev/projection.ts";
import { FIXTURE_FORMAT, listFixtures, loadFixture, replayFixture, scrubStrings, serializeFixture, type FakeFixture } from "./fixtures.ts";

describe("fixture helpers", () => {
  it("scrubs every string, keys untouched", () => {
    expect(scrubStrings({ a: "/home/me/x", b: ["/home/me"], "/home/me": 1 }, [["/home/me", "/home/user"]])).toEqual({
      a: "/home/user/x",
      b: ["/home/user"],
      "/home/me": 1,
    });
  });

  it("serializes to valid JSON with one stream item per line", () => {
    const fixture = {
      format: FIXTURE_FORMAT,
      script: "s",
      run: "r",
      prompt: "/script s",
      respond: {},
      t3Version: null,
      recordedAt: "2026-10-14T00:00:00.000Z",
      summary: {
        runStatus: "completed",
        itemTypes: [],
        tools: [],
        linkedApprovals: [],
        approvals: 0,
        questions: 0,
        secrets: 0,
        streamingEvents: 0,
      },
      stream: [{ kind: "synchronized" }, { kind: "event", sequence: 1 }],
    } satisfies FakeFixture;
    const text = serializeFixture(fixture);
    expect(JSON.parse(text)).toEqual(fixture);
    expect(text).toContain('\n    {"kind":"synchronized"},\n    {"kind":"event","sequence":1}\n  ]\n}\n');
  });
});

// The recorded fixtures (npm run smoke:fake -- --all --record) replay offline
// to the same feed the recorder saw on the live server.
describe.each(listFixtures())("fixture %s", (name) => {
  it("replays through client-runtime's reducer to its recorded summary", () => {
    const fixture = loadFixture(name);
    const replayed = summarize(replayFixture(fixture));
    expect(replayed.runStatus).toBe(fixture.summary.runStatus);
    expect(replayed.itemTypes).toEqual(fixture.summary.itemTypes);
    expect(replayed.tools).toEqual(fixture.summary.tools);
    expect(replayed.linkedApprovals).toEqual(fixture.summary.linkedApprovals);
  });

  it("starts from an empty thread", () => {
    const first = replayFixture(loadFixture(name), 1);
    expect(first.items).toEqual([]);
    expect(first.runStatus).toBeNull();
  });
});
