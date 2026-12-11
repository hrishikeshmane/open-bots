// OpenBots' stand-in for `gt-react`, T3's translation library, in the files copied from T3's web
// app (scripts/sync-ui.mjs sends their `gt-react` imports here). OpenBots is English only: every
// call returns the English text the copy carries, with its values filled in. No provider, no
// catalog, nothing loaded. Only the names the copies use are here.
import { createElement, Fragment, type ReactNode } from "react";

/** What `msg()` returns in T3: here always the English text itself. */
export type Msg = string;

type Values = Readonly<Record<string, unknown>>;
type Slot = Values | string | number;
type Tag = (strings: TemplateStringsArray, ...slots: ReadonlyArray<Slot>) => string;

/** A tagged template's slot is `${{ name: value }}`: one named value. */
const slotText = (slot: Slot): string => String(typeof slot === "object" ? Object.values(slot)[0] ?? "" : slot);

const fillTemplate: Tag = (strings, ...slots) => strings.reduce((text, part, index) => text + part + (index < slots.length ? slotText(slots[index] as Slot) : ""), "");

/** `{name}` placeholders of a plain string, from `values`. */
const fillNamed = (text: string, values?: Values): string => (values ? text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole)) : text);

const isTemplate = (value: unknown): value is TemplateStringsArray => Array.isArray(value) && "raw" in value;

interface Translate {
  (strings: TemplateStringsArray, ...slots: ReadonlyArray<Slot>): string;
  (text: string, values?: Values): string;
  /** `gt({ context })` names the string's place for translators: the same tag here. */
  (options: Values): Tag;
}

const translate = ((first: TemplateStringsArray | string | Values, ...rest: ReadonlyArray<unknown>) => {
  if (isTemplate(first)) return fillTemplate(first, ...(rest as ReadonlyArray<Slot>));
  if (typeof first === "string") return fillNamed(first, rest[0] as Values | undefined);
  return fillTemplate;
}) as Translate;

/** Marks a sentence outside React. */
export const msg: Translate = translate;

/** The translate function a component calls: gt`Close`, gt({ context })`Close`. */
export const useGT = (): Translate => translate;

/** Translated JSX in T3: its children as they are. */
export function T({ children }: { readonly children?: ReactNode }) {
  return createElement(Fragment, null, children);
}

/** A value inside `<T>` that translators leave alone. */
export function Var({ children }: { readonly children?: ReactNode }) {
  return createElement(Fragment, null, children);
}
