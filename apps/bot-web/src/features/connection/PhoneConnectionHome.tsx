/**
 * The phone home's connection state (R3-002). Phones show the roster at "/", not the desktop
 * Home, and the roster has nothing to show without a server, so a fresh phone got a blank page.
 * Unpaired: what this is, one primary "Connect a server", and how to pair with a link. Paired
 * but in trouble (revoked, down, offline): the same notice desktop Home shows. Desktop and
 * tablet render nothing here (their Home has it).
 */
import { Button } from "@open-bots/bot-ui/components/button";
import { Link, useNavigate } from "@tanstack/react-router";
import { PlugZapIcon } from "lucide-react";
import { useState } from "react";

import { useShell } from "../../app/shell/ShellContext";
import { remoteConfig } from "../../connection/runtimeConfig";
import { ConnectionNotice } from "./ConnectionNotice";
import { useActiveServer } from "./health";
import { PairThisPhone, PhonePushOptIn } from "./PairThisPhone";
import { CommandLine, launcherCli } from "./ui";

export function PhoneConnectionHome() {
  const { mode } = useShell();
  const { health } = useActiveServer();
  if (mode !== "phone") return null;
  if (health.state !== "none") return <ConnectionNotice className="mx-1 mt-3" />;
  // Served over remote access (the installed app on a phone): pair with a code from the computer.
  if (remoteConfig() !== null) return <RemoteFirstRun />;
  return <PhoneFirstRun />;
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
  const { pairCommand } = launcherCli();
  return (
    <div className="flex flex-col items-center px-5 pt-14 pb-6 text-center" data-testid="phone-first-run">
      <span className="grid size-14 place-items-center rounded-2xl bg-control text-muted-foreground [&_svg]:size-6">
        <PlugZapIcon />
      </span>
      <h1 className="mt-5 text-[20px] font-semibold text-strong">Connect your server</h1>
      <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted-foreground">
        Your Bots live on an OpenBots server you control. Pair this phone with it to see them here.
      </p>
      <Button className="mt-6 h-12 w-full max-w-xs touch-manipulation text-[16px]" data-testid="phone-connect" render={<Link to="/connect" />}>
        Connect a server
      </Button>
      <div className="mt-8 grid w-full max-w-xs gap-2 text-start">
        <p className="text-[14px] text-muted-foreground">
          Have a pairing link? Open it on this phone, or paste it on the next screen. To print one, run this on the server:
        </p>
        <CommandLine command={pairCommand} />
      </div>
    </div>
  );
}
