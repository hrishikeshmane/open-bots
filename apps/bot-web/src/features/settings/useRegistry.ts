/**
 * The feature registry for components that list other features' contributions (the shortcut
 * list, the phone account sheet's footer rows). A feature cannot import `features/index.ts`
 * statically: that file imports every `register.ts`, so the import would be a cycle. It is
 * loaded on first use instead (already evaluated by then, so it resolves at once).
 */
import { useEffect, useState } from "react";

import type { Registry } from "../../app/registry/collect";

let loaded: Registry | null = null;

export function useRegistry(): Registry | null {
  const [registry, setRegistry] = useState<Registry | null>(loaded);
  useEffect(() => {
    if (loaded !== null) return;
    let alive = true;
    void import("../index").then((module) => {
      loaded = module.registry;
      if (alive) setRegistry(loaded);
    });
    return () => {
      alive = false;
    };
  }, []);
  return registry;
}
