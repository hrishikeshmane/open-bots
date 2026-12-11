/**
 * The lineup: the whole family side by side, the way it is judged. The shipped family at 96px on dark and
 * on light, at 36px in a sidebar mock (the size they live at), and one hero per character at 192px
 * with its states at 64px. The heroes take the gallery's reaction
 * buttons, so every face can be seen on every body.
 */
import { AVATAR_SHAPES, BOT_COLORS, SHAPE_NAMES } from "@open-bots/bot-kit/bots";
import { AVATAR_STATES, BotAvatar, type AvatarState, type BotAvatarHandle } from "@open-bots/bot-ui/avatar/BotAvatar";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { ReactNode } from "react";

const hex = (index: number) => BOT_COLORS[index % BOT_COLORS.length]!.hex;

/** What the sidebar mock's rows are doing, as the roster reports it. */
const ROW_STATES: ReadonlyArray<AvatarState | null> = ["idle", "needs-you", null, "working", null, "failed", null, "needs-you", "idle", null, "asleep", null];

function Surface(props: { readonly dark: boolean; readonly className?: string; readonly children: ReactNode }) {
  return (
    <div className={cn("rounded-2xl p-5", props.dark ? "dark bg-[#0e0e0e] text-[#e8e8ea]" : "bg-white text-[#1d1d20] ring-1 ring-black/10", props.className)} data-testid={props.dark ? "lineup-dark" : "lineup-light"}>
      {props.children}
    </div>
  );
}

/** The family in one row, always: a narrow window scrolls it rather than wrapping it. */
function Family(props: { readonly size: number; readonly offset: number; readonly state: AvatarState | null | undefined }) {
  return (
    <div className="flex items-end gap-4 overflow-x-auto pb-1" data-testid={`lineup-${props.size}`}>
      {AVATAR_SHAPES.map((shape, index) => (
        <div className="grid shrink-0 justify-items-center gap-1.5" key={shape}>
          <BotAvatar color={hex(index + props.offset)} seed={`lineup-${shape}-${props.size}`} shape={shape} size={props.size} state={props.state} />
          <span className="text-[10px] opacity-60">{SHAPE_NAMES[shape]}</span>
        </div>
      ))}
    </div>
  );
}

function SidebarMock(props: { readonly dark: boolean }) {
  return (
    <div className={cn("w-[260px] rounded-xl p-2", props.dark ? "bg-[#121212]" : "bg-[#f5f5f7]")} data-testid="lineup-sidebar">
      {AVATAR_SHAPES.map((shape, index) => (
        <div className={cn("flex items-center gap-2.5 rounded-lg px-2 py-1.5", index === 3 && (props.dark ? "bg-[#1f1f1f]" : "bg-white"))} key={shape}>
          <BotAvatar color={hex(index + 5)} seed={`sidebar-${shape}`} shape={shape} size={36} state={ROW_STATES[index % ROW_STATES.length]} />
          <div className="min-w-0 text-[13px] leading-tight">
            <div className="truncate font-medium">{SHAPE_NAMES[shape]}</div>
            <div className="truncate text-xs opacity-60">{ROW_STATES[index % ROW_STATES.length] === "needs-you" ? "Has a question" : ROW_STATES[index % ROW_STATES.length] === "working" ? "Working…" : ROW_STATES[index % ROW_STATES.length] === "failed" ? "Something went wrong" : "Approved. I saved the notes."}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

function Hero(props: { readonly shape: (typeof AVATAR_SHAPES)[number]; readonly index: number; readonly pokes: (handle: BotAvatarHandle | null) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-6" data-testid={`hero-${props.shape}`}>
      <div className="grid justify-items-center gap-2">
        <BotAvatar color={hex(props.index)} ref={props.pokes} seed={`hero-${props.shape}`} shape={props.shape} size={192} state="idle" />
        <span className="text-xs font-medium">{SHAPE_NAMES[props.shape]}</span>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        {AVATAR_STATES.map((state) => (
          <div className="grid justify-items-center gap-1.5" key={state}>
            <BotAvatar color={hex(props.index)} seed={`hero-${props.shape}-${state}`} shape={props.shape} size={64} state={state} />
            <span className="text-[10px] opacity-60">{state}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Lineup(props: { readonly state: AvatarState | null | undefined; readonly pokes: (handle: BotAvatarHandle | null) => void }) {
  return (
    <div className="grid gap-4" data-testid="gallery-lineup">
      <Surface dark>
        <Family offset={0} size={96} state={props.state} />
      </Surface>
      <Surface dark={false}>
        <Family offset={0} size={96} state={props.state} />
      </Surface>
      <div className="flex flex-wrap gap-4">
        <Surface dark>
          <SidebarMock dark />
        </Surface>
        <Surface dark={false}>
          <SidebarMock dark={false} />
        </Surface>
        <Surface className="grid content-start gap-4" dark>
          <Family offset={3} size={36} state={props.state} />
          <Family offset={6} size={24} state={props.state} />
          <Family offset={9} size={20} state={props.state} />
        </Surface>
        <Surface className="grid content-start gap-4" dark={false}>
          <Family offset={3} size={36} state={props.state} />
          <Family offset={6} size={24} state={props.state} />
          <Family offset={9} size={20} state={props.state} />
        </Surface>
      </div>
      <Surface className="grid gap-6" dark>
        {AVATAR_SHAPES.map((shape, index) => (
          <Hero index={index} key={shape} pokes={props.pokes} shape={shape} />
        ))}
      </Surface>
      <Surface className="grid gap-6" dark={false}>
        {AVATAR_SHAPES.map((shape, index) => (
          <Hero index={index + 6} key={shape} pokes={props.pokes} shape={shape} />
        ))}
      </Surface>
    </div>
  );
}
