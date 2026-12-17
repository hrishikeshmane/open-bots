// @vitest-environment jsdom
/**
 * The import preview (ImportPage.tsx `ImportPreview`) as the keyboard meets it: picking a file takes
 * "Choose file…" off the page with the focus on it, so the preview takes the focus, and Tab and
 * its Ctrl+Enter work from there (the focus fell to the page body). It never takes the focus
 * from something that holds it.
 */
import { parseImport } from "@open-bots/bot-kit/bots";
import * as Result from "effect/Result";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("./providers", () => ({
  sameModel: () => true,
  useBotProviderChoices: () => ({
    choices: [{ instanceId: "claude-bots", label: "Bots (Claude)", driver: "claudeAgent", ready: true, note: null, models: [{ slug: "claude-sonnet-5-5", name: "Sonnet 5.5", isDefault: true }] }],
    comingLater: [],
    defaultModel: { instanceId: "claude-bots", model: "claude-sonnet-5-5" },
    defaultNote: null,
    botsReady: true,
    driverOf: () => "claudeAgent",
    unavailableNote: () => null,
    withStartingEffort: (model: unknown) => model,
    proven: null,
    loaded: true,
  }),
}));
const records = vi.hoisted(() => ({ value: [] as Array<{ slug: string; spec: { name: string } | null }> }));
vi.mock("../../lib/bots", () => ({
  LAUNCHER_UNREACHABLE: "unreachable",
  useBotDirectory: () => ({ status: "ready", environmentId: "env", root: "/bots", records: records.value, taken: new Set<string>() }),
  createBot: async () => ({ ok: true, value: { slug: "notes-helper" } }),
}));
vi.mock("../../connection/control", () => ({ launcherControlClient: () => ({}), useIsPhoneCredential: () => false }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop" }) }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({ ...(await importOriginal<typeof import("@tanstack/react-router")>()), useNavigate: () => () => undefined }));

const { ImportPreview } = await import("./ImportPage");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A Bot exported by OpenBots (Export… › Download), as a person would pick it.
const FILE = JSON.stringify({
  openbot: 1,
  spec: {
    specVersion: 1,
    id: "notes-helper",
    version: "1.0.0",
    name: "Notes Helper",
    description: "",
    avatar: { shape: "tofu", color: "#eb7038" },
    persona: { soul: "", rules: "- Answer first, then the detail. Keep it short unless asked for more." },
    providers: [],
    starterRoutines: [{ id: "tidy-notes", title: "Tidy notes", prompt: "Tidy my notes folder.", schedule: { type: "fixed_time", timeOfDay: "21:00", weekdays: [1, 2, 3, 4, 5] } }],
    requiredConnectors: [],
    skills: [],
    knowledge: [],
    files: {},
    provenance: { createdWith: "OpenBots@0.6.0-alpha.13" },
  },
  integrity: "sha256-butR1YkcZroOl7i+B3J7fBpA7pZx8W8l43CwVuiQOCY=",
  exportedAt: "2026-12-15T06:54:39.381Z",
});

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = "";
  root = null;
  host = null;
  records.value = [];
});

async function preview() {
  const parsed = parseImport(FILE);
  if (Result.isFailure(parsed)) throw new Error(parsed.failure.message);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(ImportPreview, { items: [{ parsed: parsed.success, notes: [], lead: true }], team: null, source: "notes-helper-1.0.0.openbots.json" })));
  return document.querySelector<HTMLElement>("[data-testid=import-preview-view]")!;
}

describe("Import preview and the keyboard", () => {
  it("takes the focus the file picker dropped", async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    const view = await preview();
    expect(document.activeElement).toBe(view);
  });

  it("leaves the focus where it is when something holds it", async () => {
    const other = document.createElement("button");
    document.body.append(other);
    other.focus();
    await preview();
    expect(document.activeElement).toBe(other);
  });
});

describe("the import preview's name", () => {
  it("is the file's name, or the next free one when a Bot here already has it: Install never makes a second silently", async () => {
    await preview();
    expect(document.querySelector<HTMLInputElement>("[data-testid=import-install-name]")?.value).toBe("Notes Helper");
    await act(async () => root?.unmount());
    host?.remove();
    records.value = [{ slug: "notes-helper", spec: { name: "Notes Helper" } }];
    await preview();
    expect(document.querySelector<HTMLInputElement>("[data-testid=import-install-name]")?.value).toBe("Notes Helper 2");
  });
});
