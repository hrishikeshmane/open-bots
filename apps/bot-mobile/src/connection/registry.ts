import { AtomRegistry } from "effect/reactivity";

/** The app's one atom registry (provided in App.tsx), as bot-web's lib/atomRegistry.ts. */
export const appAtomRegistry = AtomRegistry.make();
