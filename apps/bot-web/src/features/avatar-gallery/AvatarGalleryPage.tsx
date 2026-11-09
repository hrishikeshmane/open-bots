/**
 * The avatar gallery (dev only, ./register.ts): the lineup (./Lineup: the family side by side at
 * 96, 36 and 192px, dark and light) and the states sheet (every state at every size tier, light and
 * dark side by side), at full speed or in slow motion. "Play a reply" walks a few avatars through a
 * reply (work, done, a question) to watch the morphs; the state buttons drive the characters, the
 * reaction buttons poke the heroes and the reaction row.
 */
import { AVATAR_SHAPES, BOT_COLORS, SHAPE_NAMES } from "@open-bots/bot-kit/bots";
import { AVATAR_STATES, BotAvatar, REACTIONS, setAvatarSpeed, type AvatarReaction, type AvatarState, type BotAvatarHandle } from "@open-bots/bot-ui/avatar/BotAvatar";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { Lineup } from "./Lineup";

const TIERS = [
  { name: "still", sizes: [16] },
  { name: "row", sizes: [24, 36] },
  { name: "full", sizes: [48, 72, 96] },
] as const;
const COLUMNS = [0, 3, 5, 10] as const;
const SPEEDS = [1, 0.25, 0.1] as const;
const REACTION_NAMES = Object.keys(REACTIONS) as ReadonlyArray<AvatarReaction>;
type Choice = AvatarState | "still";
type View = "lineup" | "states";

/** A reply, as the app reports it: [state, ms it lasts]. Idle after working shows done first. */
const RUN: ReadonlyArray<readonly [AvatarState, number]> = [
  ["idle", 1600],
  ["working", 3200],
  ["idle", 3200],
  ["needs-you", 3600],
  ["working", 2000],
  ["idle", 2400],
];

function Panel(props: { readonly dark: boolean; readonly children: ReactNode }) {
  return (
    <section className={cn("grid content-start gap-6 rounded-2xl p-5", props.dark ? "dark bg-[#000] text-[#e8e8ea]" : "bg-[#fcfcfc] text-[#1d1d20] ring-1 ring-black/10")} data-testid={props.dark ? "gallery-dark" : "gallery-light"}>
      <h2 className="text-sm font-medium opacity-70">{props.dark ? "Dark" : "Light"}</h2>
      {props.children}
    </section>
  );
}

function Row(props: { readonly title: string; readonly children: ReactNode; readonly action?: ReactNode }) {
  return (
    <div className="grid gap-2">
      <h3 className="flex items-center gap-2 text-xs opacity-60">
        {props.title}
        {props.action}
      </h3>
      <div className="flex flex-wrap items-end gap-3">{props.children}</div>
    </div>
  );
}

const Chip = (props: { readonly on?: boolean; readonly onClick: () => void; readonly testId: string; readonly children: ReactNode }) => (
  <button className={cn("press rounded-full px-3 py-1.5 ring-1 ring-border", props.on && "bg-control font-medium")} data-testid={props.testId} onClick={props.onClick} type="button">
    {props.children}
  </button>
);

/** Every state (rows) at every tier (columns). Done is a passing state: Replay plays it again. */
function Matrix(props: { readonly replay: number }) {
  const rows: ReadonlyArray<Choice> = [...AVATAR_STATES, "still"];
  return (
    <div className="overflow-x-auto" data-testid="gallery-matrix">
      <table className="border-separate border-spacing-x-3 border-spacing-y-2">
        <thead>
          <tr className="text-[10px] opacity-60">
            <th />
            {TIERS.map((tier) => (
              <th className="text-start font-normal" colSpan={tier.sizes.length} key={tier.name}>
                {tier.name}
              </th>
            ))}
          </tr>
          <tr className="text-[10px] opacity-50">
            <th />
            {TIERS.flatMap((tier) => tier.sizes).map((size) => (
              <th className="text-start font-normal tabular-nums" key={size}>
                {size}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((state, index) => (
            <tr data-gallery-state={state} key={state === "done" ? `done-${props.replay}` : state}>
              <td className="pe-2 text-[11px] opacity-70">{state}</td>
              {TIERS.flatMap((tier) => tier.sizes).map((size) => (
                <td className="align-bottom" key={size}>
                  <BotAvatar
                    color={BOT_COLORS[(index * 3) % BOT_COLORS.length]!.hex}
                    seed={`matrix-${state}-${size}`}
                    shape={AVATAR_SHAPES[(index * 2) % AVATAR_SHAPES.length]!}
                    size={size}
                    state={state === "still" ? null : state}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A few avatars that go through a run together, to watch every morph between states. */
function Run(props: { readonly state: AvatarState }) {
  return (
    <div className="flex items-end gap-4" data-run-state={props.state} data-testid="gallery-run-avatars">
      {([24, 36, 72] as const).map((size, index) => (
        <BotAvatar color={BOT_COLORS[index * 4 + 2]!.hex} key={size} seed={`run-${size}`} shape={(["kit", "antenna", "sprout"] as const)[index]} size={size} state={props.state} />
      ))}
      <span className="pb-1 text-[11px] tabular-nums opacity-70">{props.state}</span>
    </div>
  );
}

function Sheet(props: { readonly state: AvatarState | undefined; readonly run: AvatarState; readonly replay: number; readonly pokes: (handle: BotAvatarHandle | null) => void }) {
  return (
    <>
      <Row title="States × sizes (still under 20, row 20–47, full from 48)">
        <Matrix replay={props.replay} />
      </Row>
      <Row title="A reply (the buttons above)">
        <Run state={props.run} />
      </Row>
      <Row title="Reactions (96px; the buttons above, or click one)">
        {(["bunny", "cub", "mushroom"] as const).map((shape, index) => (
          <BotAvatar color={BOT_COLORS[index * 3 + 1]!.hex} key={shape} ref={props.pokes} seed={`${shape}-react`} shape={shape} size={96} state={props.state ?? "idle"} />
        ))}
      </Row>
      <Row title="Characters × colors (48px)">
        {AVATAR_SHAPES.map((shape, index) => (
          <div className="grid gap-1" key={shape}>
            {COLUMNS.map((offset) => (
              <BotAvatar color={BOT_COLORS[(index + offset) % BOT_COLORS.length]!.hex} key={offset} seed={`${shape}-${offset}`} shape={shape} size={48} state={props.state ?? null} />
            ))}
            <span className="text-center text-[10px] opacity-60">{SHAPE_NAMES[shape]}</span>
          </div>
        ))}
      </Row>
      <Row title="Palette (32px)">
        {BOT_COLORS.map((color, index) => (
          <div className="grid justify-items-center gap-1" key={color.id}>
            <BotAvatar color={color.hex} seed={color.id} shape={AVATAR_SHAPES[index % AVATAR_SHAPES.length]!} size={32} state={props.state} />
            <span className="text-[10px] opacity-60">{color.name}</span>
          </div>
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

function useRun(speed: number): readonly [AvatarState, () => void, boolean] {
  const [step, setStep] = useState<number | null>(null);
  useEffect(() => {
    if (step === null) return;
    const timer = setTimeout(() => setStep(step + 1 < RUN.length ? step + 1 : null), RUN[step]![1] / speed);
    return () => clearTimeout(timer);
  }, [step, speed]);
  return [step === null ? "idle" : RUN[step]![0], () => setStep(0), step !== null] as const;
}

export function AvatarGalleryPage() {
  const perfParam = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("perf");
  const perf = perfParam === null ? null : Number(perfParam) || 30;
  const [choice, setChoice] = useState<Choice>("idle");
  const [view, setView] = useState<View>(() => (typeof location !== "undefined" && new URLSearchParams(location.search).get("view") === "states" ? "states" : "lineup"));
  const [speed, setSpeed] = useState<number>(1);
  const [replay, setReplay] = useState(0);
  const [run, startRun, running] = useRun(speed);
  const handles = useRef(new Set<BotAvatarHandle>());
  const pokes = (handle: BotAvatarHandle | null) => {
    if (handle) handles.current.add(handle);
  };
  useEffect(() => {
    setAvatarSpeed(speed);
    return () => setAvatarSpeed(1);
  }, [speed]);
  const state = choice === "still" ? undefined : choice;
  return (
    <>
      <PageHeader noDetailsToggle title="Avatars (dev)" />
      <PageBody>
        <div className="grid gap-4 pb-10">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(["lineup", "states"] as const).map((name) => (
              <Chip key={name} on={view === name} onClick={() => setView(name)} testId={`gallery-view-${name}`}>
                {name}
              </Chip>
            ))}
            <span className="mx-2 opacity-40">|</span>
            {SPEEDS.map((value) => (
              <Chip key={value} on={speed === value} onClick={() => setSpeed(value)} testId={`gallery-speed-${value}`}>
                {value === 1 ? "1×" : `${value}× slow`}
              </Chip>
            ))}
            <span className="mx-2 opacity-40">|</span>
            <Chip on={running} onClick={startRun} testId="gallery-run">
              Play a reply
            </Chip>
            <Chip onClick={() => setReplay((count) => count + 1)} testId="gallery-replay-done">
              Replay done
            </Chip>
            <span className="mx-2 opacity-40">|</span>
            {(["still", ...AVATAR_STATES] as const).map((name) => (
              <Chip key={name} on={choice === name} onClick={() => setChoice(name)} testId={`gallery-state-${name}`}>
                {name}
              </Chip>
            ))}
            <span className="mx-2 opacity-40">|</span>
            {REACTION_NAMES.map((name) => (
              <Chip key={name} onClick={() => handles.current.forEach((handle) => handle.react(name))} testId={`gallery-react-${name}`}>
                {name}
              </Chip>
            ))}
          </div>
          {perf !== null ? (
            <PerfGrid count={perf} />
          ) : view === "lineup" ? (
            <Lineup pokes={pokes} state={state} />
          ) : (
            <div className="grid gap-4 min-[1800px]:grid-cols-2">
              <Panel dark={false}>
                <Sheet pokes={pokes} replay={replay} run={run} state={state} />
              </Panel>
              <Panel dark>
                <Sheet pokes={pokes} replay={replay} run={run} state={state} />
              </Panel>
            </div>
          )}
        </div>
      </PageBody>
    </>
  );
}
