import { describe, expect, it } from "vite-plus/test";

import { normalizeServiceStatus } from "./index.ts";

describe("normalizeServiceStatus (Settings' always-on switch)", () => {
  it("reads a launcher with the switch: on, notes, a failure with its command", () => {
    const status = normalizeServiceStatus({
      on: true,
      available: true,
      kind: "systemd-user",
      installed: true,
      installedAt: "2026-12-12T00:00:00.000Z",
      notes: [{ id: "linger", text: "To start it at boot, run this once:", command: "sudo loginctl enable-linger sam" }, { text: "" }, "junk"],
      command: "openbots service install",
      failure: { message: "`systemctl --user disable openbots.service` failed", command: "systemctl --user disable openbots.service" },
    });
    expect(status.on).toBe(true);
    expect(status.switchable).toBe(true);
    expect(status.notes).toEqual([{ id: "linger", text: "To start it at boot, run this once:", command: "sudo loginctl enable-linger sam" }]);
    expect(status.failure).toEqual({ message: "`systemctl --user disable openbots.service` failed", command: "systemctl --user disable openbots.service" });
  });

  it("a launcher from before the switch: its `installed` stands for on, and there is no switch", () => {
    const status = normalizeServiceStatus({ installed: true, kind: "cron", installedAt: null, command: "openbots service install" });
    expect([status.on, status.switchable, status.available, status.failure]).toEqual([true, false, true, null]);
    expect(normalizeServiceStatus({ installed: false, kind: null }).on).toBe(false);
  });

  it("no switch on a dev stack or a computer with no service manager", () => {
    expect(normalizeServiceStatus({ on: false, available: true, dev: true }).switchable).toBe(false);
    expect(normalizeServiceStatus({ on: false, available: false }).switchable).toBe(false);
  });

  it("why it can't be turned on here (the desktop app run from its disk image): no switch, the launcher's reason", () => {
    const status = normalizeServiceStatus({ on: false, available: false, kind: null, reason: "OpenBots is running from its disk image. Move OpenBots to Applications" });
    expect([status.switchable, status.reason]).toEqual([false, "OpenBots is running from its disk image. Move OpenBots to Applications"]);
    expect(normalizeServiceStatus({ on: false, available: true, reason: "stale" }).reason).toBe(null);
    expect(normalizeServiceStatus({ on: false, available: false, reason: 7 }).reason).toBe(null);
  });
});
