/**
 * The roster's commands and palette entries.
 *
 *   ⌥↑ / ⌥↓    previous / next Bot in roster order        ⌘1…⌘9   pinned Bots
 *   ?          the shortcut sheet (outside text fields)    G then H home
 *   palette    jump to any Bot (avatar and status, what needs you first), Stop all running
 *              Bots (confirms when more than one runs), Mark all read, Settings sections, and
 *              this Bot's row actions (pin, read state, section)
 *
 * Other features add palette entries with `paletteSources` (F3: routines), see registry/types.ts.
 */
import { stepRoster, triageOrder, type RosterRow } from "@open-bots/bot-kit/roster";
import { useMemo } from "react";

import type { Command, CommandContext, PaletteSource } from "../../app/registry/types";
import { useShell } from "../../app/shell/ShellContext";
import { markAllRead, markRead, markUnread, moveToSection, setPinned, setPrimaryBot, showStopNotice, stopBots } from "./actions";
import { botPath, STATUS_TEXT, stopNotice, stoppableRows, unreadRows } from "./model";
import { RosterAvatar, StatusDot } from "./parts";
import { isPhoneCredential } from "../../connection/control";
import { handoffRunsWorking, pauseHandoffs } from "../../lib/handoffs";
import { currentRooms, stopAllRooms } from "../../lib/rooms";
import { promptNewSection, promptTag, shortcutSheet, stopAllPrompt } from "./ui";
import { currentRoster, useRosterSnapshot } from "./useRoster";

const currentSlug = ({ selection }: CommandContext) => (selection.kind === "bot" ? selection.slug : null);

function step(context: CommandContext, delta: 1 | -1) {
  const target = stepRoster(currentRoster().navOrder, currentSlug(context), delta);
  if (target !== null && target !== currentSlug(context)) context.navigate(botPath(target));
}

const pinnedCommands: ReadonlyArray<Command> = Array.from({ length: 9 }, (_, index) => ({
  id: `roster.pinned-${index + 1}`,
  title: `Open pinned Bot ${index + 1}`,
  group: "Bots",
  shortcut: `mod+${index + 1}`,
  palette: false,
  // In the composer the key belongs to the field (and leaving would lose the draft).
  whileTyping: false,
  // No pinned Bot there: let the key do whatever it does otherwise.
  when: () => currentRoster().view.pinned[index] !== undefined,
  run: ({ navigate }) => {
    const row = currentRoster().view.pinned[index];
    if (row) navigate(botPath(row.slug));
  },
}));

/** Settings sections the palette jumps to (ids of the Settings page's anchors). */
const SETTINGS: ReadonlyArray<readonly [id: string, title: string, keywords: ReadonlyArray<string>]> = [
  ["new-bots", "Default model for new Bots", ["provider", "model", "runtime", "supervised"]],
  ["routines", "Routine time zone", ["routines", "time zone", "timezone", "reminders", "clock"]],
  ["appearance", "Appearance", ["theme", "dark", "light", "system"]],
  ["providers", "Providers", ["claude", "codex", "sign in", "login", "bedrock", "plan", "usage"]],
  ["notifications", "Notifications", ["alerts", "sound", "push"]],
  ["bots-runtime", "Bots runtime", ["sandbox", "mcp", "settings.json", "launcher"]],
  ["shortcuts", "Keyboard shortcuts", ["keys", "hotkeys"]],
  ["servers", "Servers", ["connections", "pair", "host"]],
  ["advanced", "Advanced", ["other chats", "threads", "projects"]],
];

/** Opens /settings and scrolls to a section once it has rendered. */
function openSettings(navigate: (to: string) => void, id: string) {
  // The #hash picks the section the anchor is in (settingsSectionOf).
  navigate(`/settings#${id}`);
  const started = performance.now();
  const reveal = () => {
    const element = document.getElementById(id);
    if (element) element.scrollIntoView({ block: "start" });
    else if (performance.now() - started < 2_000) requestAnimationFrame(reveal);
  };
  requestAnimationFrame(reveal);
}

export const rosterCommands: ReadonlyArray<Command> = [
  { id: "roster.previous", title: "Previous Bot", group: "Bots", shortcut: "alt+arrowup", palette: false, whileTyping: false, run: (context) => step(context, -1) },
  { id: "roster.next", title: "Next Bot", group: "Bots", shortcut: "alt+arrowdown", palette: false, whileTyping: false, run: (context) => step(context, 1) },
  ...pinnedCommands,
  {
    id: "roster.stop-all",
    title: "Stop all running Bots",
    group: "Actions",
    keywords: ["interrupt", "cancel", "halt", "kill", "working"],
    when: () => stoppableRows(currentRoster().view.order).length > 0 || currentRooms().rooms.some((room) => room.working !== null) || handoffRunsWorking(),
    run: () => {
      // Every room stops too (rooms phase 1, R9), and every handoff's run in its own chat, through
      // the ledger (security review M2: those chats are no roster row), before any Bot does.
      const rooms = currentRooms().rooms.some((room) => room.working !== null);
      void stopAllRooms();
      const handoffs = pauseHandoffs({ stopRuns: true });
      const running = stoppableRows(currentRoster().view.order);
      if (running.length > 1) stopAllPrompt.set(running.map((row) => row.slug));
      else if (running.length === 1) void stopBots(running.map((row) => row.slug));
      else void handoffs.then((pauseProblem) => showStopNotice(stopNotice({ stopped: [], rooms, failed: [], error: null, pauseProblem, phone: isPhoneCredential() })));
    },
  },
  {
    id: "roster.mark-all-read",
    title: "Mark all Bots read",
    group: "Actions",
    keywords: ["unread", "clear", "seen", "done"],
    when: () => unreadRows(currentRoster().view.order).length > 0,
    run: () => void markAllRead(),
  },
  { id: "roster.shortcuts", title: "Keyboard shortcuts", group: "Help", shortcut: "?", inModal: true, keywords: ["keys", "hotkeys", "cheat sheet", "help"], run: () => shortcutSheet.set(true) },
  // A second key for Go home (⌥H is the home feature's): listed in the sheet, not twice in the palette.
  { id: "roster.go-home", title: "Go home", group: "Navigation", shortcut: "g h", palette: false, run: ({ navigate }) => navigate("/") },
  ...SETTINGS.map(([id, title, keywords]): Command => ({
    id: `roster.settings.${id}`,
    title: `Settings: ${title}`,
    group: "Settings",
    keywords: ["settings", "preferences", ...keywords],
    run: ({ navigate }) => openSettings(navigate, id),
  })),
];

function BotIcon(props: { readonly row: RosterRow }) {
  return <RosterAvatar badge="none" row={props.row} size={18} />;
}

/** A word only where it says more than the dot (needs you, failed, working); unread is just the dot. */
function BotStatus(props: { readonly row: RosterRow }) {
  const { status } = props.row;
  if (status === "idle") return null;
  return (
    <span className="inline-flex items-center gap-1.5" title={STATUS_TEXT[status]}>
      <StatusDot status={status} />
      {status === "unread" ? null : STATUS_TEXT[status]}
    </span>
  );
}

/** "Chief of Staff" → open it; what needs you first, then roster order (Grok: unread first). */
function useBotJumpCommands(): ReadonlyArray<Command> {
  const { view } = useRosterSnapshot();
  return useMemo(
    () =>
      triageOrder(view.order).map((row) => ({
        id: row.slug,
        title: row.name,
        keywords: ["bot", "open", "jump", row.slug, row.label ?? "", row.section ?? "", STATUS_TEXT[row.status]],
        icon: <BotIcon row={row} />,
        detail: <BotStatus row={row} />,
        run: ({ navigate }: CommandContext) => navigate(botPath(row.slug)),
      })),
    [view.order],
  );
}

/** The open Bot's row actions, named after it. */
function useCurrentBotCommands(): ReadonlyArray<Command> {
  const { selection } = useShell();
  const { view } = useRosterSnapshot();
  const row = selection.kind === "bot" ? (view.order.find((candidate) => candidate.slug === selection.slug) ?? null) : null;
  return useMemo(() => {
    if (row === null) return [];
    const commands: Array<Command> = [
      { id: "pin", title: row.pinned ? `Unpin ${row.name}` : `Pin ${row.name}`, keywords: ["pin", "favorite", "top"], run: () => void setPinned(row, !row.pinned) },
    ];
    // The star is the computer's (a phone's state writes can't set it).
    if (!isPhoneCredential()) {
      commands.push({ id: "primary", title: row.primary ? `Remove ${row.name} as primary` : `Make ${row.name} primary`, keywords: ["primary", "star", "favorite", "look ahead"], run: () => void setPrimaryBot(row, !row.primary) });
    }
    if (row.stoppable) commands.push({ id: "stop", title: `Stop ${row.name}`, keywords: ["interrupt", "cancel", "halt"], run: () => void stopBots([row.slug]) });
    if (row.unread && row.status !== "needs-you") commands.push({ id: "read", title: `Mark ${row.name} read`, keywords: ["seen"], run: () => void markRead(row) });
    else if (row.canMarkUnread) commands.push({ id: "unread", title: `Mark ${row.name} unread`, keywords: ["later", "remind"], run: () => void markUnread(row) });
    for (const name of view.sectionNames) {
      if (name !== row.section) commands.push({ id: `section:${name}`, title: `Move ${row.name} to ${name}`, keywords: ["section", "group", "folder"], run: () => void moveToSection(row, name) });
    }
    if (row.section !== null) commands.push({ id: "section:none", title: `Move ${row.name} out of ${row.section}`, keywords: ["section", "ungroup"], run: () => void moveToSection(row, null) });
    commands.push({ id: "section:new", title: `Move ${row.name} to a new section…`, keywords: ["section", "group", "create"], run: () => promptNewSection(row) });
    commands.push({ id: "tag", title: row.label ? `Change ${row.name}'s tag…` : `Tag ${row.name}…`, keywords: ["tag", "label", "chip"], run: () => promptTag(row) });
    return commands;
  }, [row, view.sectionNames]);
}

export const rosterPaletteSources: ReadonlyArray<PaletteSource> = [
  // Five before typing (what needs you first), every Bot once typing.
  { id: "roster.jump", group: "Jump to", placement: "top", emptyLimit: 5, useCommands: useBotJumpCommands },
  { id: "roster.this-bot", group: "This Bot", useCommands: useCurrentBotCommands },
];
