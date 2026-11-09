// @vitest-environment jsdom
/**
 * The owner's name (design-grok-shell §2): read once from the launcher and shared by every
 * component; a save updates every one of them; shown as the name or the computer's short label,
 * with its initials.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const calls: Array<string> = [];
let stored: string | null = "Ada Lovelace";
let refuse: string | null = null;
let tokenRefused = false;
const control = { environmentId: "env-1", url: "http://127.0.0.1:4779", token: "tok" };
vi.mock("../connection/control", () => ({
  readLauncherControl: () => control,
  useLauncherControl: () => control,
  launcherControlClient: () => ({
    owner: {
      get: async () => {
        calls.push("get");
        if (tokenRefused) return { ok: false, status: 401, error: "missing or wrong bearer token" };
        return { ok: true, value: { name: stored } };
      },
      set: async (name: string | null) => {
        calls.push(`set ${JSON.stringify(name)}`);
        if (refuse !== null) return { ok: false, status: 400, error: refuse };
        stored = name === null || name.trim() === "" ? null : name.trim();
        return { ok: true, value: { name: stored } };
      },
    },
  }),
}));

const { clampOwnerName, OWNER_NAME_MAX, ownerDisplayName, ownerInitials, saveOwnerName, useOwnerName } = await import("./owner");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Array<Root> = [];
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
});
async function mount(element: ReturnType<typeof createElement>) {
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  await act(async () => {
    root.render(element);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

describe("useOwnerName and saveOwnerName", () => {
  it("reads the name once for every component, and a save re-renders all of them", async () => {
    const seen: Array<Array<string>> = [[], []];
    const Reader = (props: { readonly index: number }) => {
      const owner = useOwnerName();
      seen[props.index]!.push(`${owner.status} ${owner.name}`);
      return null;
    };
    await mount(createElement("div", null, createElement(Reader, { index: 0 }), createElement(Reader, { index: 1 })));
    expect(calls).toEqual(["get"]);
    expect(seen[0]!.at(0)).toBe("loading null");
    expect(seen[0]!.at(-1)).toBe("ready Ada Lovelace");
    expect(seen[1]!.at(-1)).toBe("ready Ada Lovelace");
    // A third component mounted later shares the read.
    await mount(createElement(Reader, { index: 1 }));
    expect(calls).toEqual(["get"]);

    let saved: Awaited<ReturnType<typeof saveOwnerName>> | null = null;
    await act(async () => {
      saved = await saveOwnerName("Grace Hopper");
    });
    expect(saved).toEqual({ ok: true });
    expect(seen[0]!.at(-1)).toBe("ready Grace Hopper");
    expect(seen[1]!.at(-1)).toBe("ready Grace Hopper");

    refuse = "name: at most 60 characters";
    await act(async () => {
      saved = await saveOwnerName("x".repeat(61));
    });
    expect(saved).toEqual({ ok: false, error: "name: at most 60 characters" });
    expect(seen[0]!.at(-1)).toBe("ready Grace Hopper");
    refuse = null;

    await act(async () => {
      saved = await saveOwnerName(null);
    });
    expect(seen[0]!.at(-1)).toBe("ready null");
    expect(calls).toEqual(["get", 'set "Grace Hopper"', `set "${"x".repeat(61)}"`, "set null"]);
  });
});

describe("the name while the launcher can't answer", () => {
  it("shows the name it gave last, from the first frame, when it later refuses this browser", async () => {
    const seen: Array<string> = [];
    const Reader = () => {
      const owner = useOwnerName();
      seen.push(`${owner.status} ${owner.name}`);
      return null;
    };
    stored = "Ada Lovelace";
    control.url = "http://127.0.0.1:4780";
    await mount(createElement(Reader));
    expect(seen.at(-1)).toBe("ready Ada Lovelace");

    // A new page load against a launcher that no longer takes this browser's token.
    seen.length = 0;
    tokenRefused = true;
    control.url = "http://127.0.0.1:4781";
    await mount(createElement(Reader));
    expect(seen.at(0)).toBe("loading Ada Lovelace");
    expect(seen.at(-1)).toBe("unavailable Ada Lovelace");
    tokenRefused = false;
  });
});

describe("ownerDisplayName", () => {
  it("is the name, else the computer's short label, else You", () => {
    expect(ownerDisplayName("Ada Lovelace", "my-laptop.tail1234.ts.net")).toBe("Ada Lovelace");
    expect(ownerDisplayName("  ", "my-laptop.tail1234.ts.net")).toBe("my-laptop");
    expect(ownerDisplayName(null, "home-vm")).toBe("home-vm");
    expect(ownerDisplayName(null, "127.0.0.1:4773")).toBe("127.0.0.1:4773");
    expect(ownerDisplayName(null, null)).toBe("You");
    expect(ownerDisplayName(null, undefined)).toBe("You");
  });
});

describe("ownerInitials", () => {
  it("takes up to two letters from the name's words", () => {
    expect(ownerInitials("Ada Lovelace")).toBe("AL");
    expect(ownerInitials("Ada King Lovelace")).toBe("AL");
    expect(ownerInitials("ada")).toBe("AD");
    expect(ownerInitials("A")).toBe("A");
    expect(ownerInitials("Mary-Jane Watson")).toBe("MW");
    expect(ownerInitials("Élodie Durand")).toBe("ÉD");
    expect(ownerInitials("李明")).toBe("李明");
    expect(ownerInitials("O'Brien")).toBe("OB");
    expect(ownerInitials("R2 D2")).toBe("RD");
    expect(ownerInitials("42 😀")).toBeNull();
    expect(ownerInitials("")).toBeNull();
    expect(ownerInitials(null)).toBeNull();
  });
});

describe("clampOwnerName (the input's limit, as the launcher counts it)", () => {
  it("keeps at most 60 code points, so 60 emoji fit where 60 UTF-16 units would hold 30", () => {
    expect(clampOwnerName("😀".repeat(60))).toBe("😀".repeat(60));
    expect(clampOwnerName("😀".repeat(61))).toBe("😀".repeat(60));
    expect(clampOwnerName("x".repeat(70))).toBe("x".repeat(60));
    expect(clampOwnerName("Ada")).toBe("Ada");
    expect(OWNER_NAME_MAX).toBe(60);
  });
});
