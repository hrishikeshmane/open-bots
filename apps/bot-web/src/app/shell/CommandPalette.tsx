import {
  Command,
  CommandCollection,
  CommandDialog,
  CommandDialogPopup,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandPanel,
  CommandShortcut,
} from "@open-bots/bot-ui/components/command";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { parsePaletteQuery } from "@open-bots/bot-kit/search";
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { registry } from "../../features";
import { commandForKey, listedCommands, paletteGroups, type PaletteGroup, type PaletteItem } from "./paletteFilter";
import type { PaletteSource, Command as RegistryCommand } from "../registry/types";
import { composerField } from "./composerFocus";
import { useShell } from "./ShellContext";
import { formatChord } from "./shortcuts";

/**
 * Commands from registered palette sources (registry.paletteSources). The
 * registry is static, so the hooks run in the same order on every render.
 * Ids are namespaced "<source>:<id>"; their shortcuts work in the palette only
 * (`keyed`). `ranked` is everything the palette fuzzy-matches; `matched` the entries
 * of sources that match the query themselves (message search), with their status lines.
 */
function usePaletteSourceCommands(
  typing: boolean,
  text: string,
  messagesOnly: boolean,
): {
  readonly ranked: ReadonlyArray<RegistryCommand>;
  readonly matched: ReadonlyArray<RegistryCommand>;
  readonly keyed: ReadonlyArray<RegistryCommand>;
  readonly statuses: ReadonlyArray<string>;
} {
  const perSource = registry.paletteSources.map((source) => ({
    source,
    commands: source.useCommands(source.matchesQuery ? text : "", { messagesOnly }),
    status: source.useStatus ? source.useStatus(text, { messagesOnly }) : null,
  }));
  const namespace = (source: PaletteSource, command: RegistryCommand): RegistryCommand => ({ ...command, id: `${source.id}:${command.id}`, group: command.group ?? source.group });
  const listed = useMemo(
    () => {
      const namespaced = (placement: "top" | "bottom") =>
        perSource
          .filter(({ source }) => !source.matchesQuery && (source.placement ?? "bottom") === placement)
          .flatMap(({ source, commands }) =>
            // A source's emptyLimit caps it until the user types.
            (typing || source.emptyLimit === undefined ? commands : commands.slice(0, source.emptyLimit)).map((command) => namespace(source, command)),
          );
      const top = namespaced("top");
      const bottom = namespaced("bottom");
      return { ranked: listedCommands({ top, registered: registry.commands, bottom, typing }), keyed: [...top, ...bottom].filter((command) => command.shortcut !== undefined) };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [typing, ...perSource.map(({ source, commands }) => (source.matchesQuery ? null : commands))],
  );
  const matched = useMemo(
    () => perSource.filter(({ source }) => source.matchesQuery).flatMap(({ source, commands }) => commands.map((command) => namespace(source, command))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    perSource.map(({ source, commands }) => (source.matchesQuery ? commands : null)),
  );
  const statusKey = perSource.map(({ status }) => status ?? "").join("\u0000");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const statuses = useMemo(() => perSource.flatMap(({ status }) => (status ? [status] : [])), [statusKey]);
  return { ranked: listed.ranked, keyed: listed.keyed, matched, statuses };
}

/** The result list's name (the field is named by its placeholder). */
export const RESULTS_LABEL = "Results";
/**
 * The popup: the safe-area insets are added to the viewport's own room (a margin on the popup, as
 * the viewport is a T3 copy), and the height leaves them out too.
 */
export const PALETTE_POPUP =
  "mt-[env(safe-area-inset-top,0px)] mb-[env(safe-area-inset-bottom,0px)] max-h-[min(38rem,calc(85dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)))] max-w-[640px] rounded-palette bg-surface";

/** ⌘K / Ctrl+K. Lists every registered command that applies right now. */
export function CommandPalette() {
  const shell = useShell();
  const [query, setQuery] = useState("");

  // Enter on the highlighted item is handled by the Autocomplete (it clicks
  // the item), so commands only ever run from CommandItem's onClick.
  const { setPaletteOpen, commandContext } = shell;
  const execute = useCallback(
    (command: RegistryCommand) => {
      setPaletteOpen(false);
      setQuery("");
      void command.run(commandContext);
    },
    [setPaletteOpen, commandContext],
  );
  // What had the focus as it opened (the message box under ⌘K): closed, the focus goes back there,
  // else to the open chat's message box, as every other overlay does. Never the page body.
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!shell.paletteOpen) return;
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement && active !== document.body && active.closest("[data-testid=command-palette]") === null ? active : null;
  }, [shell.paletteOpen]);
  const focusAfter = () => {
    const before = opener.current;
    return (before?.isConnected && before.closest("[inert]") === null ? before : composerField()) ?? true;
  };

  return (
    <CommandDialog
      open={shell.paletteOpen}
      onOpenChange={(open) => {
        shell.setPaletteOpen(open);
        if (!open) setQuery("");
      }}
    >
      {/* Taller than the T3 default (max-h-105) so the empty palette shows its Bots, actions and settings.
          Opened all day: no motion at all (theme.css, OPPORTUNITIES.md K1). On a phone it starts below
          the status bar and the notch (the viewport's own top room is 4vh, under an iPhone's 59 px) and
          stops above the home indicator. */}
      <CommandDialogPopup aria-label="Command palette" className={PALETTE_POPUP} data-testid="command-palette" finalFocus={focusAfter}>
        <PaletteBody execute={execute} query={query} setQuery={setQuery} />
      </CommandDialogPopup>
    </CommandDialog>
  );
}

/**
 * The palette's list, mounted only while the palette shows (the popup's portal): closed, the
 * palette sources (Bot jumps, routines…) don't run again on every shell or roster change.
 */
function PaletteBody(props: { readonly query: string; readonly setQuery: (query: string) => void; readonly execute: (command: RegistryCommand) => void }) {
  const { query, setQuery, execute } = props;
  const shell = useShell();
  // "quoted" searches messages only (bot-kit parsePaletteQuery).
  const parsed = useMemo(() => parsePaletteQuery(query), [query]);
  const { ranked, matched, keyed, statuses } = usePaletteSourceCommands(query.trim() !== "", parsed.text, parsed.messagesOnly);
  // The phone layout draws no keycaps and lists nothing about the keys (`keyboardOnly`): a phone
  // has no Ctrl to press (the account sheet drops the shortcut sheet for the same reason). A
  // keyboard there still has every key.
  const keys = shell.mode !== "phone";
  const groups = useMemo(
    () => paletteGroups(keys ? ranked : ranked.filter((command) => command.keyboardOnly !== true), matched, { raw: query, messagesOnly: parsed.messagesOnly }, shell.commandContext),
    [ranked, matched, parsed.messagesOnly, query, shell.commandContext, keys],
  );
  // ⌘1…⌘9 go to Bot 1…9 from the palette's field too (the global keys stand down while typing).
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const command = commandForKey(event, keyed);
    if (command === null) return;
    event.preventDefault();
    execute(command);
  };
  return (
    // ⌘1…⌘9 from the palette's input, which keeps the focus.
    <div className="contents" onKeyDown={onKeyDown}>
    <Command
      items={groups as Array<PaletteGroup>}
      mode="none"
      onValueChange={(value) => setQuery(String(value))}
      value={query}
    >
      <CommandInput
        className="*:data-[slot=autocomplete-input]:h-14 *:data-[slot=autocomplete-input]:text-[22px] *:data-[slot=autocomplete-input]:tracking-[-0.01em]"
        placeholder="Search Bots, chats and settings…"
      />
      <CommandPanel className="max-h-[min(32rem,calc(74dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)))]">
        {groups.length === 0 ? (
          <div className="px-4 py-6 text-center text-sm text-muted-foreground" data-testid="palette-empty">
            {statuses[0] ?? (parsed.messagesOnly ? `No messages match “${parsed.text.trim()}”.` : `No results for “${parsed.text.trim()}”.`)}
          </div>
        ) : (
          // Grok's palette list: rows 10px in from the edges, 2px apart (a 58px pitch).
          // Named for a screen reader: the field says what to type, the list what it lists.
          <CommandList aria-label={RESULTS_LABEL} className="not-empty:p-2.5">
            {groups.map((group) => (
              <CommandGroup items={group.items as Array<PaletteItem>} key={group.value}>
                <CommandGroupLabel>{group.value}</CommandGroupLabel>
                <CommandCollection>
                  {(item: PaletteItem) => <PaletteRow execute={execute} item={item} key={item.value} keys={keys} />}
                </CommandCollection>
              </CommandGroup>
            ))}
          </CommandList>
        )}
      </CommandPanel>
      {/* No key legend (Grok); the footer only carries late message-search news, so the list keeps its height (T3 #24343). */}
      {groups.length > 0 && statuses.length > 0 ? (
        <CommandFooter>
          <span className="min-w-0 truncate text-xs text-muted-foreground" data-testid="palette-status">
            {statuses.join(" · ")}
          </span>
        </CommandFooter>
      ) : null}
    </Command>
    </div>
  );
}

/**
 * One palette row. Typing re-filters every keystroke; a row whose command is the same draws once
 * (its Base UI item tracks its own highlight).
 */
const PaletteRow = memo(
  function PaletteRow(props: { readonly item: PaletteItem; readonly execute: (command: RegistryCommand) => void; readonly keys: boolean }) {
    const { item, execute } = props;
    return (
      <CommandItem
        // Every row 56px, one line or two (Grok); sm: too, over the item's own sm:min-h-7. A face's
        // badge ring is cut from the row's own fill (RosterAvatar's --row-surface).
        className="min-h-14 gap-3 rounded-2xl px-3 not-first:mt-0.5 [--row-surface:var(--surface)] data-highlighted:[--row-surface:color-mix(in_oklab,var(--foreground)_9%,var(--surface))] sm:min-h-14"
        onClick={() => execute(item.command)}
        onMouseDown={(event) => event.preventDefault()}
        value={item}
      >
        {item.command.icon ? (
          // A source's entry (namespaced "<source>:<id>": a Bot's face) as it is; a command's glyph in a round control (Grok).
          <span className={cn("flex size-7 shrink-0 items-center justify-center", item.command.id.includes(":") ? null : "rounded-full bg-control text-muted-foreground [&_svg]:size-4")}>
            {item.command.icon}
          </span>
        ) : null}
        {item.command.description ? (
          // Grok's two lines, as in the sidebar: the name 14/20, the line under it 13/18.
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] leading-5 text-foreground" dir="auto">
              {item.command.title}
            </span>
            <span className="block truncate text-[13px] leading-[18px] text-muted-foreground" dir="auto">
              {item.command.description}
            </span>
          </span>
        ) : (
          <span className="min-w-0 flex-1 truncate text-[14px] leading-5 text-foreground" dir="auto">
            {item.command.title}
          </span>
        )}
        {item.command.detail ? <span className="shrink-0 text-xs text-muted-foreground">{item.command.detail}</span> : null}
        {item.command.shortcut && props.keys ? (
          // Grok's keycap: 18px, 11px text, a step lighter than the row it sits on.
          <CommandShortcut className="inline-flex h-[18px] min-w-7 items-center justify-center rounded-[5px] bg-control px-[5px] text-[11px] tracking-normal text-muted-foreground tabular-nums dark:in-data-highlighted:bg-foreground/[0.05]">
            {formatChord(item.command.shortcut)}
          </CommandShortcut>
        ) : null}
      </CommandItem>
    );
  },
  (a, b) => a.item.value === b.item.value && a.item.command === b.item.command && a.execute === b.execute && a.keys === b.keys,
);
