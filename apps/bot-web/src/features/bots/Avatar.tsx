/**
 * The avatar picker of the create/edit forms. The avatar itself is bot-ui's shared `BotAvatar`
 * (the same one the roster and chat draw), re-exported here for the feature's pages. The picker is
 * one card: the avatar on top, one grid of characters, one row of colour dots. A tap applies at
 * once and the card stays open; the avatar on top is the preview, and it hops when it changes.
 */
import { AVATAR_SHAPES, BOT_COLORS, currentColor, currentShape, SHAPE_NAMES } from "@open-bots/bot-kit/bots";
import type { AvatarShape } from "@open-bots/bot-kit/domain";
import { BotAvatar, type BotAvatarHandle } from "@open-bots/bot-ui/avatar/BotAvatar";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Popover, PopoverPopup, PopoverTrigger } from "@open-bots/bot-ui/components/popover";
import { CheckIcon, PencilIcon } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent } from "react";

export { BotAvatar };

/**
 * Arrow keys move between the options of a radio group (roving tabindex), like a native one: left
 * and right by one, wrapping; in a grid of `columns`, up and down by a row, stopping at the edges.
 */
function useRovingKeys<T>(values: ReadonlyArray<T>, value: T, onChange: (next: T) => void, columns?: number) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = values.indexOf(value);
    const row = columns ?? 1;
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : event.key === "ArrowDown" ? row : event.key === "ArrowUp" ? -row : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = Math.abs(step) === 1 ? (index + step + values.length) % values.length : index + step;
    if (next < 0 || next >= values.length) return;
    onChange(values[next]!);
    refs.current[next]?.focus();
  };
  return { refs, onKeyDown };
}

type Look = { readonly shape: AvatarShape; readonly color: string };

/** The avatar hops when its look changes: the character answers being chosen. */
function useHopOnChange(avatar: Look) {
  const face = useRef<BotAvatarHandle | null>(null);
  const shown = useRef(avatar);
  useEffect(() => {
    if (shown.current.shape === avatar.shape && shown.current.color === avatar.color) return;
    shown.current = avatar;
    face.current?.react("hop");
  }, [avatar]);
  return face;
}

/** Five characters to a row: a family of twenty is four rows, as wide as the row of colour dots. */
const COLUMNS = 5;

/**
 * The avatar on top, one grid of the family's characters, one row of colour dots (a character of
 * the family that is not shipped shows as its counterpart). The grid and the dots are radio groups:
 * arrow keys move the choice, left and right by one, up and down by a row.
 */
export function AvatarPicker(props: { readonly shape: AvatarShape; readonly color: string; readonly onChange: (avatar: Look) => void }) {
  const selected = currentShape(props.shape) ?? AVATAR_SHAPES[0]!;
  const shapes = useRovingKeys(AVATAR_SHAPES, selected, (shape) => props.onChange({ shape, color: props.color }), COLUMNS);
  const hexes = BOT_COLORS.map((color) => color.hex);
  // A Bot saved with a first-palette hex selects its successor swatch (bot-ui currentColor), as currentShape does for shapes.
  const stored = (currentColor(props.color) ?? props.color).toLowerCase();
  const current = hexes.find((hex) => hex.toLowerCase() === stored) ?? hexes[0]!;
  const colors = useRovingKeys(hexes, current, (color) => props.onChange({ shape: props.shape, color }));
  const face = useHopOnChange({ shape: props.shape, color: props.color });
  return (
    <div className="grid justify-items-center gap-4" data-testid="avatar-picker">
      <BotAvatar color={props.color} ref={face} shape={props.shape} size={72} state="idle" />
      <div aria-label="Character" className="grid grid-cols-5 gap-1 rounded-2xl bg-control/60 p-2" role="radiogroup">
        {AVATAR_SHAPES.map((shape, index) => {
          const checked = shape === selected;
          return (
            <button
              aria-checked={checked}
              aria-label={SHAPE_NAMES[shape]}
              className={cn("grid size-12 place-items-center rounded-xl outline-none transition-colors hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring", checked && "bg-control shadow-row")}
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
              <BotAvatar color={props.color} shape={shape} size={36} />
            </button>
          );
        })}
      </div>
      <div aria-label="Color" className="flex max-w-64 flex-wrap justify-center gap-1" role="radiogroup">
        {BOT_COLORS.map((color, index) => {
          const checked = color.hex === current;
          return (
            <button
              aria-checked={checked}
              aria-label={color.name}
              className="group grid size-9 place-items-center rounded-full outline-none max-md:size-10"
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
              <span
                className={cn(
                  "grid size-6 place-items-center rounded-full text-white ring-offset-2 ring-offset-popover transition-shadow group-focus-visible:ring-2 group-focus-visible:ring-ring",
                  checked && "ring-2 ring-strong/70",
                )}
                style={{ background: color.hex }}
              >
                {checked ? <CheckIcon className="size-3.5" strokeWidth={3} /> : null}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** One avatar button that opens the picker: the avatar with an edit mark at its corner. */
export function AvatarButton(props: { readonly avatar: Look; readonly onChange: (avatar: Look) => void }) {
  const face = useHopOnChange(props.avatar);
  return (
    <Popover>
      <PopoverTrigger
        aria-label="Change avatar"
        className="relative grid size-16 shrink-0 place-items-center rounded-2xl bg-control outline-none transition-colors hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring max-sm:size-14"
        data-testid="avatar-button"
        title="Change avatar"
      >
        <BotAvatar color={props.avatar.color} ref={face} shape={props.avatar.shape} size={44} />
        <span aria-hidden="true" className="absolute -end-1 -bottom-1 grid size-5 place-items-center rounded-full bg-surface text-muted-foreground shadow-row ring-1 ring-border">
          <PencilIcon className="size-3" />
        </span>
      </PopoverTrigger>
      <PopoverPopup align="start" data-testid="avatar-popover" side="bottom" sideOffset={6}>
        <div className="p-2">
          <AvatarPicker color={props.avatar.color} onChange={props.onChange} shape={props.avatar.shape} />
        </div>
      </PopoverPopup>
    </Popover>
  );
}
