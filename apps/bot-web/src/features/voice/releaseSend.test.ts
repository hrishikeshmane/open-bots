/**
 * Send when you let go (settings-plus #25): only a real hold of the dictation key, let go, that
 * wrote words into the draft and finished, sends. A tap, a click, a keystroke, a cancel, nothing
 * heard, or the setting off: never.
 */
import { describe, expect, it } from "vite-plus/test";

import { addedWords, isTakeoverKey, RELEASE_SEND_OFF, stepReleaseSend, type ReleaseSendEvent } from "./releaseSend";
import { HOLD_MS } from "./useDictationShortcut";

/** Runs the events in order; returns how many times it said "send". */
function run(events: ReadonlyArray<ReleaseSendEvent>, enabled = true): number {
  let state = RELEASE_SEND_OFF;
  let sends = 0;
  for (const event of events) {
    const next = stepReleaseSend(state, event, enabled);
    state = next.state;
    if (next.send) sends += 1;
  }
  return sends;
}

const press = (at: number): ReleaseSendEvent => ({ type: "press", at });
const release = (at: number): ReleaseSendEvent => ({ type: "release", at });
const commit = (added = true): ReleaseSendEvent => ({ type: "commit", added });
const finished: ReleaseSendEvent = { type: "finished" };
const input: ReleaseSendEvent = { type: "input" };

describe("Send when you let go", () => {
  it("sends once after a real hold, once the words are in", () => {
    expect(run([press(0), release(HOLD_MS + 600), commit(), finished])).toBe(1);
    expect(run([press(1000), release(1000 + HOLD_MS), commit(), finished])).toBe(1);
  });

  it("never sends after a tap (under the hold time)", () => {
    expect(run([press(0), release(HOLD_MS - 1), commit(), finished])).toBe(0);
    expect(run([press(0), release(0), commit(), finished])).toBe(0);
  });

  it("never sends after a click on the mic (no key press at all)", () => {
    expect(run([commit(), finished])).toBe(0);
  });

  it("never sends after a keystroke or a click, during the hold or after it", () => {
    expect(run([press(0), input, release(2000), commit(), finished])).toBe(0);
    expect(run([press(0), release(2000), input, commit(), finished])).toBe(0);
    expect(run([press(0), release(2000), commit(), input, finished])).toBe(0);
  });

  it("never sends when it was cancelled, failed, or heard nothing", () => {
    expect(run([press(0), release(2000), { type: "cancel" }, commit(), finished])).toBe(0);
    expect(run([press(0), release(2000), commit(false), finished])).toBe(0);
    expect(run([press(0), release(2000), finished])).toBe(0);
  });

  it("never sends with the setting off", () => {
    expect(run([press(0), release(2000), commit(), finished], false)).toBe(0);
  });

  it("a hold that didn't start a dictation can't arm a later one started by a click", () => {
    // Held, let go, but the dictation never ran (a consent sheet asked instead): cancel, then a click start.
    expect(run([press(0), release(2000), { type: "cancel" }, commit(), finished])).toBe(0);
    // Held and let go, nothing written; the next dictation (a click) writes: still no send.
    expect(run([press(0), release(2000), finished, commit(), finished])).toBe(0);
  });

  it("sends only once for one hold", () => {
    expect(run([press(0), release(2000), commit(), finished, finished, commit(), finished])).toBe(1);
  });

  it("counts words added, not whitespace or the same text", () => {
    expect(addedWords("", "hello")).toBe(true);
    expect(addedWords("draft", "draft and more")).toBe(true);
    expect(addedWords("draft", "draft ")).toBe(false);
    expect(addedWords("", "   ")).toBe(false);
  });

  it("the chord's own keys and repeats aren't a takeover; any other key is", () => {
    expect(isTakeoverKey({ key: "d", code: "KeyD", repeat: false })).toBe(false);
    expect(isTakeoverKey({ key: "Meta", code: "MetaLeft", repeat: false })).toBe(false);
    expect(isTakeoverKey({ key: "Control", code: "ControlLeft", repeat: false })).toBe(false);
    expect(isTakeoverKey({ key: "a", code: "KeyA", repeat: true })).toBe(false);
    expect(isTakeoverKey({ key: "a", code: "KeyA", repeat: false })).toBe(true);
    expect(isTakeoverKey({ key: "Enter", code: "Enter", repeat: false })).toBe(true);
    expect(isTakeoverKey({ key: "Escape", code: "Escape", repeat: false })).toBe(true);
  });
});
