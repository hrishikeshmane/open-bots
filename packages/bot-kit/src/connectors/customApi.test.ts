import { describe, expect, it } from "vite-plus/test";

import type { AddedCustomApp, CatalogTool } from "../control/index.ts";
import { addressHint, customApiFound, customApiKeyProblem, customApiRefusal, customApiUrlProblem, guessApiKind, KEY_MAX_LENGTH } from "./customApi.ts";

describe("the kind an address looks like", () => {
  it("a spec is OpenAPI, an /mcp or /sse path an MCP server", () => {
    expect(guessApiKind("https://api.example.com/openapi.json", "mcp")).toBe("openapi");
    expect(guessApiKind("https://petstore.example.com/v2/swagger.json", "mcp")).toBe("openapi");
    expect(guessApiKind("https://example.com/docs/OpenAPI", "mcp")).toBe("openapi");
    expect(guessApiKind("https://example.com/v3/api-docs/spec.json", "mcp")).toBe("openapi");
    expect(guessApiKind("https://mcp.linear.app/mcp", "openapi")).toBe("mcp");
    expect(guessApiKind("https://example.com/mcp/", "openapi")).toBe("mcp");
    expect(guessApiKind("http://127.0.0.1:8080/sse", "openapi")).toBe("mcp");
  });

  it("keeps the kind picked so far for anything else, a half-typed address included", () => {
    expect(guessApiKind("https://example.com/v1", "mcp")).toBe("mcp");
    expect(guessApiKind("https://example.com/v1", "openapi")).toBe("openapi");
    expect(guessApiKind("https://example.com/mcpserver", "openapi")).toBe("openapi");
    expect(guessApiKind("https:/", "openapi")).toBe("openapi");
    expect(guessApiKind("", "mcp")).toBe("mcp");
  });
});

describe("the address as typed, by kind", () => {
  it("an OpenAPI spec takes https anywhere and http only on this computer", () => {
    expect(customApiUrlProblem("https://api.example.com/openapi.json", "openapi")).toBeNull();
    expect(customApiUrlProblem(" http://127.0.0.1:8080/openapi.json ", "openapi")).toBeNull();
    expect(customApiUrlProblem("http://localhost:8080/openapi.json", "openapi")).toBeNull();
    expect(customApiUrlProblem("http://[::1]:8080/openapi.json", "openapi")).toBeNull();
    expect(customApiUrlProblem("https://127.0.0.1:8443/openapi.json", "openapi")).toBeNull();
  });

  it("says what's wrong with an OpenAPI address otherwise", () => {
    expect(customApiUrlProblem("", "openapi")).toBe("Paste the address of the API's OpenAPI spec.");
    expect(customApiUrlProblem("http://api.example.com/openapi.json", "openapi")).toBe("Use https://. Plain http:// works only for an API on this computer.");
    expect(customApiUrlProblem("ftp://api.example.com/openapi.json", "openapi")).toBe("Use an https:// address.");
    expect(customApiUrlProblem("https://me:secret@api.example.com/openapi.json", "openapi")).toBe("Leave the user name and password out of the URL. Paste a key under API key or token.");
    expect(customApiUrlProblem("https://api.example.com/openapi.json#paths", "openapi")).toBe("Leave the query and fragment (after ? or #) out of the URL.");
    expect(customApiUrlProblem("https://api.example.com/spec?format=json", "openapi")).toBe("Leave the query and fragment (after ? or #) out of the URL.");
    expect(customApiUrlProblem("https://api.example.com/{version}/openapi.json", "openapi")).toMatch(/placeholders/);
    expect(customApiUrlProblem("api.example.com/openapi.json", "openapi")).toBe("That isn't a URL. It starts with https://.");
  });

  it("an MCP server keeps its own rule: no query, and http://127.0.0.1 rather than https on this computer", () => {
    expect(customApiUrlProblem("https://mcp.example.com/mcp", "mcp")).toBeNull();
    expect(customApiUrlProblem("", "mcp")).toBe("Paste the MCP server's URL.");
    expect(customApiUrlProblem("https://mcp.example.com/mcp?k=1", "mcp")).toMatch(/query/);
    expect(customApiUrlProblem("https://127.0.0.1:8443/mcp", "mcp")).toMatch(/http:\/\/127\.0\.0\.1/);
    expect(customApiUrlProblem("http://example.com/mcp", "mcp")).toBe("Use https://. Plain http:// works only for a server on this computer.");
  });

  it("offers http:// in its hint only where apps may reach this computer", () => {
    expect(addressHint(false)).toBe("Use an https:// address.");
    expect(addressHint(true)).toBe("Use https://, or http:// for an app on this computer.");
    expect(addressHint(undefined)).toBe("Use https://, or http:// for an app on this computer.");
  });
});

describe("the key as typed", () => {
  it("may be empty, and is sent trimmed", () => {
    expect(customApiKeyProblem("")).toBeNull();
    expect(customApiKeyProblem("   ")).toBeNull();
    expect(customApiKeyProblem(" k_live_0123456789\n")).toBeNull();
    expect(customApiKeyProblem("k".repeat(KEY_MAX_LENGTH))).toBeNull();
  });

  it("has no spaces or hidden characters, and is at most 4096 long", () => {
    expect(customApiKeyProblem("Bearer abc123")).toBe("That key has spaces or hidden characters. Paste the key alone.");
    expect(customApiKeyProblem("abc\tdef")).toBe("That key has spaces or hidden characters. Paste the key alone.");
    expect(customApiKeyProblem("abc\u200bdef")).toBe("That key has spaces or hidden characters. Paste the key alone.");
    expect(customApiKeyProblem("k".repeat(KEY_MAX_LENGTH + 1))).toBe("That key is too long.");
  });
});

describe("the launcher's refusals, under the field each is about", () => {
  const openapi = { name: "Petstore", kind: "openapi" } as const;
  const mcp = { name: "Wiki", kind: "mcp" } as const;
  const refusal = (code: string, context: { readonly name: string; readonly kind: "openapi" | "mcp" } = openapi, reason?: string) =>
    customApiRefusal({ code, error: "Executor: SourceImportFailed: raw words", ...(reason ? { reason } : {}) }, context);

  it("a name already used goes under the name", () => {
    expect(refusal("name_taken")).toEqual({ field: "name", line: "You already have an app called Petstore." });
    expect(refusal("slug_granted")).toEqual({ field: "name", line: "A Bot's apps already use that name. Choose another." });
  });

  it("a key needed, malformed or refused goes under the key, in the kind's words", () => {
    expect(refusal("key_required")).toEqual({ field: "key", line: "This API needs a key." });
    expect(refusal("key_required", mcp)).toEqual({ field: "key", line: "This server needs a key." });
    expect(refusal("needs_key", mcp)).toEqual({ field: "key", line: "This server needs a key." });
    expect(refusal("key_invalid")).toEqual({ field: "key", line: "That key can't be used. Paste the key alone, with no spaces." });
    expect(refusal("key_rejected")).toEqual({ field: "key", line: "Petstore didn't accept this key." });
  });

  it("everything else goes under the address", () => {
    const address: ReadonlyArray<readonly [string, string, string?]> = [
      ["private_address", "An address on this computer isn't allowed here.", "loopback"],
      ["private_address", "An address on your private network isn't allowed here.", "private"],
      ["dns_failed", "Couldn't find that address. Check its spelling."],
      ["spec_unreachable", "Couldn't download the spec from that address."],
      ["spec_too_large", "That spec is too large to add."],
      ["spec_not_json", "That spec isn't JSON. Use the spec's JSON address."],
      ["spec_unsupported", "That isn't an OpenAPI 3 spec."],
      ["no_operations", "That spec has no operations a Bot could use."],
      ["no_tools", "That address has no tools a Bot could use."],
      ["build_failed", "OpenBots couldn't add it. Try again."],
      ["kind_unsupported", "OpenBots can't add this kind of API yet."],
      ["bad_url", "That URL can't be used. Check it and try again."],
      ["https_required", "Use https://. Plain http:// works only for a server on this computer."],
      ["blocked_address", "That address isn't allowed (link-local or a cloud metadata service)."],
      ["launcher_port", "That port on this computer belongs to OpenBots or another app server, not an app."],
      ["url_unreachable", "Couldn't reach that address."],
      ["not_an_app", "That address isn't an app OpenBots can add."],
      ["timeout", "The server took too long."],
      ["executor_off", "Apps aren't running yet. Try again in a moment."],
      ["apps_down", "Apps aren't running. Try again in a moment."],
    ];
    for (const [code, line, reason] of address) expect(refusal(code, openapi, reason)).toEqual({ field: "url", line });
  });

  it("never says the runtime's own words, and an unknown code or a code named like an object key is still one plain line", () => {
    expect(refusal("import_failed")).toEqual({ field: "url", line: "Something went wrong." });
    expect(refusal("constructor")).toEqual({ field: "url", line: "Something went wrong." });
    expect(refusal("__proto__")).toEqual({ field: "url", line: "Something went wrong." });
    expect(customApiRefusal({ error: "Apps are still setting up. Try again in a minute." }, openapi)).toEqual({ field: "url", line: "Apps are still setting up. Try again in a minute." });
  });
});

describe("what the form says once the API is added", () => {
  const added = (patch: Partial<AddedCustomApp> = {}): AddedCustomApp => ({ app: { id: "app_p", slug: "petstore", name: "Petstore", needsAccount: false }, granted: [], kind: "openapi", tools: 19, keySent: null, keyChecked: false, ...patch });
  const tool = (appTool: string): CatalogTool => ({ name: `petstore_${appTool}`, qualifiedName: `mcp__connectors__petstore_${appTool}`, appTool, title: appTool, class: "read", kind: "query" });

  it("counts the tools listed under it once the catalog has them, else the launcher's count", () => {
    expect(customApiFound(added(), { listed: { tools: [tool("a"), tool("b")] }, keyGiven: false })).toMatchObject({ added: "Added Petstore.", found: "Found 2 tools." });
    expect(customApiFound(added(), { listed: null, keyGiven: false }).found).toBe("Found 19 tools.");
    expect(customApiFound(added(), { listed: { tools: [] }, keyGiven: false }).found).toBe("Found 19 tools.");
    expect(customApiFound(added({ tools: 1 }), { listed: null, keyGiven: false }).found).toBe("Found 1 tool.");
    expect(customApiFound(added({ tools: null }), { listed: null, keyGiven: false }).found).toBeNull();
  });

  it("says where the key goes, and that a key not confirmed yet is checked when a Bot first uses it", () => {
    const header = customApiFound(added({ keySent: { in: "header", name: "X-API-Key" } }), { listed: null, keyGiven: true });
    expect(header.keySent).toBe("Your key goes in the X-API-Key header.");
    expect(customApiFound(added({ keySent: { in: "header", name: "X-API-Key", host: "api.example.com" } }), { listed: null, keyGiven: true }).keySent).toBe("Your key goes to api.example.com in the X-API-Key header.");
    // A spec that sends the key to another host: the refusal names it, and carries it for the owner's yes.
    expect(customApiRefusal({ code: "key_host", error: "x", reason: "api.other.example" }, { name: "Petstore", kind: "openapi" })).toEqual({
      field: "key",
      line: "This spec sends your key to api.other.example, not the address above. Continue only if that's the service the key is for.",
      keyHost: "api.other.example",
    });
    expect(header.unchecked).toBe("OpenBots can check this key the first time a Bot uses it.");
    const query = customApiFound(added({ keySent: { in: "query", name: "api_key" }, keyChecked: true }), { listed: null, keyGiven: true });
    expect(query.keySent).toBe("Your key goes in the api_key query parameter.");
    expect(query.unchecked).toBeNull();
    const none = customApiFound(added(), { listed: null, keyGiven: false });
    expect(none.keySent).toBeNull();
    expect(none.unchecked).toBeNull();
  });

  it("an older launcher's answer (no count, no key fields) still says it was added", () => {
    const old = customApiFound({ app: { id: "app_w", slug: "wiki", name: "Wiki", needsAccount: false }, granted: [], localOrigin: "http://127.0.0.1:4978" }, { listed: null, keyGiven: true });
    expect(old).toEqual({ added: "Added Wiki.", found: null, keySent: null, unchecked: "OpenBots can check this key the first time a Bot uses it.", local: "Apps may now reach http://127.0.0.1:4978 on this computer, and no other address here." });
  });
});
