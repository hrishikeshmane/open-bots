// Adapted from T3 Code apps/web/src/components/MorphIcon.tsx @ a9e709f15f (see ../../SYNC.md).
import { createElement, useState } from "react";
import type { IconNode } from "lucide";

import { cn } from "../lib/utils";

export interface MorphIconProps {
  readonly icon: IconNode;
  readonly className?: string | undefined;
}

/**
 * A lucide icon that animates when it changes (copy, then the check): the new icon pops in on
 * OpenBots' spring, a fade only under reduced motion. The first icon a control mounts with never
 * animates, so a reply's code blocks and tables don't pop their buttons as they render.
 */
export function MorphIcon({ icon, className }: MorphIconProps) {
  const [first] = useState(icon);
  const [changed, setChanged] = useState(false);
  if (!changed && icon !== first) setChanged(true);
  return (
    <svg
      key={icon === first ? "first" : "next"}
      aria-hidden="true"
      className={cn(changed && "enter-pop", className)}
      fill="none"
      height="24"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width="24"
      xmlns="http://www.w3.org/2000/svg"
    >
      {icon.map(([tag, attributes], index) => createElement(tag, { key: index, ...attributes }))}
    </svg>
  );
}
