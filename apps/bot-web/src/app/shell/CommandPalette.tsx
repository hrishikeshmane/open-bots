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
import { useMemo, useState, type KeyboardEvent } from "react";

import { registry } from "../../features";
import { commandForKey, listedCommands, paletteGroups, type PaletteGroup, type PaletteItem } from "./paletteFilter";
import type { PaletteSource, Command as RegistryCommand } from "../registry/types";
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

/** ⌘K / Ctrl+K. Lists every registered command that applies right now. */
export function CommandPalette() {
  const shell = useShell();
  const [query, setQuery] = useState("");

  // Enter on the highlighted item is handled by the Autocomplete (it clicks
  // the item), so commands only ever run from CommandItem's onClick.
  const execute = (command: RegistryCommand) => {
    shell.setPaletteOpen(false);
    setQuery("");
    void command.run(shell.commandContext);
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
          Opened all day: no motion at all (theme.css, OPPORTUNITIES.md K1). */}
      <CommandDialogPopup aria-label="Command palette" className="max-h-[min(38rem,85dvh)] max-w-[640px] rounded-[22px] bg-surface" data-testid="command-palette">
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
  const groups = useMemo(
    () => paletteGroups(ranked, matched, { raw: query, messagesOnly: parsed.messagesOnly }, shell.commandContext),
    [ranked, matched, parsed.messagesOnly, query, shell.commandContext],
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
      <CommandPanel className="max-h-[min(32rem,74dvh)]">
        {groups.length === 0 ? (
          <div className="px-4 py-6 text-center text-sm text-muted-foreground" data-testid="palette-empty">
            {statuses[0] ?? (parsed.messagesOnly ? "No matching messages." : "No matching commands.")}
          </div>
        ) : (
          <CommandList>
            {groups.map((group) => (
              <CommandGroup items={group.items as Array<PaletteItem>} key={group.value}>
                <CommandGroupLabel>{group.value}</CommandGroupLabel>
                <CommandCollection>
                  {(item: PaletteItem) => (
                    <CommandItem
                      className="min-h-14 gap-3 rounded-[14px] px-3"
                      key={item.value}
                      onClick={() => execute(item.command)}
                      onMouseDown={(event) => event.preventDefault()}
                      value={item}
                    >
                      {item.command.icon ? (
                        // A source's entry (namespaced "<source>:<id>": a Bot's face) as it is; a command's glyph in a round control (Grok).
                        <span
                          className={cn(
                            "flex size-7 shrink-0 items-center justify-center",
                            item.command.id.includes(":") ? null : "rounded-full bg-control text-muted-foreground [&_svg]:size-4",
                          )}
                        >
                          {item.command.icon}
                        </span>
                      ) : null}
                      {item.command.description ? (
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] text-foreground">{item.command.title}</span>
                          <span className="mt-0.5 block truncate text-[14px] leading-snug text-muted-foreground">{item.command.description}</span>
                        </span>
                      ) : (
                        <span className="min-w-0 flex-1 truncate text-[15px] text-foreground">{item.command.title}</span>
                      )}
                      {item.command.detail ? <span className="shrink-0 text-xs text-muted-foreground">{item.command.detail}</span> : null}
                      {item.command.shortcut ? (
                        <CommandShortcut className="inline-flex h-6 items-center rounded-[6px] bg-control px-1.5 text-[12.5px] tracking-normal text-muted-foreground">
                          {formatChord(item.command.shortcut)}
                        </CommandShortcut>
                      ) : null}
                    </CommandItem>
                  )}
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
