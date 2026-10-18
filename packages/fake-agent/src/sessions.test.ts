import { describe, expect, it } from "vite-plus/test";

import { SessionRegistry } from "./sessions.ts";

describe("SessionRegistry", () => {
  it("gives every session a unique id, and every prompt unique item ids, across registries (processes)", () => {
    const first = new SessionRegistry();
    const second = new SessionRegistry();
    const a = first.create("/w");
    const b = second.create("/w");
    expect(a.id).toMatch(/^fake-session-[0-9a-f-]{36}$/);
    expect(a.id).not.toBe(b.id);
    expect(first.startPrompt(a.id, "/w").idPrefix).not.toBe(second.startPrompt(b.id, "/w").idPrefix);
    expect(first.startPrompt(a.id, "/w").idPrefix).toBe(`fake-${a.token}-2`);
  });

  it("cancels the prompt running now, and a later prompt cannot revive it", () => {
    const registry = new SessionRegistry();
    const session = registry.create("/w");
    const stopped = registry.startPrompt(session.id, "/w");
    expect(registry.cancel(session.id)).toBe(true);
    registry.finishPrompt(session, stopped.running);
    const next = registry.startPrompt(session.id, "/w");
    expect(stopped.running.cancelled).toBe(true);
    expect(next.running.cancelled).toBe(false);
    expect(next.superseded).toBe(false);
    // A cancel that arrives late (the stopped prompt is done) cannot touch the new one.
    registry.finishPrompt(session, stopped.running);
    expect(next.running.cancelled).toBe(false);
  });

  it("ends a still-running prompt when a newer one starts in the same session", () => {
    const registry = new SessionRegistry();
    const session = registry.create("/w");
    const old = registry.startPrompt(session.id, "/w");
    const next = registry.startPrompt(session.id, "/w");
    expect(next.superseded).toBe(true);
    expect(old.running.cancelled).toBe(true);
    // The old prompt finishing late must not clear the newer prompt's marker.
    registry.finishPrompt(session, old.running);
    expect(session.running).toBe(next.running);
    registry.finishPrompt(session, next.running);
    expect(session.running).toBeNull();
    expect(registry.cancel(session.id)).toBe(false);
  });

  it("close cancels the running prompt and forgets the session; an unknown session is adopted", () => {
    const registry = new SessionRegistry();
    const session = registry.create("/w");
    const { running } = registry.startPrompt(session.id, "/w");
    registry.close(session.id);
    expect(running.cancelled).toBe(true);
    expect(registry.get(session.id)).toBeUndefined();
    const adopted = registry.startPrompt("from-before-a-restart", "/fallback");
    expect(adopted.session).toMatchObject({ id: "from-before-a-restart", cwd: "/fallback", prompts: 1 });
  });
});
