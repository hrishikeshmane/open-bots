// @vitest-environment jsdom
/**
 * Add your own API (docs/design/apps-v2.md §1.2): the address, its kind (guessed until you pick
 * one), a name and an optional key in a password field. The address and key are checked as typed;
 * Add API says "Checking…"; the launcher's refusal is one line under the field it is about; once
 * added the same view lists the tools found with their kinds and where the key goes, Done opens the
 * app's page, and the key is gone from the page. An MCP server added without a key ends on the grid.
 */
import type { CatalogApp } from "@open-bots/bot-kit/control";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Answer = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string; readonly status: number; readonly code?: string; readonly reason?: string };

const calls = { added: [] as Array<{ readonly name: string; readonly url: string; readonly options: unknown }>, opened: [] as Array<unknown> };
const answers = {
  on: { ok: true, value: false } as Answer,
  add: null as Answer | Promise<Answer> | null,
  catalog: null as { readonly apps: ReadonlyArray<CatalogApp> } | null,
  allowLocal: undefined as boolean | undefined,
};

vi.mock("../../lib/connectors", () => ({
  appsOnNow: async () => answers.on,
  addCustomApp: async (name: string, url: string, options: unknown) => {
    calls.added.push({ name, url, options });
    return answers.add;
  },
  readConnectorCatalog: async () => answers.catalog,
  useAvailableApps: () => ({ status: "ready", value: { version: 1, configured: true, mode: "managed", entries: [], custom: ["mcp", "openapi"], ...(answers.allowLocal === undefined ? {} : { allowLocal: answers.allowLocal }), at: "" }, at: 0 }),
  setUnsandboxedConnectors: async () => ({ ok: true, value: null }),
}));
vi.mock("./dialogStore", () => ({ openConnectApps: (...args: Array<unknown>) => calls.opened.push(args) }));
vi.mock("../connection/ui", () => ({ PHONE_INPUT: "", PHONE_TAP: "" }));

const { AddFromUrlView } = await import("./AddFromUrl");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = "pk_live_7f3a9c2e51";
const tool = (appTool: string, cls: "read" | "write" | "outbound" | "destructive") => ({ name: `petstore_${appTool}`, qualifiedName: `mcp__connectors__petstore_${appTool}`, appTool, title: appTool, class: cls, kind: cls === "read" ? "query" : "mutation" });
const PETSTORE = {
  id: "app_p",
  slug: "petstore",
  name: "Petstore",
  state: "connected",
  requirements: [],
  accounts: [],
  tools: [tool("listPets", "read"), tool("updatePet", "write"), tool("deletePet", "destructive")],
  filtered: [],
  classes: { read: 1, write: 1, outbound: 0, destructive: 1, financial: 0 },
} as unknown as CatalogApp;
const ADDED = { app: { id: "app_p", slug: "petstore", name: "Petstore", needsAccount: false }, granted: [], kind: "openapi", tools: 19, keySent: { in: "header", name: "X-API-Key" }, keyChecked: false };

let root: Root | null = null;
async function render(url = "") {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(AddFromUrlView, { url })));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.innerHTML = "";
  calls.added = [];
  calls.opened = [];
  answers.on = { ok: true, value: false };
  answers.add = null;
  answers.catalog = null;
  answers.allowLocal = undefined;
});
const $ = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const input = (testId: string) => $(testId) as HTMLInputElement;
const errorUnder = (field: "url" | "name" | "key") => document.querySelector(`[data-field="${field}"] [data-testid="url-field-error"]`)?.textContent ?? null;
const type = (testId: string, value: string) =>
  act(async () => {
    const element = input(testId);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (testId: string) => act(async () => $(testId)!.click());
const pressed = (kind: string) => $(`url-kind-${kind}`)?.getAttribute("aria-pressed");
const fill = async (url: string, key = "") => {
  await type("url-address", url);
  if (key) await type("url-key", key);
};

describe("Add your own API: the form", () => {
  it("starts empty with OpenAPI picked and an optional key in a password field that browsers don't fill", async () => {
    await render();
    expect($("add-from-url")?.querySelector("h3")?.textContent).toBe("Add your own API");
    expect(input("url-address").placeholder).toBe("https://api.example.com/openapi.json");
    expect(pressed("openapi")).toBe("true");
    expect(input("url-key").type).toBe("password");
    expect(input("url-key").autocomplete).toBe("off");
    expect(document.querySelector("label[for]")?.textContent).toBe("Address");
    expect($("url-key-hint")?.textContent).toBe("Leave it empty for a public API.");
    expect(document.body.textContent).toContain("Saved in your apps vault on this computer. Your Bots never see it.");
    expect(document.body.textContent).toContain("Use https://, or http:// for an app on this computer.");
    expect($("url-add")?.textContent?.trim()).toBe("Add API");
    await press("url-add");
    expect(calls.added).toEqual([]);
    expect(errorUnder("url")).toBe("Paste the address of the API's OpenAPI spec.");
    expect(errorUnder("name")).toBe("Give it a name.");
    expect(document.body.textContent).not.toMatch(/Executor|T3/);
  });

  it("guesses the kind from the address until you pick one, and the key's hint follows it", async () => {
    await render("https://mcp.linear.app/mcp");
    expect(pressed("mcp")).toBe("true");
    expect(input("url-name").value).toBe("Linear");
    expect($("url-key-hint")?.textContent).toBe("Leave it empty if the server signs in with a browser.");
    await type("url-address", "https://api.example.com/v3/openapi.json");
    expect(pressed("openapi")).toBe("true");
    await press("url-kind-mcp");
    await type("url-address", "https://api.example.com/v4/openapi.json");
    expect(pressed("mcp")).toBe("true");
  });

  it("offers http:// only where apps may reach this computer", async () => {
    answers.allowLocal = false;
    await render();
    expect(document.body.textContent).toContain("Use an https:// address.");
    expect(document.body.textContent).not.toContain("http:// for an app on this computer");
  });

  it("refuses an address or a key as typed, under its own field, and sends nothing", async () => {
    await render();
    await fill("http://api.example.com/openapi.json", "Bearer abc");
    expect(errorUnder("url")).toBe("Use https://. Plain http:// works only for an API on this computer.");
    expect(errorUnder("key")).toBe("That key has spaces or hidden characters. Paste the key alone.");
    await press("url-add");
    expect(calls.added).toEqual([]);
  });

  it("GraphQL says it's coming and can't be added", async () => {
    await render("https://api.example.com/graphql");
    await press("url-kind-graphql");
    expect($("url-kind-soon")?.textContent).toBe("OpenBots can't add GraphQL APIs yet.");
    expect(($("url-add") as HTMLButtonElement).disabled).toBe(true);
  });

  it("says Checking… while the launcher checks it", async () => {
    let finish: (answer: Answer) => void = () => undefined;
    answers.add = new Promise<Answer>((resolve) => (finish = resolve));
    await render("https://api.example.com/openapi.json");
    await press("url-add");
    expect($("url-add")?.textContent?.trim()).toBe("Checking…");
    // Off while it checks, and still focusable (a busy Button is aria-disabled, never disabled).
    expect($("url-add")?.getAttribute("aria-disabled")).toBe("true");
    await act(async () => finish({ ok: false, error: "x", status: 502, code: "spec_unreachable" }));
    expect($("url-add")?.textContent?.trim()).toBe("Add API");
    expect(errorUnder("url")).toBe("Couldn't download the spec from that address.");
  });
});

describe("Add your own API: the launcher's refusals", () => {
  it("an address on this computer goes under the address", async () => {
    answers.add = { ok: false, error: "127.0.0.1 is on this computer", status: 400, code: "private_address", reason: "loopback" };
    await render("http://127.0.0.1:8080/openapi.json");
    await press("url-add");
    expect(errorUnder("url")).toBe("An address on this computer isn't allowed here.");
    expect(errorUnder("name")).toBeNull();
  });

  it("a name already used goes under the name, and goes once the name changes", async () => {
    answers.add = { ok: false, error: "taken", status: 409, code: "name_taken" };
    await render("https://petstore.example.com/openapi.json");
    await press("url-add");
    expect(errorUnder("name")).toBe("You already have an app called Petstore.");
    expect(errorUnder("url")).toBeNull();
    await type("url-name", "Petstore 2");
    expect(errorUnder("name")).toBeNull();
  });

  it("a refused key goes under the key, and the field is emptied for the right one", async () => {
    answers.add = { ok: false, error: "401 from the API", status: 422, code: "key_rejected" };
    await render("https://petstore.example.com/openapi.json");
    await type("url-key", KEY);
    await press("url-add");
    expect(calls.added.at(-1)).toEqual({ name: "Petstore", url: "https://petstore.example.com/openapi.json", options: { kind: "openapi", key: KEY } });
    expect(errorUnder("key")).toBe("Petstore didn't accept this key.");
    expect(input("url-key").value).toBe("");
    expect(document.body.innerHTML).not.toContain(KEY);
  });

  it("apps that can't start say so under the address, and nothing is added", async () => {
    answers.on = { ok: false, error: "Apps can't start: another program on this computer is using their port.", status: 0, code: "setup_port" };
    await render("https://petstore.example.com/openapi.json");
    await press("url-add");
    expect(calls.added).toEqual([]);
    expect(errorUnder("url")).toBe("Apps can't start: another program on this computer is using their port.");
  });
});

describe("Add your own API: added", () => {
  it("lists the tools found with their kinds, says where the key goes and that it's checked on first use, and the key is gone", async () => {
    answers.add = { ok: true, value: ADDED };
    answers.catalog = { apps: [PETSTORE] };
    await render("https://petstore.example.com/openapi.json");
    await type("url-key", `  ${KEY} `);
    await press("url-add");
    expect(calls.added.at(-1)?.options).toEqual({ kind: "openapi", key: `  ${KEY} ` });
    const found = $("custom-found");
    expect(found).not.toBeNull();
    expect(found?.querySelector("h3")?.textContent).toBe("Added Petstore.");
    expect($("custom-found-count")?.textContent).toBe("Found 3 tools.");
    const rows = [...document.querySelectorAll<HTMLElement>("[data-testid=custom-found-tool]")].map((row) => [row.dataset.class, row.textContent]);
    expect(rows).toEqual([
      ["read", "List petsRead"],
      ["write", "Update petChange"],
      ["destructive", "Delete petDelete"],
    ]);
    expect(found?.textContent).toContain("Reads run. Writes, sends and deletes follow each Bot's permission level.");
    expect($("custom-key-sent")?.textContent).toBe("Your key goes in the X-API-Key header.");
    expect($("custom-key-unchecked")?.textContent).toBe("OpenBots can check this key the first time a Bot uses it.");
    expect($("url-key")).toBeNull();
    expect(document.body.innerHTML).not.toContain(KEY);
    expect(document.activeElement).toBe($("custom-found-done"));
    await press("custom-found-done");
    expect(calls.opened).toEqual([[{ kind: "detail", key: "app:app_p" }]]);
  });

  it("still says how many tools it found when the catalog can't be read", async () => {
    answers.add = { ok: true, value: { ...ADDED, keySent: null } };
    await render("https://petstore.example.com/openapi.json");
    await press("url-add");
    expect($("custom-found-count")?.textContent).toBe("Found 19 tools.");
    expect(document.querySelectorAll("[data-testid=custom-found-tool]").length).toBe(0);
    expect($("custom-key-sent")).toBeNull();
    expect($("custom-key-unchecked")).toBeNull();
  });

  it("an MCP server added with a key the server confirmed: found, with no unchecked line", async () => {
    answers.add = { ok: true, value: { ...ADDED, app: { ...ADDED.app, name: "Wiki" }, kind: "mcp", tools: 4, keySent: { in: "header", name: "Authorization" }, keyChecked: true } };
    await render("https://wiki.example.com/mcp");
    await type("url-key", KEY);
    await press("url-add");
    expect($("custom-found")?.querySelector("h3")?.textContent).toBe("Added Wiki.");
    expect($("custom-key-sent")?.textContent).toBe("Your key goes in the Authorization header.");
    expect($("custom-key-unchecked")).toBeNull();
  });

  it("an MCP server added without a key ends on the grid as before, with no key sent", async () => {
    answers.add = { ok: true, value: { app: { id: "app_w", slug: "wiki", name: "Wiki", needsAccount: false }, granted: [], kind: "mcp", tools: null, keySent: null, keyChecked: false } };
    await render("https://wiki.example.com/mcp");
    await press("url-add");
    expect(calls.added.at(-1)?.options).toEqual({ kind: "mcp" });
    expect($("custom-found")).toBeNull();
    expect(calls.opened).toEqual([[{ kind: "grid" }, { focus: "app:app_w", notice: "Added Wiki. It needs no sign-in." }]]);
  });
});
