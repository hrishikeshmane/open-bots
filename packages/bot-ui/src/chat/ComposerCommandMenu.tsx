/**
 * The composer's `/` and `@` menu: an adapted port of T3's components/chat/ComposerCommandMenu.tsx.
 * As upstream: a drawer attached to the composer's top edge (ComposerBanner's Attachment and
 * Surface), one row per item (label, then a muted description), the highlighted row scrolled into
 * view, a press that never takes the field's focus, an empty line when nothing matches. The field
 * drives it (↑↓ move, ↵/⇥ pick, Esc closes), so it is a plain listbox instead of Base UI's
 * Command; files, pull requests, threads and machines are T3's and gone.
 *
 * Motion (Emil): none. It opens while you type `/` or `@` and closes with a key, many times a day
 * (the combobox rule, WAVE-2 P6): it is there in the frame the key lands, and gone in the one Esc
 * lands. The highlight is a background swap with no transition, so ↑↓ never smears across rows.
 */
import { useLayoutEffect, useRef } from "react";

import type { ComposerMenuItem, ComposerTriggerKind } from "../composer/composerSlashCommandSearch";
import { cn } from "../lib/utils";
import { ComposerBanner } from "./ComposerBanner";

const LISTBOX_LABEL: Readonly<Record<ComposerTriggerKind, string>> = { slash: "Commands", mention: "Mention" };
const EMPTY: Readonly<Record<ComposerTriggerKind, string>> = { slash: "No matching command.", mention: "No one by that name here." };

export function composerSuggestionOptionId(listId: string, itemId: string): string {
  return `${listId}-${encodeURIComponent(JSON.stringify(itemId))}`;
}

export function ComposerCommandMenu(props: {
  readonly listId: string;
  readonly items: ReadonlyArray<ComposerMenuItem>;
  readonly triggerKind: ComposerTriggerKind;
  readonly activeItemId: string | null;
  readonly onHighlightedItemChange: (itemId: string | null) => void;
  readonly onSelect: (item: ComposerMenuItem) => void;
  readonly testId?: string | undefined;
  readonly itemTestId?: string | undefined;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!props.activeItemId || !listRef.current) return;
    const element = listRef.current.querySelector<HTMLElement>(`[data-composer-item-id="${CSS.escape(props.activeItemId)}"]`);
    element?.scrollIntoView?.({ block: "nearest" });
  }, [props.activeItemId]);

  return (
    // A card of its own above the composer, as the dock's (bot-web DecisionDock): its width, all four
    // corners round, an 8px gap (FLOW-WALK A10).
    <ComposerBanner.Attachment className="relative mb-2 [--chat-composer-attachment-overlap:0px]" data-testid={props.testId ?? "composer-menu"}>
      <ComposerBanner.Surface className="flex min-h-0 w-full flex-col overflow-hidden before:rounded-2xl before:mask-none">
        {props.items.length > 0 ? (
          <div aria-label={LISTBOX_LABEL[props.triggerKind]} className="max-h-72 min-h-0 overflow-y-auto overscroll-contain p-1.5 scroll-pb-6" id={props.listId} ref={listRef} role="listbox">
            {props.items.map((item) => {
              const active = props.activeItemId === item.id;
              return (
                <div
                  aria-selected={active}
                  className={cn(
                    "flex min-h-8 cursor-default items-center gap-2 rounded-lg px-2.5 py-1.5 text-start select-none touch:min-h-11",
                    active ? "bg-row-hover text-strong" : "text-foreground",
                  )}
                  data-composer-item-id={item.id}
                  data-item-type={item.type}
                  data-testid={props.itemTestId ?? "composer-menu-item"}
                  id={composerSuggestionOptionId(props.listId, item.id)}
                  key={item.id}
                  onClick={() => props.onSelect(item)}
                  // The field keeps the focus (and its caret) through the press.
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseMove={() => {
                    if (!active) props.onHighlightedItemChange(item.id);
                  }}
                  role="option"
                >
                  {item.icon ? <span className="grid size-5 shrink-0 place-items-center text-muted-foreground [&_svg]:size-4">{item.icon}</span> : null}
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {/* A name with nothing beside it (a member whose mention reads as the name) takes the row's width. */}
                    <span className={cn("min-w-0 shrink-0 truncate text-13 font-medium max-md:text-15", item.description !== "" && "max-w-[55%]")}>{item.label}</span>
                    <span className="min-w-0 flex-1 truncate text-start text-xs text-muted-foreground max-md:text-13">{item.description}</span>
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="px-5 pt-3.5 pb-7">
            <p className="text-xs text-muted-foreground">{EMPTY[props.triggerKind]}</p>
          </div>
        )}
      </ComposerBanner.Surface>
    </ComposerBanner.Attachment>
  );
}
