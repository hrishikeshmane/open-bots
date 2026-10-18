/**
 * Collects every feature's register.ts. Adding a feature = adding a folder;
 * nobody edits this file. See AGENTS.md "Adding a feature".
 */
import { collectFeatures } from "../app/registry/collect";
import type { FeatureDefinition } from "../app/registry/types";

const modules = import.meta.glob<{ default: FeatureDefinition }>("./*/register.{ts,tsx}", { eager: true });

export const registry = collectFeatures(modules);
