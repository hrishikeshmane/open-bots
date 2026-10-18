import { AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { botProviderRefusal, BOTS_PROVIDER_INSTANCE_ID, FAKE_PROVIDER_INSTANCE_ID } from "./botsInstance.ts";
import { CODEX_BOTS_INSTANCE_ID } from "./codexBots.ts";
import { makeT3Client } from "./client.ts";
import type { EnvironmentId, ThreadId } from "./ids.ts";
import { memoryStorage } from "./storage.ts";

const env = "env-1" as EnvironmentId;
const host = { storage: memoryStorage(), client: { label: "test", appVersion: "0.0.0", deviceType: "desktop" as const } };

describe("Bots run only on the Bots instances (claude-bots, codex-bots; GHSA-gqqj-85qm-8qhf)", () => {
  it("allows claude-bots and codex-bots everywhere, the fake agent in dev only, never the user's own instances", () => {
    expect(botProviderRefusal(BOTS_PROVIDER_INSTANCE_ID)).toBeNull();
    expect(botProviderRefusal(CODEX_BOTS_INSTANCE_ID)).toBeNull();
    expect(botProviderRefusal(CODEX_BOTS_INSTANCE_ID, { dev: true })).toBeNull();
    expect(botProviderRefusal(FAKE_PROVIDER_INSTANCE_ID, { dev: true })).toBeNull();
    expect(botProviderRefusal(FAKE_PROVIDER_INSTANCE_ID)).toContain('not "fake"');
    for (const instanceId of ["codex", "claudeAgent", "fake-slow", "claude-bots2", "codex-bots2", "Codex-Bots"]) {
      expect(botProviderRefusal(instanceId, { dev: true }), instanceId).toBe(`Bots run only on "claude-bots" or "codex-bots" (or "fake" in dev builds), not "${instanceId}".`);
    }
  });

  it("counts a worktree's own fake agent (fake-wt-<hash>[-pid]) as the fake agent, in dev only", () => {
    for (const instanceId of ["fake-wt-f4c5260a", "fake-wt-f4c5260a-12345"]) {
      expect(botProviderRefusal(instanceId, { dev: true }), instanceId).toBeNull();
      expect(botProviderRefusal(instanceId), instanceId).toContain(`not "${instanceId}"`);
    }
    for (const instanceId of ["fake-wt-", "fake-wt-f4c5260", "fake-wt-f4c5260ab", "fake-wt-F4C5260A", "fake-wt-f4c5260a-", "fake-wt-f4c5260a-1x", " fake-wt-f4c5260a", "x-fake-wt-f4c5260a", "fake-wt-f4c5260a\n"]) {
      expect(botProviderRefusal(instanceId, { dev: true }), JSON.stringify(instanceId)).not.toBeNull();
    }
  });

  it("createWorkspace, update and a Bot thread's setModel refuse any other instance, before anything reaches T3", async () => {
    for (const dev of [false, true]) {
      const t3 = makeT3Client(host, { bots: { allowAnyProvider: dev } });
      const registry = AtomRegistry.make();
      const codex = { instanceId: "codex", model: "gpt-6" };
      const created = await t3.bots.createWorkspace.run(registry, { environmentId: env, title: "x", workspaceRoot: "/r/x", model: codex, files: {} } as never);
      expect(created, `create dev=${dev}`).toMatchObject({ ok: false, error: expect.stringContaining('not "codex"') });
      const updated = await t3.bots.update.run(registry, { environmentId: env, projectId: "p", homeThreadId: "t", workspaceRoot: "/r/x", model: codex } as never);
      expect(updated, `update dev=${dev}`).toMatchObject({ ok: false, error: expect.stringContaining('not "codex"') });
      const moved = await t3.thread.setModel.run(registry, { environmentId: env, threadId: "t" as ThreadId, model: codex, bot: true });
      expect(moved, `setModel dev=${dev}`).toMatchObject({ ok: false, error: expect.stringContaining('not "codex"') });
      const fake = await t3.thread.setModel.run(registry, { environmentId: env, threadId: "t" as ThreadId, model: { instanceId: "fake", model: "default" }, bot: true });
      if (!dev) expect(fake).toMatchObject({ ok: false, error: expect.stringContaining('not "fake"') });
      else expect(fake.ok === false ? fake.error : "").not.toContain('not "fake"');
    }
  });
});
