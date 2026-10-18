import { AtomRegistry } from "effect/reactivity";

/** The single atom registry of the app (provided in app/App.tsx). */
export const appAtomRegistry = AtomRegistry.make();
