/**
 * The avatar gallery (dev only, ./register.ts). Light and dark side by side; the state buttons drive
 * every live avatar on the page, the reaction buttons poke the large ones.
 */
import { AVATAR_SHAPES, BOT_COLORS, SHAPE_NAMES } from "@open-bots/bot-kit/bots";
import { AVATAR_STATES, BotAvatar, REACTIONS, type AvatarReaction, type AvatarState, type BotAvatarHandle } from "@open-bots/bot-ui/avatar/BotAvatar";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useRef, useState, type ReactNode } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";

const SIZES = [16, 20, 24, 32, 48, 64, 96] as const;
const COLUMNS = [0, 3, 5, 10] as const;
const REACTION_NAMES = Object.keys(REACTIONS) as ReadonlyArray<AvatarReaction>;
type Choice = AvatarState | "still";

function Panel(props: { readonly dark: boolean; readonly children: ReactNode }) {
  return (
    <section className={cn("grid gap-6 rounded-2xl p-5", props.dark ? "dark bg-[#000] text-[#e8e8ea]" : "bg-[#fcfcfc] text-[#1d1d20] ring-1 ring-black/10")} data-testid={props.dark ? "gallery-dark" : "gallery-light"}>
      <h2 className="text-sm font-medium opacity-70">{props.dark ? "Dark" : "Light"}</h2>
      {props.children}
    </section>
  );
}

function Row(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <h3 className="text-xs opacity-60">{props.title}</h3>
      <div className="flex flex-wrap items-end gap-3">{props.children}</div>
    </div>
  );
}

function Sheet(props: { readonly state: AvatarState | undefined; readonly pokes: (handle: BotAvatarHandle | null) => void }) {
  return (
    <>
      <Row title="Characters × colors (48px)">
        {AVATAR_SHAPES.map((shape, index) => (
          <div className="grid gap-1" key={shape}>
            {COLUMNS.map((offset) => (
              <BotAvatar color={BOT_COLORS[(index + offset) % BOT_COLORS.length]!.hex} key={offset} seed={`${shape}-${offset}`} shape={shape} size={48} state={props.state} />
            ))}
            <span className="text-center text-[10px] opacity-60">{SHAPE_NAMES[shape]}</span>
          </div>
        ))}
      </Row>
      <Row title="Palette">
        {BOT_COLORS.map((color, index) => (
          <div className="grid justify-items-center gap-1" key={color.id}>
            <BotAvatar color={color.hex} seed={color.id} shape={AVATAR_SHAPES[index]!} size={40} state={props.state} />
            <span className="text-[10px] opacity-60">{color.name}</span>
          </div>
        ))}
      </Row>
      <Row title="Every state (64px, live)">
        {AVATAR_STATES.map((state, index) => (
          <div className="grid justify-items-center gap-1" data-gallery-state={state} key={state}>
            <div className="flex gap-2">
              {[0, 4, 8].map((offset) => (
                <BotAvatar color={BOT_COLORS[(index * 2 + offset) % BOT_COLORS.length]!.hex} key={offset} seed={`${state}-${offset}`} shape={AVATAR_SHAPES[(index + offset) % AVATAR_SHAPES.length]!} size={64} state={state} />
              ))}
            </div>
            <span className="text-[11px] opacity-70">{state}</span>
          </div>
        ))}
      </Row>
      <Row title="Sizes 16 / 20 / 24 / 32 / 48 / 64 / 96 (compact below 40)">
        {(["antenna", "kit", "sprout"] as const).map((shape, index) => (
          <div className="flex items-end gap-3" key={shape}>
            {SIZES.map((size) => (
              <BotAvatar color={BOT_COLORS[index * 4]!.hex} key={size} seed={`${shape}-size`} shape={shape} size={size} state={props.state} />
            ))}
          </div>
        ))}
      </Row>
      <Row title="Reactions (96px; the buttons above poke these)">
        {(["bunny", "cub", "mushroom"] as const).map((shape, index) => (
          <BotAvatar color={BOT_COLORS[index * 3 + 1]!.hex} key={shape} ref={props.pokes} seed={`${shape}-react`} shape={shape} size={96} state={props.state ?? "idle"} />
        ))}
      </Row>
    </>
  );
}

/** `?perf=96`: that many live avatars in view, for traces (default 30). */
function PerfGrid(props: { readonly count: number }) {
  return (
    <div className="flex flex-wrap gap-3" data-testid="gallery-perf">
      {Array.from({ length: props.count }, (_, index) => (
        <BotAvatar
          color={BOT_COLORS[index % BOT_COLORS.length]!.hex}
          key={index}
          seed={`perf-${index}`}
          shape={AVATAR_SHAPES[index % AVATAR_SHAPES.length]!}
          size={index % 3 === 0 ? 48 : 32}
          state={index % 4 === 0 ? "working" : index % 7 === 0 ? "needs-you" : "idle"}
        />
      ))}
    </div>
  );
}

export function AvatarGalleryPage() {
  const perfParam = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("perf");
  const perf = perfParam === null ? null : Number(perfParam) || 30;
  const [choice, setChoice] = useState<Choice>("idle");
  const handles = useRef(new Set<BotAvatarHandle>());
  const pokes = (handle: BotAvatarHandle | null) => {
    if (handle) handles.current.add(handle);
  };
  const state = choice === "still" ? undefined : choice;
  return (
    <>
      <PageHeader noDetailsToggle title="Avatars (dev)" />
      <PageBody>
        <div className="grid gap-4 pb-10">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(["still", ...AVATAR_STATES] as const).map((name) => (
              <button
                className={cn("press rounded-full px-3 py-1.5 ring-1 ring-border", choice === name && "bg-control font-medium")}
                data-testid={`gallery-state-${name}`}
                key={name}
                onClick={() => setChoice(name)}
                type="button"
              >
                {name}
              </button>
            ))}
            <span className="mx-2 opacity-40">|</span>
            {REACTION_NAMES.map((name) => (
              <button className="press rounded-full px-3 py-1.5 ring-1 ring-border" data-testid={`gallery-react-${name}`} key={name} onClick={() => handles.current.forEach((handle) => handle.react(name))} type="button">
                {name}
              </button>
            ))}
          </div>
          {perf !== null ? (
            <PerfGrid count={perf} />
          ) : (
            <div className="grid gap-4 xl:grid-cols-2">
              <Panel dark={false}>
                <Sheet pokes={pokes} state={state} />
              </Panel>
              <Panel dark>
                <Sheet pokes={pokes} state={state} />
              </Panel>
            </div>
          )}
        </div>
      </PageBody>
    </>
  );
}
