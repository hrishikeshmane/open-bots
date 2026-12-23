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
const records = vi.hoisted(() => ({ value: [] as Array<{ slug: string; spec: { name: string } | null }>, refuse: null as null | { error: string; code?: string } }));
vi.mock("../../lib/bots", () => ({
  LAUNCHER_UNREACHABLE: "unreachable",
  useBotDirectory: () => ({ status: "ready", environmentId: "env", root: "/bots", records: records.value, taken: new Set<string>() }),
  createBot: async () => (records.refuse !== null ? { ok: false, ...records.refuse } : { ok: true, value: { slug: "notes-helper" } }),
  primarySlugOf: (list: ReadonlyArray<{ slug: string; state: { primary?: boolean } | null }>) => list.find((record) => record.state?.primary === true)?.slug ?? null,
}));
vi.mock("../../connection/control", () => ({ launcherControlClient: () => ({}), useIsPhoneCredential: () => false }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop" }) }));
/** Where the page went. */
const went: Array<unknown> = [];
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const { createElement } = await import("react");
  return {
    ...(await importOriginal<typeof import("@tanstack/react-router")>()),
    Link: (props: { readonly children?: unknown; readonly to?: string; readonly "data-testid"?: string }) => createElement("a", { href: props.to, "data-testid": props["data-testid"] }, props.children as never),
    useNavigate: () => (to: unknown) => void went.push(to),
  };
});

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

const at = (iso: string) => ({ createdAt: iso, updatedAt: iso, latestRunCompletedAt: iso, latestRunStartedAt: iso, latestUserMessageAt: iso });
/** Three Bots the server knows: the primary one, one used in March, one last used in February (the one to offer). */
const ROOM_RECORDS = [
  { slug: "chief", project: {}, spec: null, state: { primary: true, placement: { section: "", pinned: false, hidden: false } }, homeThread: at("2026-01-01T00:00:00Z") },
  { slug: "notes", project: {}, spec: null, state: null, homeThread: at("2026-03-01T00:00:00Z") },
  { slug: "old-helper", project: {}, spec: null, state: null, homeThread: at("2026-02-01T00:00:00Z") },
];

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = "";
  root = null;
  host = null;
  records.value = [];
  records.refuse = null;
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

describe("an installed Bot's chat", () => {
  it("takes the import's place: Back is not the file again", async () => {
    const view = await preview();
    await act(async () => view.querySelector<HTMLButtonElement>("[data-testid=import-install]")!.click());
    expect(went.at(-1)).toMatchObject({ to: "/bots/notes-helper", replace: true });
  });
});

describe("an import refused for room", () => {
  it("gives the words the link to the Bot used least recently, by the refusal's code; nothing for another refusal", async () => {
    records.value = ROOM_RECORDS as never;
    for (const [refusal, link] of [
      [{ error: "You have as many Bots as OpenBots can keep safely apart on this computer.", code: "bots_limit" }, "/bots/old-helper"],
      [{ error: "OpenBots can't keep another Bot safely apart on this computer.", code: "sandbox_limit" }, "/bots/old-helper"],
      // The same words with no code, or another refusal: no link.
      [{ error: "You have as many Bots as OpenBots can keep safely apart on this computer." }, null],
      [{ error: "Can't make a Bot named “x”: something else holds it", code: "bot_exists" }, null],
    ] as const) {
      records.refuse = refusal;
      const view = await preview();
      await act(async () => view.querySelector<HTMLButtonElement>("[data-testid=import-install]")!.click());
      expect(view.querySelector("[data-testid=action-error]")?.textContent).toBe(refusal.error);
      expect(view.querySelector("[data-testid=create-refused-delete]")?.getAttribute("href") ?? null).toBe(link);
      await act(async () => root?.unmount());
      host?.remove();
      root = null;
    }
  });
});
