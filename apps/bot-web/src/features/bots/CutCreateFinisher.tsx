/**
 * Finishes this tab's create that a reload cut off (QA h-09; `~/lib/bots` cutCreates.ts): once the
 * directory is confirmed, the undo the create would have run, for its own slug only, and one calm
 * notice with New Bot; then, while the note is fresh, the create's project if the server makes it
 * late. An overlay that renders nothing.
 */
import { makeControlClient } from "@open-bots/bot-kit/control";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { t3 } from "../../connection/client";
import { useLauncherControl } from "../../connection/control";
import { cutCreateFailedTitle, cutCreateTitle, refreshBotDirectory, settleCutCreates, useCreatesInProgress } from "../../lib/bots";
import { runCommand } from "../../lib/commands";
import { toast } from "../../lib/toast";

export function CutCreateFinisher() {
  const { environmentId, creating, listedAt, projectIds } = useCreatesInProgress();
  const control = useLauncherControl();
  const navigate = useNavigate();
  // Retry after a failure: settle again even when the listing says the same.
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (environmentId === null || control === null || creating === null || listedAt === null) return;
    const client = makeControlClient(control);
    void settleCutCreates(
      { environmentId, device: control.device, listedAt, creating: JSON.parse(creating), projects: projectIds === "" ? [] : projectIds.split("\n") },
      {
        control: client,
        removeBot: (input) => runCommand(t3.bots.remove, input),
        refresh: () => refreshBotDirectory(client, environmentId),
        notify: (outcome) =>
          outcome.ok
            ? toast({ title: cutCreateTitle(outcome.name), actionProps: { children: "New Bot", onClick: () => void navigate({ to: "/bots/new" }) } })
            : toast({ type: "error", title: cutCreateFailedTitle(outcome.name), description: outcome.error, actionProps: { children: "Retry", onClick: () => setAttempt((n) => n + 1) } }),
      },
    );
  }, [attempt, control, creating, environmentId, listedAt, navigate, projectIds]);
  return null;
}
