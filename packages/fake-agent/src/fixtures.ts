/**
 * Recorded T3 event streams of fake-agent script runs
 * (`packages/fake-agent/fixtures/<script>.<run>.json`, written by
 * `npm run smoke:fake -- --all --record`). Each fixture holds the exact
 * `orchestration.subscribeThread` items the server sent (wire JSON from the
 * adapter's `recordThread`, one per line), starting with the snapshot of the
 * still-empty thread. Replaying goes through `@open-bots/t3-adapter/fixtures`
 * (T3's own reducer inside the adapter) into the adapter's plain ThreadView,
 * the same type the live chat slice renders; the recorder checks with the
 * adapter's `replayMismatch` that the replay equals the server's final state
 * before it writes a file.
 *
 *   import { loadFixture, replayFixture } from "@open-bots/fake-agent/fixtures";
 *   const view = replayFixture(loadFixture("demo.accept"));
 *   view.items  // feed rows, as the chat slice would hold them
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { fileURLToPath } from "node:url";

import { replayThreadStream, type ThreadView } from "@open-bots/t3-adapter/fixtures";

export type { ThreadItemView, ThreadQuestionView, ThreadView } from "@open-bots/t3-adapter/fixtures";

export const FIXTURE_FORMAT = "open-bots/fake-agent-fixture@1";

export const FIXTURE_DIR = NodePath.join(
  NodePath.dirname(NodeFS.realpathSync(fileURLToPath(import.meta.url))),
  "..",
  "fixtures",
);

export interface FixtureSummary {
  readonly runStatus: string | null;
  readonly itemTypes: ReadonlyArray<string>;
  readonly tools: ReadonlyArray<string>;
  readonly linkedApprovals: ReadonlyArray<string>;
  readonly approvals: number;
  readonly questions: number;
  readonly secrets: number;
  readonly streamingEvents: number;
}

export interface FakeFixture {
  readonly format: typeof FIXTURE_FORMAT;
  readonly script: string;
  readonly run: string;
  readonly prompt: string;
  readonly respond: unknown;
  readonly t3Version: string | null;
  readonly recordedAt: string;
  readonly summary: FixtureSummary;
  /** Wire JSON `subscribeThread` items; the first is a snapshot. */
  readonly stream: ReadonlyArray<unknown>;
}

export function listFixtures(dir: string = FIXTURE_DIR): ReadonlyArray<string> {
  try {
    return NodeFS.readdirSync(dir)
      .filter((file) => file.endsWith(".json"))
      .map((file) => file.replace(/\.json$/, ""))
      .sort();
  } catch {
    return [];
  }
}

/** Loads `<dir>/<name>.json`, e.g. `loadFixture("demo.accept")`. */
export function loadFixture(name: string, dir: string = FIXTURE_DIR): FakeFixture {
  const fixture = JSON.parse(NodeFS.readFileSync(NodePath.join(dir, `${name}.json`), "utf8")) as FakeFixture;
  if (fixture.format !== FIXTURE_FORMAT) throw new Error(`${name}: not a ${FIXTURE_FORMAT} file`);
  return fixture;
}

/**
 * The thread view after the recorded stream (or its first `upTo` items, to look
 * at intermediate states such as a pending approval).
 */
export function replayFixture(fixture: Pick<FakeFixture, "stream">, upTo: number = fixture.stream.length): ThreadView {
  const view = replayThreadStream(fixture.stream, upTo);
  if (view === null) throw new Error("the fixture has no snapshot");
  return view;
}

/** Replaces machine-specific substrings (home dir, workspace, instance id) in every string. */
export function scrubStrings(value: unknown, replacements: ReadonlyArray<readonly [string, string]>): unknown {
  if (typeof value === "string") {
    return replacements.reduce((text, [from, to]) => (from.length === 0 ? text : text.split(from).join(to)), value);
  }
  if (Array.isArray(value)) return value.map((entry) => scrubStrings(entry, replacements));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, scrubStrings(entry, replacements)]),
    );
  }
  return value;
}

/** Pretty header, one stream item per line: small, valid JSON with readable diffs. */
export function serializeFixture(fixture: FakeFixture): string {
  const { stream, ...head } = fixture;
  const header = JSON.stringify(head, null, 2).replace(/\n}$/, "");
  const items = stream.map((item) => `    ${JSON.stringify(item)}`).join(",\n");
  return `${header},\n  "stream": [\n${items}\n  ]\n}\n`;
}
