import { RegistryContext } from "@effect/atom-react";
import type { Atom } from "effect/reactivity";
import { startTransition, useContext, useEffect, useState } from "react";

/**
 * An atom's value, read at most once per animation frame. A streaming turn sends many full-item
 * updates per second; this batches them so the chat renders once per frame (research 14 §2.2).
 *
 * It subscribes to the registry itself instead of `useAtomValue` + a deferred copy: that pair
 * re-rendered the whole chat synchronously on every socket message (with the old value, so for
 * nothing) and then once more on the frame. Here a change only schedules the frame, and the
 * frame renders only when the value is a new one.
 */
export function useFrameAtomValue<A>(atom: Atom.Atom<A>): A {
  const registry = useContext(RegistryContext);
  const [state, setState] = useState(() => ({ atom, registry, value: registry.get(atom) }));
  // Another atom (a thread switch) is read at once, never a frame late.
  let current = state;
  if (state.atom !== atom || state.registry !== registry) {
    current = { atom, registry, value: registry.get(atom) };
    setState(current);
  }
  useEffect(() => {
    let frame: number | null = null;
    const read = () => {
      frame = null;
      const value = registry.get(atom);
      // A transition: React renders it in slices and yields between them, so a long reply's
      // frame never blocks a drag, a scroll or typing; a newer frame's value replaces it.
      startTransition(() => {
        setState((previous) => (previous.atom === atom && previous.registry === registry && Object.is(previous.value, value) ? previous : { atom, registry, value }));
      });
    };
    const release = registry.subscribe(atom, () => {
      frame ??= window.requestAnimationFrame(read);
    });
    // What changed between this render and the subscription.
    read();
    return () => {
      release();
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [registry, atom]);
  return current.value;
}
