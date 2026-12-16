/**
 * Reconnects the moment the computer answers again. While the server's connection is down, the
 * connection waits between tries on a backoff that doubles up to five minutes, so a page left open
 * across `openbots stop` and `start` went on saying "OpenBots' server isn't answering" for a minute
 * or more after the server was back. Here, while the connection is down, this origin is probed
 * (`useAppReach`, every 10 s); when it starts answering, the connection tries again at once (its
 * backoff starts over), so the page is back within one probe of `openbots start`.
 */
import { useEffect, useRef } from "react";

import { t3 } from "../../connection/client";
import { runCommand } from "../../lib/commands";
import { useAppReach } from "../../lib/reach";
import { useActiveServer } from "./health";

/** Whether to try again now: the server is down and this origin has just started answering. */
export function retryWhenBack(input: { readonly down: boolean; readonly reachable: boolean | null; readonly wasReachable: boolean | null }): boolean {
  return input.down && input.reachable === true && input.wasReachable !== true;
}

export function ReconnectWhenBack() {
  const { environment, health } = useActiveServer();
  const down = health.state === "server-down";
  const reachable = useAppReach(down);
  const was = useRef<boolean | null>(null);
  const environmentId = environment?.environmentId ?? null;
  useEffect(() => {
    const wasReachable = was.current;
    was.current = reachable;
    if (environmentId !== null && retryWhenBack({ down, reachable, wasReachable })) void runCommand(t3.servers.retry, environmentId);
  }, [down, reachable, environmentId]);
  return null;
}
