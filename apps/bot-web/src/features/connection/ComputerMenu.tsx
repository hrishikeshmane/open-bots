/**
 * The sidebar's "This computer" circle (shell design §2): a menu of the computers this browser
 * knows (the saved servers, as Settings › Servers lists them), the one in use checked, each with its
 * health dot; "Add a computer" goes to the pairing page. The circle carries an amber dot while one
 * of them can't be reached, so a computer gone quiet shows without opening anything.
 */
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useNavigate } from "@tanstack/react-router";
import { CheckIcon, LaptopIcon, PlusIcon } from "lucide-react";
import type { ReactNode } from "react";

import { setActiveEnvironment, useActiveEnvironment, useSavedEnvironments, type SavedEnvironment } from "../../connection/hooks";
import { useReachCause } from "../../lib/reach";
import { shortHostLabel, useServerHealth } from "./health";
import { HealthDot } from "./ui";

/** A computer that is there but can't be used now (not merely connecting). */
const OFFLINE = new Set(["server-down", "blocked", "unauthorized", "offline"]);

export function ComputerMenu(props: { readonly className: string; readonly children?: ReactNode }) {
  const navigate = useNavigate();
  const { environments } = useSavedEnvironments();
  const active = useActiveEnvironment();
  const label = active ? shortHostLabel(active.label) : "No computer";
  return (
    <Menu>
      <MenuTrigger aria-label={`Computers: ${label}`} className={cn(props.className, "relative data-popup-open:bg-pill-hover data-popup-open:text-foreground")} data-testid="sidebar-computer" title={`This computer: ${label}`}>
        <LaptopIcon />
        {environments.map((environment) => (
          <OfflineDot environment={environment} key={environment.environmentId} />
        ))}
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-56 max-w-72" data-testid="sidebar-computer-menu" side="bottom" sideOffset={6}>
        {environments.length > 0 ? (
          <MenuGroup>
            <MenuGroupLabel>Computers</MenuGroupLabel>
            {environments.map((environment) => (
              <ComputerItem active={environment.environmentId === active?.environmentId} environment={environment} key={environment.environmentId} />
            ))}
          </MenuGroup>
        ) : null}
        {environments.length > 0 ? <MenuSeparator /> : null}
        <MenuItem data-testid="sidebar-computer-add" onClick={() => void navigate({ to: "/connect" })}>
          <PlusIcon />
          Add a computer
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function ComputerItem(props: { readonly environment: SavedEnvironment; readonly active: boolean }) {
  const { environment, active } = props;
  const health = useServerHealth(environment);
  // The page's cause is the computer's in use; another one has only its own state.
  const cause = useReachCause();
  return (
    <MenuItem data-active={active || undefined} data-state={health.state} data-testid="sidebar-computer-item" onClick={() => setActiveEnvironment(environment.environmentId)}>
      <HealthDot state={health.state} />
      <span className="min-w-0 flex-1">
        <span className="block truncate" dir="auto" title={environment.label}>
          {shortHostLabel(environment.label)}
        </span>
        {health.state === "connected" ? null : <span className="block truncate text-xs text-muted-foreground">{(active ? cause : null) ?? health.label}</span>}
      </span>
      {active ? <CheckIcon aria-label="In use" className="text-foreground" /> : null}
    </MenuItem>
  );
}

/** One saved computer's share of the circle's dot: drawn only while that one is offline (they stack in one place). */
function OfflineDot(props: { readonly environment: SavedEnvironment }) {
  const health = useServerHealth(props.environment);
  if (!OFFLINE.has(health.state)) return null;
  return <span aria-hidden="true" className="absolute end-0.5 top-0.5 size-2 rounded-full bg-warning shadow-[0_0_0_2px_var(--sidebar)]" data-testid="sidebar-computer-offline" />;
}
