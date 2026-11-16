/**
 * The phone home's connection state (R3-002). Phones show the roster at "/", not the desktop
 * Home, and the roster has nothing to show without a server, so a fresh phone got a blank page.
 * Unpaired: what this is, one primary "Connect a server", and how to pair with a link (a narrow
 * window on the computer itself: the code, as the desktop Home has it). Paired
 * but in trouble (revoked, down, offline): the same notice desktop Home shows. Desktop and
 * tablet render nothing here (their Home has it).
 */
import { Button } from "@open-bots/bot-ui/components/button";
import { EmptyState } from "@open-bots/bot-ui/components/empty-state";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { useShell } from "../../app/shell/ShellContext";
import { remoteConfig } from "../../connection/runtimeConfig";
import { askingLauncher, ConnectBrowser } from "./ConnectBrowser";
import { ConnectionNotice } from "./ConnectionNotice";
import { useActiveServer } from "./health";
import { PairThisPhone, PhonePushOptIn } from "./PairThisPhone";
import { launcherCli } from "./ui";

export function PhoneConnectionHome() {
  const { mode } = useShell();
  const { health } = useActiveServer();
  if (mode !== "phone") return null;
  if (health.state !== "none") return <ConnectionNotice className="mx-1 mt-3" />;
  // Served over remote access (the installed app on a phone): pair with a code from the computer.
  if (remoteConfig() !== null) return <RemoteFirstRun />;
  // A narrow window on the computer itself: connect it with a code, as the desktop Home does.
  if (askingLauncher() !== null) return <NarrowFirstRun />;
  return <PhoneFirstRun />;
}

function NarrowFirstRun() {
  return (
    <EmptyState
      action={<ConnectBrowser command={launcherCli().pairCommand} />}
      className="pt-14"
      data-testid="phone-first-run"
      line="This browser isn't connected to OpenBots yet."
      title="Connect this browser"
    />
  );
}

/** The installed app, unpaired, on the remote address: "Pair this phone", then the push opt-in. */
function RemoteFirstRun() {
  const [paired, setPaired] = useState(false);
  const navigate = useNavigate();
  return (
    <div className="flex flex-col items-center px-5 pt-14 pb-6" data-testid="remote-first-run">
      {paired ? <PhonePushOptIn onDone={() => void navigate({ to: "/", replace: true })} /> : <PairThisPhone onPaired={() => setPaired(true)} />}
    </div>
  );
}

function PhoneFirstRun() {
  return (
    <EmptyState
      action={
        <Button className="h-11 rounded-full px-5 text-[16px] touch-manipulation" data-testid="phone-connect" render={<Link to="/connect" />}>
          Connect a server
        </Button>
      }
      className="pt-14"
      data-testid="phone-first-run"
      line="Your Bots live on a computer you run OpenBots on. Open a link from it on this phone, or paste one here."
      title="Connect your server"
    />
  );
}
