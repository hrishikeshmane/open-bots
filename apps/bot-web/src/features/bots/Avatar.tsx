/**
 * The avatar picker of the create/edit forms. The avatar itself is bot-ui's shared `BotAvatar`
 * (the same one the roster and chat draw), re-exported here for the feature's pages. The button's
 * avatar hops when a new shape or color is picked: the character answers being chosen.
 */
import { AVATAR_SHAPES, BOT_COLORS, currentColor, currentShape, SHAPE_NAMES } from "@open-bots/bot-kit/bots";
import type { AvatarShape } from "@open-bots/bot-kit/domain";
import { BotAvatar, type BotAvatarHandle } from "@open-bots/bot-ui/avatar/BotAvatar";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Popover, PopoverPopup, PopoverTrigger } from "@open-bots/bot-ui/components/popover";
import { CheckIcon } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent } from "react";

export { BotAvatar };

/** Arrow keys move between options of a radio row (roving tabindex), like a native radio group. */
function useRovingKeys<T>(values: ReadonlyArray<T>, value: T, onChange: (next: T) => void) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = values.indexOf(value);
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (index + step + values.length) % values.length;
    onChange(values[next]!);
    refs.current[next]?.focus();
  };
  return { refs, onKeyDown };
}

/** Shape and color: two radio rows of OpenBots' characters (a legacy shape shows as its successor). */
export function AvatarPicker(props: {
  readonly shape: AvatarShape;
  readonly color: string;
  readonly onChange: (avatar: { readonly shape: AvatarShape; readonly color: string }) => void;
}) {
  const selected = currentShape(props.shape) ?? AVATAR_SHAPES[0];
  const shapes = useRovingKeys(AVATAR_SHAPES, selected, (shape) => props.onChange({ shape, color: props.color }));
  const hexes = BOT_COLORS.map((color) => color.hex);
  // A Bot saved with a first-palette hex selects its successor swatch (bot-ui currentColor), as currentShape does for shapes.
  const stored = (currentColor(props.color) ?? props.color).toLowerCase();
  const current = hexes.find((hex) => hex.toLowerCase() === stored) ?? hexes[0]!;
  const colors = useRovingKeys(hexes, current, (color) => props.onChange({ shape: props.shape, color }));
  return (
    <div className="grid gap-2.5" data-testid="avatar-picker">
      <div aria-label="Shape" className="flex flex-wrap gap-1" role="radiogroup">
        {AVATAR_SHAPES.map((shape, index) => {
          const checked = shape === selected;
          return (
            <button
              aria-checked={checked}
              aria-label={SHAPE_NAMES[shape]}
              className={cn(
                "grid size-10 place-items-center rounded-[10px] outline-none transition-colors hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring max-md:size-11",
                checked && "bg-control shadow-row",
              )}
              data-testid={`avatar-shape-${shape}`}
              key={shape}
              onClick={() => props.onChange({ shape, color: props.color })}
              onKeyDown={shapes.onKeyDown}
              ref={(element) => {
                shapes.refs.current[index] = element;
              }}
              role="radio"
              tabIndex={checked ? 0 : -1}
              title={SHAPE_NAMES[shape]}
              type="button"
            >
              <BotAvatar color={props.color} shape={shape} size={26} />
            </button>
          );
        })}
      </div>
      <div aria-label="Color" className="flex flex-wrap gap-1.5" role="radiogroup">
        {BOT_COLORS.map((color, index) => {
          const checked = color.hex === current;
          return (
            <button
              aria-checked={checked}
              aria-label={color.name}
              className={cn(
                "grid size-7 place-items-center rounded-full outline-none ring-offset-2 ring-offset-background transition-shadow focus-visible:ring-2 focus-visible:ring-ring max-md:size-11",
                checked && "ring-2 ring-strong/70",
              )}
              data-testid={`avatar-color-${color.id}`}
              key={color.id}
              onClick={() => props.onChange({ shape: props.shape, color: color.hex })}
              onKeyDown={colors.onKeyDown}
              ref={(element) => {
                colors.refs.current[index] = element;
              }}
              role="radio"
              tabIndex={checked ? 0 : -1}
              title={color.name}
              type="button"
            >
              <span className="grid size-6 place-items-center rounded-full text-white max-md:size-8" style={{ background: color.hex }}>
                {checked ? <CheckIcon className="size-3.5" strokeWidth={3} /> : null}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** One avatar button that opens the picker (simplify-v04 change 8: 19 controls become one). */
export function AvatarButton(props: {
  readonly avatar: { readonly shape: AvatarShape; readonly color: string };
  readonly onChange: (avatar: { readonly shape: AvatarShape; readonly color: string }) => void;
}) {
  const face = useRef<BotAvatarHandle | null>(null);
  const shown = useRef(props.avatar);
  useEffect(() => {
    if (shown.current.shape === props.avatar.shape && shown.current.color === props.avatar.color) return;
    shown.current = props.avatar;
    face.current?.react("hop");
  }, [props.avatar]);
  return (
    <Popover>
      <PopoverTrigger
        aria-label="Change avatar"
        className="grid size-16 shrink-0 place-items-center rounded-2xl bg-control outline-none transition-colors hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring max-sm:size-14"
        data-testid="avatar-button"
        title="Change avatar"
      >
        <BotAvatar color={props.avatar.color} ref={face} shape={props.avatar.shape} size={44} />
      </PopoverTrigger>
      <PopoverPopup align="start" data-testid="avatar-popover" side="bottom" sideOffset={6} width="md">
        <AvatarPicker color={props.avatar.color} onChange={props.onChange} shape={props.avatar.shape} />
      </PopoverPopup>
    </Popover>
  );
}
