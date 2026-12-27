import { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { effortOf, effortValue, modelRefOf, toModelSelection, withEffort } from "./modelSelection.ts";
import { withModel } from "./routineMapping.ts";

// Claude's descriptor as T3's ClaudeModelCatalog builds it, and Codex's as CodexProvider does.
const claude = {
  capabilities: {
    optionDescriptors: [
      { id: "effort", label: "Reasoning", type: "select" as const, options: [{ id: "default", label: "Default", isDefault: true }, { id: "low", label: "Low" }, { id: "high", label: "High" }, { id: "max", label: "Max" }] },
    ],
  },
};
const codex = {
  capabilities: {
    optionDescriptors: [
      { id: "reasoningEffort", label: "Reasoning", type: "select" as const, options: [{ id: "low", label: "Low" }, { id: "medium", label: "Medium", isDefault: true }, { id: "high", label: "High" }] },
      { id: "fastMode", label: "Fast", type: "boolean" as const },
    ],
  },
};

describe("a model's effort", () => {
  it("is the reasoning control T3 describes, without its Default choice", () => {
    expect(effortOf(claude)).toEqual({ id: "effort", levels: [{ id: "low", label: "Low" }, { id: "high", label: "High" }, { id: "max", label: "Max" }] });
    expect(effortOf(codex)).toEqual({ id: "reasoningEffort", levels: [{ id: "low", label: "Low" }, { id: "medium", label: "Medium" }, { id: "high", label: "High" }] });
  });

  it("is absent for a model with no reasoning levels", () => {
    expect(effortOf({ capabilities: null })).toBeNull();
    expect(effortOf({ capabilities: { optionDescriptors: [] } })).toBeNull();
  });

  it("is set and cleared on a choice, keeping its other options", () => {
    const effort = effortOf(codex)!;
    const fast = { instanceId: "codex-bots", model: "gpt-5.5", options: [{ id: "fastMode", value: true }] };
    const high = withEffort(fast, effort, "high");
    expect(high.options).toEqual([{ id: "fastMode", value: true }, { id: "reasoningEffort", value: "high" }]);
    expect(effortValue(high, effort)).toBe("high");
    expect(withEffort(high, effort, null)).toEqual(fast);
    // Default with nothing else: no options at all, so T3 sends none.
    expect(withEffort({ instanceId: "claude-bots", model: "s" }, effortOf(claude)!, null)).toEqual({ instanceId: "claude-bots", model: "s" });
    // A level the model doesn't take is never sent.
    expect(withEffort({ instanceId: "claude-bots", model: "s" }, effortOf(claude)!, "xhigh").options).toBeUndefined();
  });
});

describe("the model a command sends", () => {
  it("carries the effort to the server in T3's wire form", () => {
    const selection = toModelSelection({ instanceId: "claude-bots", model: "claude-sonnet-5-5", options: [{ id: "effort", value: "high" }] });
    const wire = Schema.encodeUnknownSync(ModelSelection)(selection);
    expect(wire).toEqual({ instanceId: "claude-bots", model: "claude-sonnet-5-5", options: [{ id: "effort", value: "high" }] });
    // And comes back as the same choice (a Bot's project default, its thread).
    expect(modelRefOf(Schema.decodeSync(ModelSelection)(wire))).toEqual({ instanceId: "claude-bots", model: "claude-sonnet-5-5", options: [{ id: "effort", value: "high" }] });
  });

  it("sends no options for Default", () => {
    expect(toModelSelection({ instanceId: "claude-bots", model: "claude-sonnet-5-5" })).toEqual({ instanceId: "claude-bots", model: "claude-sonnet-5-5" });
    expect(toModelSelection({ instanceId: "claude-bots", model: "claude-sonnet-5-5", options: [] })).toEqual({ instanceId: "claude-bots", model: "claude-sonnet-5-5" });
  });

  it("moves a routine with the effort too (T3 runs each routine on its own saved model)", () => {
    const task = {
      id: "task-a", title: "Brief", prompt: "Brief me.", enabled: true,
      schedule: { type: "fixed_time", timeOfDay: "07:30", weekdays: [1] },
      projectId: "p1", threadId: "t1", workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: "claude-bots", model: "old" }, runtimeMode: "approval-required", interactionMode: "default",
    } as never;
    expect(withModel(task, { instanceId: "claude-bots", model: "new", options: [{ id: "effort", value: "low" }] }).modelSelection).toEqual({ instanceId: "claude-bots", model: "new", options: [{ id: "effort", value: "low" }] });
  });
});
