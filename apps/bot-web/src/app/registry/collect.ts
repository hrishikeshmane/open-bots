import * as Schema from "effect/Schema";

import { canonicalChord } from "../shell/shortcuts";
import type {
  BotSettingsPage,
  Command,
  DetailsSection,
  FeatureDefinition,
  Overlay,
  PaletteSource,
  SidebarSection,
  SidebarSlot,
  ToolbarItem,
  MainHost,
} from "./types";

export interface Registry {
  readonly features: ReadonlyArray<FeatureDefinition>;
  readonly sidebar: Readonly<Record<SidebarSlot, ReadonlyArray<SidebarSection>>>;
  readonly details: ReadonlyArray<DetailsSection>;
  readonly botSettings: ReadonlyArray<BotSettingsPage>;
  readonly commands: ReadonlyArray<Command>;
  readonly toolbar: Readonly<Record<ToolbarItem["area"], ReadonlyArray<ToolbarItem>>>;
  readonly paletteSources: ReadonlyArray<PaletteSource>;
  readonly overlays: ReadonlyArray<Overlay>;
  readonly mainHosts: ReadonlyArray<MainHost>;
}

export class RegistryError extends Schema.TaggedError<RegistryError>()("RegistryError", { message: Schema.String }) {}

function assertUnique(kind: string, ids: ReadonlyArray<string>): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) throw new RegistryError({ message: `duplicate ${kind} id "${id}"` });
    seen.add(id);
  }
}

const byOrder = <T extends { readonly order: number; readonly id: string }>(a: T, b: T) =>
  a.order - b.order || a.id.localeCompare(b.id);

/**
 * Turns the glob of `features/<id>/register.ts` modules into one registry.
 * Fails loudly on duplicate ids and on a feature whose id differs from its
 * folder, so parallel feature work cannot silently collide.
 */
export function collectFeatures(
  modules: Readonly<Record<string, { readonly default: FeatureDefinition }>>,
): Registry {
  const features: Array<FeatureDefinition> = [];
  for (const [file, module] of Object.entries(modules).toSorted(([a], [b]) => a.localeCompare(b))) {
    const feature = module.default;
    if (!feature || typeof feature.id !== "string") {
      throw new RegistryError({ message: `${file} must default-export defineFeature({ id, … })` });
    }
    const folder = /\/([^/]+)\/register\.tsx?$/.exec(file)?.[1];
    if (folder !== undefined && folder !== feature.id) {
      throw new RegistryError({ message: `${file} declares id "${feature.id}"; use its folder name "${folder}"` });
    }
    features.push(feature);
  }
  assertUnique("feature", features.map((feature) => feature.id));
  const sidebar = features.flatMap((feature) => feature.sidebar ?? []);
  const details = features.flatMap((feature) => feature.details ?? []);
  const commands = features.flatMap((feature) => feature.commands ?? []);
  assertUnique("sidebar section", sidebar.map((section) => section.id));
  assertUnique("details section", details.map((section) => section.id));
  const botSettings = features.flatMap((feature) => feature.botSettings ?? []);
  assertUnique("Bot settings page", botSettings.map((page) => page.id));
  assertUnique("command", commands.map((command) => command.id));
  const toolbar = features.flatMap((feature) => feature.toolbar ?? []);
  const paletteSources = features.flatMap((feature) => feature.paletteSources ?? []);
  const overlays = features.flatMap((feature) => feature.overlays ?? []);
  assertUnique("toolbar item", toolbar.map((item) => item.id));
  assertUnique("palette source", paletteSources.map((source) => source.id));
  assertUnique("overlay", overlays.map((overlay) => overlay.id));
  const mainHosts = features.flatMap((feature) => feature.mainHosts ?? []);
  assertUnique("main host path", mainHosts.map((host) => host.path));
  // Two commands on one key would race; the first registered would win silently.
  // A sequence ("g h") also clashes with a shortcut that is its prefix ("g", "g h j").
  const chords = new Map<string, string>();
  for (const command of commands) {
    if (!command.shortcut) continue;
    let chord: string;
    try {
      chord = canonicalChord(command.shortcut);
    } catch (error) {
      throw new RegistryError({ message: `command "${command.id}": ${(error as Error).message}` });
    }
    const taken = chords.get(chord);
    if (taken) throw new RegistryError({ message: `shortcut "${command.shortcut}" of "${command.id}" is already used by "${taken}"` });
    for (const [other, owner] of chords) {
      if (`${other} `.startsWith(`${chord} `) || `${chord} `.startsWith(`${other} `)) {
        throw new RegistryError({ message: `shortcut "${command.shortcut}" of "${command.id}" overlaps the key sequence of "${owner}"` });
      }
    }
    chords.set(chord, command.id);
  }
  const slot = (name: SidebarSlot) => sidebar.filter((section) => (section.slot ?? "main") === name).toSorted(byOrder);
  const area = (name: ToolbarItem["area"]) => toolbar.filter((item) => item.area === name).toSorted(byOrder);
  return {
    features,
    sidebar: { top: slot("top"), main: slot("main"), footer: slot("footer"), account: slot("account") },
    details: details.toSorted(byOrder),
    botSettings: botSettings.toSorted(byOrder),
    commands,
    toolbar: { start: area("start"), end: area("end") },
    paletteSources,
    overlays,
    mainHosts,
  };
}

/** Throws when two features claim the same path (route ownership, see registry/types.ts). */
export function assertUniqueRoutePaths(routes: ReadonlyArray<{ readonly feature: string; readonly path: string }>): void {
  const owners = new Map<string, string>();
  for (const { feature, path } of routes) {
    const key = path.replace(/\/+$/, "") || "/";
    const owner = owners.get(key);
    if (owner) throw new Error(`route "${key}" is registered by both "${owner}" and "${feature}"`);
    owners.set(key, feature);
  }
}
