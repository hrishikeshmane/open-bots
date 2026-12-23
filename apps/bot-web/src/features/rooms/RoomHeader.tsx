/**
 * A group chat's header, the DM's (features/chat/ChatHeader.tsx; grok-visual-gap §2): 60px, no bar
 * and no divider. The members' faces and the name float in a pill centred over the chat, and a
 * press opens the room's panel (also ⌘\). Share sits at the end. Phones: Back, the pill, the
 * panel toggle, over the feed with the canvas fading out under them.
 */
import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ChevronLeftIcon, Share2Icon } from "lucide-react";

import { DetailsToggle } from "../../app/shell/PageHeader";
import { useShell } from "../../app/shell/ShellContext";
import { toast } from "../../lib/toast";
import { RoomFaces, type RoomFace } from "./RoomFaces";
import type { RoomBadge } from "./roomRow";

/** ChatHeader's fade over the feed's top 24px (its `HEADER_FADE`). */
const HEADER_FADE =
  "linear-gradient(to bottom, var(--canvas) calc(100% - 24px), color-mix(in srgb, var(--canvas) 82%, transparent) calc(100% - 17px), color-mix(in srgb, var(--canvas) 50%, transparent) calc(100% - 10px), color-mix(in srgb, var(--canvas) 18%, transparent) calc(100% - 4px), transparent)";

export interface RoomHeaderProps {
  readonly name: string;
  readonly faces: ReadonlyArray<RoomFace>;
  readonly badge: RoomBadge | null;
}

export function RoomHeader(props: RoomHeaderProps) {
  return useShell().mode === "phone" ? <PhoneRoomHeader {...props} /> : <DesktopRoomHeader {...props} />;
}

function DesktopRoomHeader(props: RoomHeaderProps) {
  return (
    // Three columns: the pill centred while it fits, and when the row is short (a large text size, a
    // narrow pane) it takes the empty start column's room before its name is cut; Share keeps its own.
    <header
      className="pointer-events-none relative z-10 -mb-6 grid h-15 shrink-0 grid-cols-[minmax(0,1fr)_auto_1fr] items-center gap-2 px-3 sm:ps-4 sm:pe-3"
      data-app-region="chat-header"
      data-testid="room-header"
      style={{ backgroundImage: HEADER_FADE }}
    >
      <span aria-hidden="true" />
      <div className="pointer-events-auto flex min-w-0" data-testid="room-header-pill">
        <h1 className="flex min-w-0">
          <PanelPill {...props} />
        </h1>
      </div>
      <span className="pointer-events-auto flex justify-end">
        <ShareButton name={props.name} />
      </span>
    </header>
  );
}

/** The faces and the name; a press toggles the room's panel. */
function PanelPill(props: RoomHeaderProps & { readonly phone?: boolean }) {
  const shell = useShell();
  return (
    <button
      aria-label={`${props.name}: ${shell.detailsOpen ? "hide" : "show"} panel`}
      aria-pressed={shell.detailsOpen}
      className={cn(
        "press finger-hit relative inline-flex min-w-0 items-center rounded-full bg-surface outline-none [--row-surface:var(--surface)] focus-visible:ring-2 focus-visible:ring-ring",
        props.phone ? "pointer-events-auto h-11 max-w-full gap-1.5 ps-1.5 pe-3 shadow-float" : "h-10 gap-2 ps-1.5 pe-3.5 hover:bg-control",
      )}
      data-testid="room-pill-toggle"
      onClick={shell.toggleDetails}
      type="button"
    >
      <RoomFaces badge={props.badge} faces={props.faces} size={props.phone ? 30 : 28} />
      <span className={cn("block min-w-0 truncate text-strong", props.phone ? "text-15 font-semibold" : "text-15 font-medium")} data-testid="room-header-name" dir="auto" title={props.name}>
        {props.name}
      </span>
    </button>
  );
}

/** Share: copies the group chat's link, said in one toast however often it is pressed (the DM's pill, a round icon while the panel is open). */
function ShareButton(props: { readonly name: string }) {
  const shell = useShell();
  const copy = () => {
    void navigator.clipboard.writeText(window.location.href).then(
      () => toast({ id: "share-link", title: "Link copied" }),
      () => toast({ id: "share-link", type: "error", title: "Couldn't copy the link" }),
    );
  };
  return (
    <button
      aria-label={shell.detailsOpen ? `Copy link to ${props.name}` : undefined}
      className={cn(
        "press finger-hit relative inline-flex h-9 shrink-0 items-center justify-center rounded-full bg-surface text-14 text-foreground outline-none hover:bg-control focus-visible:ring-2 focus-visible:ring-ring",
        shell.detailsOpen ? "w-9" : "px-4",
      )}
      data-testid="room-share"
      onClick={copy}
      title={`Copy link to ${props.name}`}
      type="button"
    >
      {shell.detailsOpen ? <Share2Icon aria-hidden="true" className="size-4" /> : "Share"}
    </button>
  );
}

function PhoneRoomHeader(props: RoomHeaderProps) {
  return (
    // Solid canvas down to the pill's bottom, then an 18px fade (ChatHeader's phone header).
    <header
      className="pointer-events-none absolute inset-x-0 top-0 z-10 bg-[linear-gradient(to_bottom,var(--canvas)_calc(100%_-_18px),transparent)] px-4 pt-[calc(env(safe-area-inset-top)+10px)] pb-[18px]"
      data-phone-header=""
      data-testid="room-header"
    >
      <div className="flex items-center gap-2">
        <Button
          aria-label="Back"
          className="pointer-events-auto size-11! rounded-full bg-surface text-strong shadow-float [--control-icon-color:currentColor] [&_svg]:size-5"
          data-testid="chat-back"
          render={<Link to="/" />}
          size="icon-xl"
          variant="ghost"
        >
          <ChevronLeftIcon />
        </Button>
        <span className="flex min-w-0 flex-1">
          <PanelPill {...props} phone />
        </span>
        <span className="pointer-events-auto shrink-0">
          <DetailsToggle />
        </span>
      </div>
    </header>
  );
}
