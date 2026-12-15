import { describe, expect, it } from "vite-plus/test";

import type { ReadinessCheck } from "./reportTypes.ts";
import { setupWizard } from "./wizard.ts";

const check = (id: string, status: ReadinessCheck["status"], fields: Partial<ReadinessCheck> = {}): ReadinessCheck => ({
  id,
  group: id === "server" || id === "version" ? "server" : id === "first-bot" || id === "push" ? "next" : "bots",
  title: id,
  status,
  summary: "",
  hint: null,
  commands: [],
  action: null,
  blocking: ["server", "control", "bots-instance", "bots-login", "sandbox"].includes(id),
  ...fields,
});

const ready = [check("server", "ok"), check("version", "ok"), check("control", "ok"), check("bots-instance", "ok"), check("bots-login", "ok"), check("sandbox", "ok"), check("push", "off")];

describe("setupWizard", () => {
  it("is not needed when Bots can run, even with no Bot yet", () => {
    const wizard = setupWizard({ checks: [...ready, check("first-bot", "todo")] });
    expect(wizard.needed).toBe(false);
    expect(wizard.settled).toBe(true);
    expect(wizard.current).toBe(2);
    expect(wizard.steps.map((step) => step.state)).toEqual(["done", "done", "current"]);
  });

  it("is done with a Bot", () => {
    const wizard = setupWizard({ checks: [...ready, check("first-bot", "ok")] });
    expect(wizard.current).toBe(3);
    expect(wizard.passed.map((item) => item.id)).toContain("first-bot");
  });

  it("opens on Sign Bots in when only the login is missing", () => {
    const checks = ready.map((item) => (item.id === "bots-login" ? check("bots-login", "error") : item));
    const wizard = setupWizard({ checks: [...checks, check("first-bot", "todo")] });
    expect(wizard.needed).toBe(true);
    expect(wizard.current).toBe(1);
    expect(wizard.steps[1]!.rows.map((row) => row.id)).toEqual(["bots-login"]);
    expect(wizard.steps[2]!.state).toBe("todo");
  });

  it("treats an unverified login as needing the user, a pending one as checking", () => {
    const unknown = setupWizard({ checks: ready.map((item) => (item.id === "bots-login" ? check("bots-login", "unknown") : item)) });
    expect(unknown.steps[1]!.state).toBe("current");
    const pending = setupWizard({ checks: ready.map((item) => (item.id === "bots-login" ? check("bots-login", "pending") : item)) });
    expect(pending.steps[1]!.state).toBe("checking");
    expect(pending.settled).toBe(false);
  });

  it("keeps a red sandbox on the Connect step, and a warning sandbox as a row without holding it", () => {
    const red = setupWizard({ checks: ready.map((item) => (item.id === "sandbox" ? check("sandbox", "error") : item)) });
    expect(red.current).toBe(0);
    expect(red.steps[0]!.rows.map((row) => row.id)).toEqual(["sandbox"]);
    const off = setupWizard({ checks: [...ready.map((item) => (item.id === "sandbox" ? check("sandbox", "warning", { blocking: false }) : item)), check("bots-login", "error")].filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index) });
    expect(off.steps[0]!.state).toBe("done");
    expect(off.steps[0]!.rows.map((row) => row.id)).toEqual(["sandbox"]);
  });

  it("puts what fails outright before what is still to do", () => {
    const wizard = setupWizard({ checks: ready.map((item) => (item.id === "bots-instance" ? check("bots-instance", "todo") : item.id === "sandbox" ? check("sandbox", "error") : item)) });
    expect(wizard.steps[0]!.rows.map((row) => row.id)).toEqual(["sandbox", "bots-instance"]);
  });

  it("never lets the server's own providers or push hold setup", () => {
    const wizard = setupWizard({ checks: [...ready, check("provider:codex", "error", { group: "providers", blocking: true }), check("push", "error"), check("first-bot", "ok")] });
    expect(wizard.needed).toBe(false);
  });
});
