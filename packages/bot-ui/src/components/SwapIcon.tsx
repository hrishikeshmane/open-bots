/**
 * An icon that changes in place to confirm what a press did (Copy, then the check): the new icon
 * comes in as the composer's controls swap (Grok's 120 ms feedback step: opacity, and scale from
 * 0.9, --duration-swap on --ease-out), so a 12-16px swap reads as "done" instead of a flicker. It
 * may come tens of times a day, so it stays that short. MorphIcon's rule, for lucide-react icons:
 * - the icon a control mounts with never animates, so a reply's code blocks and tables don't pop
 *   their buttons as they render;
 * - after the first change, each later one pops too (the check going back to Copy);
 * - from the keyboard nothing moves (`data-pointer-motion`: a key's action never animates);
 * - under reduced motion only the fade runs (the scale is motion-safe).
 * Nothing runs at rest: one transition per change, on the compositor (opacity and scale).
 */
import { cloneElement, useState, type ReactElement } from "react";

import { cn } from "../lib/utils";

const SWAP_IN = "transition-[opacity,scale] duration-(--duration-swap) ease-out starting:opacity-0 motion-safe:starting:scale-90";

export function SwapIcon(props: { readonly shown: "first" | "second"; readonly first: ReactElement<{ className?: string }>; readonly second: ReactElement<{ className?: string }> }) {
  const [initial] = useState(props.shown);
  const [changed, setChanged] = useState(false);
  if (!changed && props.shown !== initial) setChanged(true);
  const icon = props.shown === "first" ? props.first : props.second;
  return cloneElement(icon, {
    key: props.shown,
    className: cn(icon.props.className, changed && SWAP_IN),
    ...(changed ? { "data-pointer-motion": "" } : {}),
  } as { className?: string });
}
