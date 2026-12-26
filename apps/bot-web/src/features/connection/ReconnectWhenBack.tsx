/**
 * Reconnects the moment the computer answers again. While the server's connection is down, the
 * connection waits between tries on a backoff that doubles up to five minutes, so a page left open
 * across `openbots stop` and `start` went on saying "OpenBots' server isn't answering" for a minute
 * or more after the server was back. Here, while the connection is down, this origin is probed
 * (`useAppReach`, every 10 s); when it starts answering, the connection tries again at once (its
 * backoff starts over), so the page is back within one probe of `openbots start`.
 *
 * On this computer the page asks the launcher before each try (serverPort.ts), so while the
 * connection is down it also asks in between, often at first (an ordinary restart takes seconds) and
 * then every two seconds, and tries again on each yes: the server has its port a moment before it
 * answers on it. One outage is one outage there, whatever its tries read meanwhile: taken as a new
 * one after each try, it tried again some five times a second for as long as the server was down,
 * which used up the questions the launcher answers in a minute.
 */
import { onThisComputer } from "@open-bots/t3-adapter";
import { useEffect, useRef } from "react";

import { t3 } from "../../connection/client";
import { askAgain } from "../../connection/serverPort";
import { runCommand } from "../../lib/commands";
import { useAppReach, useOutageHealth } from "../../lib/reach";
import { useActiveServer } from "./health";

const OFTEN_MS = 250;
const OFTEN_FOR_MS = 10_000;
const ASK_EVERY_MS = 2_000;

const CONNECTING = { state: "connecting" } as const;

/** How long after the last question the next one goes, `since` ms into the outage. */
export const askAfter = (since: number): number => (since < OFTEN_FOR_MS ? OFTEN_MS : ASK_EVERY_MS);

/** Whether to try again now: the server is down and this origin has just started answering. */
export function retryWhenBack(input: { readonly down: boolean; readonly reachable: boolean | null; readonly wasReachable: boolean | null }): boolean {
  return input.down && input.reachable === true && input.wasReachable !== true;
}

export function ReconnectWhenBack() {
  const { environment, health: shown } = useActiveServer();
  // The try that waits for the launcher's answer goes on: another would only start it over.
  const health = shown.asking === true ? CONNECTING : shown;
  const url = environment?.httpBaseUrl ?? null;
  const outage = useOutageHealth(health);
  const down = (url !== null && onThisComputer(url) ? outage : health).state === "server-down";
  const reachable = useAppReach(down);
  const was = useRef<boolean | null>(null);
  const environmentId = environment?.environmentId ?? null;
  useEffect(() => {
    const wasReachable = was.current;
    was.current = reachable;
    if (environmentId !== null && retryWhenBack({ down, reachable, wasReachable })) void runCommand(t3.servers.retry, environmentId);
  }, [down, reachable, environmentId]);
  const trying = useRef(false);
  trying.current = health.state !== "server-down";
  useEffect(() => {
    if (!down || url === null || environmentId === null || !onThisComputer(url)) return;
    const began = performance.now();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let ended = false;
    const next = () => {
      if (!ended) timer = setTimeout(() => void ask(), askAfter(performance.now() - began));
    };
    const ask = async () => {
      // A try under way asks for itself.
      if (!trying.current && (await askAgain(url).catch(() => false)) && !ended && !trying.current) void runCommand(t3.servers.retry, environmentId);
      next();
    };
    next();
    return () => {
      ended = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [down, url, environmentId]);
  return null;
}
