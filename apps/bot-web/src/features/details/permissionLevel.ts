/**
 * A Bot's permission level as the launcher has it (`GET /v1/permissions`, bot-kit `levelOf`), read
 * once per mount: the panel's Permissions row. null with no launcher, before it answers, or when it
 * can't (an older launcher): then the row isn't shown.
 */
import { levelOf, type PermissionLevel } from "@open-bots/bot-kit/permissions";
import { useEffect, useState } from "react";

import { launcherControlClient, useLauncherControl } from "../../connection/control";

export function usePermissionLevel(slug: string): PermissionLevel | null {
  const control = useLauncherControl();
  const [level, setLevel] = useState<PermissionLevel | null>(null);
  useEffect(() => {
    const client = launcherControlClient(control);
    if (client === null) return setLevel(null);
    let live = true;
    void client.permissions.get().then((result) => {
      if (live) setLevel(result.ok ? levelOf(result.value, slug) : null);
    });
    return () => {
      live = false;
    };
  }, [control, slug]);
  return level;
}
