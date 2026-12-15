// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const toasts = vi.hoisted(() => [] as Array<unknown>);
const pwa = vi.hoisted(() => ({ registration: null as ServiceWorkerRegistration | null }));
vi.mock("../../lib/toast", () => ({ toast: (input: unknown) => toasts.push(input) }));
vi.mock("../../lib/pwa", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/pwa")>()),
  readyRegistration: async () => pwa.registration,
}));

import { registry } from "../../features";
import type { CommandContext } from "../registry/types";
import { filterCommands } from "./paletteFilter";
import { NO_SELECTION } from "./selection";

function contextWith(navigate: (to: string) => void = () => {}): CommandContext {
  return { navigate, selection: NO_SELECTION, shell: { openPalette: () => {}, toggleDetails: () => {}, setDetailsOpen: () => {}, toggleSidebar: () => {} } };
}
const firstFor = (query: string) => filterCommands(registry.commands, query, contextWith())[0]?.items[0]?.command;
const command = (id: string) => registry.commands.find((entry) => entry.id === id)!;

beforeEach(() => {
  toasts.length = 0;
  pwa.registration = null;
});

describe("the palette's words do what they say (qa-2 e-02, e-05)", () => {
  it("puts Connect apps first for “connect”; pairing another computer is “Add a computer…”, as the sidebar says", () => {
    expect(firstFor("connect")?.id).toBe("connectors.connect-apps");
    expect(command("connection.connect").title).toBe("Add a computer…");
    // Still found by the words people use for it.
    for (const query of ["add a computer", "pair"]) expect(firstFor(query)?.id).toBe("connection.connect");
  });

  it("Actions › Check for updates checks, and says the answer, even where this build has no update worker", async () => {
    const navigate = vi.fn();
    await command("navigation.check-updates").run(contextWith(navigate));
    expect(navigate).not.toHaveBeenCalled();
    expect(toasts).toEqual([{ title: "This page updates with OpenBots on your computer." }]);
  });

  it("Actions › Check for updates says up to date when the worker finds nothing newer", async () => {
    const update = vi.fn(async () => undefined);
    pwa.registration = { update, installing: null, waiting: null } as unknown as ServiceWorkerRegistration;
    await command("navigation.check-updates").run(contextWith());
    expect(update).toHaveBeenCalledTimes(1);
    expect(toasts).toEqual([{ title: "OpenBots is up to date" }]);
  });
});
