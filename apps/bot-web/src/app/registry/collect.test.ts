import { describe, expect, it } from "vite-plus/test";

import { assertUniqueRoutePaths, collectFeatures, RegistryError } from "./collect";
import { defineFeature } from "./types";

const Noop = () => null;

describe("collectFeatures", () => {
  it("merges and orders contributions", () => {
    const registry = collectFeatures({
      "./b/register.ts": {
        default: defineFeature({
          id: "b",
          sidebar: [
            { id: "b.list", order: 200, component: Noop },
            { id: "b.foot", order: 1, slot: "footer", component: Noop },
          ],
          commands: [{ id: "b.go", title: "Go", run: () => {} }],
        }),
      },
      "./a/register.ts": {
        default: defineFeature({ id: "a", sidebar: [{ id: "a.list", order: 100, component: Noop }] }),
      },
    });
    expect(registry.features.map((feature) => feature.id)).toEqual(["a", "b"]);
    expect(registry.sidebar.main.map((section) => section.id)).toEqual(["a.list", "b.list"]);
    expect(registry.sidebar.footer.map((section) => section.id)).toEqual(["b.foot"]);
    expect(registry.commands.map((command) => command.id)).toEqual(["b.go"]);
  });

  it("rejects duplicate ids across features", () => {
    expect(() =>
      collectFeatures({
        "./a/register.ts": { default: defineFeature({ id: "a", commands: [{ id: "x", title: "X", run: () => {} }] }) },
        "./b/register.ts": { default: defineFeature({ id: "b", commands: [{ id: "x", title: "X", run: () => {} }] }) },
      }),
    ).toThrow(RegistryError);
  });

  it("orders Bot settings pages across features and rejects two with one id", () => {
    const page = (id: string, order: number) => ({ id, order, title: id, icon: Noop, component: Noop });
    const registry = collectFeatures({
      "./a/register.ts": { default: defineFeature({ id: "a", botSettings: [page("rules", 20), page("profile", 10)] }) },
      "./b/register.ts": { default: defineFeature({ id: "b", botSettings: [page("apps", 30)] }) },
    });
    expect(registry.botSettings.map((entry) => entry.id)).toEqual(["profile", "rules", "apps"]);
    expect(() =>
      collectFeatures({
        "./a/register.ts": { default: defineFeature({ id: "a", botSettings: [page("rules", 20)] }) },
        "./b/register.ts": { default: defineFeature({ id: "b", botSettings: [page("rules", 30)] }) },
      }),
    ).toThrow(RegistryError);
  });

  it("requires the feature id to match its folder", () => {
    expect(() => collectFeatures({ "./roster/register.ts": { default: defineFeature({ id: "bots" }) } })).toThrow(/folder name "roster"/);
  });

  it("rejects two commands on one key, in any spelling", () => {
    expect(() =>
      collectFeatures({
        "./a/register.ts": { default: defineFeature({ id: "a", commands: [{ id: "a.x", title: "X", shortcut: "?", run: () => {} }] }) },
        "./b/register.ts": { default: defineFeature({ id: "b", commands: [{ id: "b.y", title: "Y", shortcut: "shift+/", run: () => {} }] }) },
      }),
    ).toThrow(/already used by "a.x"/);
  });

  it("rejects a key sequence that overlaps another shortcut, and keeps overlays", () => {
    const feature = (shortcuts: ReadonlyArray<string>) => ({
      "./a/register.ts": { default: defineFeature({ id: "a", commands: shortcuts.map((shortcut, index) => ({ id: `a.${index}`, title: "X", shortcut, run: () => {} })) }) },
    });
    expect(() => collectFeatures(feature(["g", "g h"]))).toThrow(/overlaps the key sequence of "a.0"/);
    expect(() => collectFeatures(feature(["g h j", "g h"]))).toThrow(/overlaps/);
    expect(() => collectFeatures(feature(["g h", "mod+g"]))).not.toThrow();
    expect(() => collectFeatures(feature(["g mod+h"]))).toThrow(/plain keys only/);
    const registry = collectFeatures({
      "./a/register.ts": { default: defineFeature({ id: "a", overlays: [{ id: "a.sheet", component: Noop }] }) },
    });
    expect(registry.overlays.map((overlay) => overlay.id)).toEqual(["a.sheet"]);
    expect(() =>
      collectFeatures({
        "./a/register.ts": { default: defineFeature({ id: "a", overlays: [{ id: "x", component: Noop }] }) },
        "./b/register.ts": { default: defineFeature({ id: "b", overlays: [{ id: "x", component: Noop }] }) },
      }),
    ).toThrow(/duplicate overlay/);
  });

  it("rejects unparseable shortcuts", () => {
    expect(() =>
      collectFeatures({ "./a/register.ts": { default: defineFeature({ id: "a", commands: [{ id: "a.x", title: "X", shortcut: "mod+banana", run: () => {} }] }) } }),
    ).toThrow(RegistryError);
  });

  it("orders toolbar items and keeps palette sources", () => {
    const registry = collectFeatures({
      "./a/register.ts": {
        default: defineFeature({
          id: "a",
          toolbar: [
            { id: "a.plus", order: 200, area: "end", component: Noop },
            { id: "a.me", order: 100, area: "start", component: Noop },
            { id: "a.bell", order: 100, area: "end", component: Noop },
          ],
          paletteSources: [{ id: "a.bots", group: "Bots", useCommands: () => [] }],
        }),
      },
    });
    expect(registry.toolbar.start.map((item) => item.id)).toEqual(["a.me"]);
    expect(registry.toolbar.end.map((item) => item.id)).toEqual(["a.bell", "a.plus"]);
    expect(registry.paletteSources.map((source) => source.id)).toEqual(["a.bots"]);
  });
});

describe("assertUniqueRoutePaths", () => {
  it("rejects two features owning one path", () => {
    expect(() =>
      assertUniqueRoutePaths([
        { feature: "chat", path: "/bots/$slug" },
        { feature: "roster", path: "/bots/$slug/" },
      ]),
    ).toThrow(/"chat" and "roster"/);
    expect(() => assertUniqueRoutePaths([{ feature: "a", path: "/bots/new" }, { feature: "b", path: "/bots/$slug" }])).not.toThrow();
  });
});
