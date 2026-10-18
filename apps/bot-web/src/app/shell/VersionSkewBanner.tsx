import { resolveVersionSkew } from "@open-bots/t3-adapter";
import { TriangleAlertIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useActiveEnvironment, useServerInfo } from "../../connection/hooks";
import { EXPECTED_T3_VERSION } from "../version";

/** Shown above every page when the server's T3 version differs from the pinned one. */
export function VersionSkewBanner() {
  const environment = useActiveEnvironment();
  const info = useServerInfo(environment?.environmentId ?? null);
  const skew = resolveVersionSkew(info?.serverVersion, EXPECTED_T3_VERSION);
  const key = skew ? `${environment?.environmentId}:${skew.serverVersion}` : null;
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!skew || dismissed === key) return null;
  return (
    <div
      className="flex items-center gap-2 border-b border-warning/30 bg-warning-surface px-4 py-2 text-xs text-warning-foreground"
      data-testid="version-skew-banner"
      role="status"
    >
      <TriangleAlertIcon className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1">{skew.message}</span>
      <button aria-label="Dismiss" className="rounded p-0.5 hover:bg-warning/10" onClick={() => setDismissed(key)} type="button">
        <XIcon className="size-3.5" />
      </button>
    </div>
  );
}
