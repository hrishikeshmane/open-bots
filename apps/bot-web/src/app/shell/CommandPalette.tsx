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
import { Kbd, KbdGroup } from "@open-bots/bot-ui/components/kbd";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { parsePaletteQuery } from "@open-bots/bot-kit/search";
import { useMemo, useState } from "react";

import { registry } from "../../features";
import { paletteGroups, type PaletteGroup, type PaletteItem } from "./paletteFilter";
import type { PaletteSource, Command as RegistryCommand } from "../registry/types";
import { useShell } from "./ShellContext";
import { formatChord } from "./shortcuts";

/**
 * Commands from registered palette sources (registry.paletteSources). The
 * registry is static, so the hooks run in the same order on every render.
 * Ids are namespaced "<source>:<id>"; dynamic commands have no shortcuts.
 * `ranked` is everything the palette fuzzy-matches; `matched` the entries of
 * sources that match the query themselves (message search), with their status lines.
 */
function usePaletteSourceCommands(
  typing: boolean,
  text: string,
  messagesOnly: boolean,
): { readonly ranked: ReadonlyArray<RegistryCommand>; readonly matched: ReadonlyArray<RegistryCommand>; readonly statuses: ReadonlyArray<string> } {
  const perSource = registry.paletteSources.map((source) => ({
    source,
    commands: source.useCommands(source.matchesQuery ? text : "", { messagesOnly }),
    status: source.useStatus ? source.useStatus(text, { messagesOnly }) : null,
  }));
  const namespace = (source: PaletteSource, command: RegistryCommand): RegistryCommand => {
    const { shortcut: _ignored, ...rest } = command;
    return { ...rest, id: `${source.id}:${command.id}`, group: command.group ?? source.group };
  };
  const ranked = useMemo(
    () => {
      const namespaced = (placement: "top" | "bottom") =>
        perSource
          .filter(({ source }) => !source.matchesQuery && (source.placement ?? "bottom") === placement)
          .flatMap(({ source, commands }) =>
            // A source's emptyLimit caps it until the user types (e.g. 5 Bot jumps).
            (typing || source.emptyLimit === undefined ? commands : commands.slice(0, source.emptyLimit)).map((command) => namespace(source, command)),
          );
      // "top" sources (Bot jumps) list before the registered commands, the rest after.
      return [...namespaced("top"), ...registry.commands, ...namespaced("bottom")];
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
  return { ranked, matched, statuses };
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
      {/* Taller than the T3 default (max-h-105) so the empty palette shows its jumps, actions and New Bot. */}
      <CommandDialogPopup aria-label="Command palette" className="max-h-[min(34rem,85dvh)]" data-testid="command-palette">
        <PaletteBody execute={execute} query={query} setQuery={setQuery} />
      </CommandDialogPopup>
    </CommandDialog>
  );
}

/**
 * The palette's list, mounted only while the palette shows (the popup's portal): closed, the
 * palette sources (Bot jumps, routines…) don't run again on every shell or roster change.
 */
/** The search feature's message results (`search.messages:<key>`, namespaced by usePaletteSourceCommands). */
const MESSAGE_SOURCE = "search.messages";

function PaletteBody(props: { readonly query: string; readonly setQuery: (query: string) => void; readonly execute: (command: RegistryCommand) => void }) {
  const { query, setQuery, execute } = props;
  const shell = useShell();
  // "quoted" searches messages only (bot-kit parsePaletteQuery).
  const parsed = useMemo(() => parsePaletteQuery(query), [query]);
  const { ranked, matched, statuses } = usePaletteSourceCommands(query.trim() !== "", parsed.text, parsed.messagesOnly);
  const groups = useMemo(
    () => paletteGroups(ranked, matched, { raw: query, messagesOnly: parsed.messagesOnly }, shell.commandContext),
    [ranked, matched, parsed.messagesOnly, query, shell.commandContext],
  );
  // Enter on a message result opens it (its chat, at the message); on a command it runs it.
  const [opensMessage, setOpensMessage] = useState(false);
  return (
    <Command
      items={groups as Array<PaletteGroup>}
      mode="none"
      onItemHighlighted={(item) => setOpensMessage((item as PaletteItem | undefined)?.command.id.startsWith(`${MESSAGE_SOURCE}:`) === true)}
      onValueChange={(value) => setQuery(String(value))}
      value={query}
    >
      <CommandInput placeholder="Search Bots, messages and commands…" />
      <CommandPanel className="max-h-[min(30rem,72dvh)]">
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
                      key={item.value}
                      onClick={() => execute(item.command)}
                      onMouseDown={(event) => event.preventDefault()}
                      value={item}
                    >
                      {item.command.icon ? (
                        <span className={cn("flex size-5 shrink-0 items-center justify-center", item.command.description ? "self-start mt-px" : null)}>{item.command.icon}</span>
                      ) : null}
                      {item.command.description ? (
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm text-foreground">{item.command.title}</span>
                          <span className="mt-0.5 line-clamp-2 block text-xs leading-snug text-muted-foreground">{item.command.description}</span>
                        </span>
                      ) : (
                        <span className="min-w-0 flex-1 truncate text-sm text-foreground">{item.command.title}</span>
                      )}
                      {item.command.detail ? <span className={cn("shrink-0 text-xs text-muted-foreground", item.command.description ? "self-start mt-0.5" : null)}>{item.command.detail}</span> : null}
                      {item.command.shortcut ? <CommandShortcut>{formatChord(item.command.shortcut)}</CommandShortcut> : null}
                    </CommandItem>
                  )}
                </CommandCollection>
              </CommandGroup>
            ))}
          </CommandList>
        )}
      </CommandPanel>
      <CommandFooter>
        <div className="flex items-center gap-3">
          <KbdGroup>
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            <span>Navigate</span>
          </KbdGroup>
          <KbdGroup>
            <Kbd>Enter</Kbd>
            <span>{opensMessage ? "Open" : "Run"}</span>
          </KbdGroup>
        </div>
        {/* In the footer, so the list keeps its height while message results may still arrive below it (T3 #24343). */}
        {groups.length > 0 && statuses.length > 0 ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground" data-testid="palette-status">
            {statuses.join(" · ")}
          </span>
        ) : null}
      </CommandFooter>
    </Command>
  );
}
