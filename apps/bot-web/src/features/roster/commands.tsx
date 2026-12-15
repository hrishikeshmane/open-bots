/**
 * The roster's commands and palette entries.
 *
 *   ⌥↑ / ⌥↓, ⌃Tab / ⌃⇧Tab   previous / next in the sidebar's order     ⌘1…⌘9   the sidebar's chat 1…9
 *   ⌘/ or ?                  the shortcut sheet (? outside text fields)  G then H home
 *   (the order is the Bots', then the group chats': features/rooms/roomNav)
 *   palette    jump to any Bot or group chat (face, its last message and status, what needs you first), Stop
 *              all running Bots (confirms when more than one runs), Mark all read, and this
 *              Bot's row actions (pin, read state, section). Settings' entries are its own.
 *
 * Other features add palette entries with `paletteSources` (F3: routines), see registry/types.ts.
 */
import { stepRoster, type RosterRow } from "@open-bots/bot-kit/roster";
import { KeyboardIcon } from "lucide-react";
import { useMemo } from "react";

import type { Command, CommandContext, PaletteSource } from "../../app/registry/types";
import { useShell } from "../../app/shell/ShellContext";
import { markAllRead, markRead, markUnread, moveToSection, setPinned, setPrimaryBot, showStopNotice, stopBots } from "./actions";
import { rowPath, STATUS_TEXT, stopNotice, stoppableRows, unreadRows } from "./model";
import { RosterAvatar } from "./parts";
import { isPhoneCredential } from "../../connection/control";
import { handoffRunsWorking, pauseHandoffs } from "../../lib/handoffs";
import { useBotDirectory } from "../../lib/bots";
import { currentRooms, stopAllRooms, useRooms } from "../../lib/rooms";
import { RoomFaces } from "../rooms/RoomFaces";
import { roomPath } from "../../app/shell/selection";
import { navKeyOf, navTargets } from "../rooms/roomNav";
import { roomRowView } from "../rooms/roomRow";
import { promptNewSection, promptTag, shortcutSheet, stopAllPrompt } from "./ui";
import { currentRoster, useRoster, useRosterSnapshot } from "./useRoster";

/** The sidebar's order: its Bots, then its group chats. */
const currentTargets = () => navTargets(currentRoster().navOrder, currentRooms().rooms);

function step(context: CommandContext, delta: 1 | -1) {
  const targets = currentTargets();
  const current = navKeyOf(context.selection);
  const target = stepRoster(targets, current, delta);
  if (target !== null && target !== current) context.navigate(targets.find((entry) => entry.slug === target)!.path);
}

/** ⌘1…⌘9: the sidebar's Bots and then group chats in its order (Grok), pins first. */
const botNumberCommands: ReadonlyArray<Command> = Array.from({ length: 9 }, (_, index) => ({
  id: `roster.bot-${index + 1}`,
  title: `Go to Bot ${index + 1}`,
  group: "Bots",
  shortcut: `mod+${index + 1}`,
  palette: false,
  // In the composer the key belongs to the field (and leaving would lose the draft).
  whileTyping: false,
  // Nothing there: let the key do whatever it does otherwise.
  when: () => currentTargets()[index] !== undefined,
  run: ({ navigate }) => {
    const target = currentTargets()[index];
    if (target) navigate(target.path);
  },
}));

export const rosterCommands: ReadonlyArray<Command> = [
  { id: "roster.previous", title: "Previous Bot", group: "Bots", shortcut: "alt+arrowup", palette: false, whileTyping: false, run: (context) => step(context, -1) },
  { id: "roster.next", title: "Next Bot", group: "Bots", shortcut: "alt+arrowdown", palette: false, whileTyping: false, run: (context) => step(context, 1) },
  // Grok's other pair (a browser tab keeps it for its own tabs; an app window gets it).
  { id: "roster.previous-tab", title: "Previous Bot", group: "Bots", shortcut: "ctrl+shift+tab", palette: false, run: (context) => step(context, -1) },
  { id: "roster.next-tab", title: "Next Bot", group: "Bots", shortcut: "ctrl+tab", palette: false, run: (context) => step(context, 1) },
  ...botNumberCommands,
  {
    id: "roster.stop-all",
    title: "Stop all running Bots",
    group: "Actions",
    // In the short list only while something runs (its `when`).
    rest: 60,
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
  {
    id: "roster.shortcuts",
    title: "Keyboard shortcuts",
    group: "Actions",
    rest: 40,
    icon: <KeyboardIcon />,
    shortcut: "mod+/",
    inModal: true,
    keyboardOnly: true,
    keywords: ["keys", "hotkeys", "cheat sheet", "help"],
    run: () => shortcutSheet.set(true),
  },
  { id: "roster.shortcuts-key", title: "Keyboard shortcuts", group: "Actions", shortcut: "?", palette: false, inModal: true, run: () => shortcutSheet.set(true) },
  // A second key for Go home (⌥H is the home feature's): listed in the sheet, not twice in the palette.
  { id: "roster.go-home", title: "Go home", group: "Navigation", shortcut: "g h", palette: false, run: ({ navigate }) => navigate("/") },
];

/** The face with the sidebar's badge: "needs you" is the badge, not a chip (Grok). */
function BotIcon(props: { readonly row: RosterRow }) {
  return <RosterAvatar badge="list" row={props.row} size={28} />;
}

/**
 * Every Bot, then every group chat, in the sidebar's order (Grok's palette): its face (a room's
 * cluster), name and last message, with ⌘1…⌘9 on the first nine: the same keys as "Go to Bot n",
 * so the numbers never lie.
 */
function useBotJumpCommands(): ReadonlyArray<Command> {
  // With the sidebar's cached message previews (the palette's list mounts only while it shows).
  const roster = useRoster({ previews: true });
  const order = useRosterSnapshot().navOrder;
  const rows = useMemo(() => {
    const fresh = new Map(roster.view.order.map((row) => [row.slug, row]));
    return order.map((row) => fresh.get(row.slug) ?? row);
  }, [roster.view.order, order]);
  const { rooms } = useRooms();
  const directory = useBotDirectory();
  return useMemo(() => {
    const specOf = (slug: string) => directory.records.find((record) => record.slug === slug)?.spec ?? null;
    const bots: Array<Command> = rows.map((row, index) => ({
      id: row.slug,
      title: row.name,
      // Its last message, as the sidebar row says it.
      ...(row.statusLine ? { description: row.statusLine } : {}),
      ...(index < 9 ? { shortcut: `mod+${index + 1}` } : {}),
      keywords: ["bot", "open", "jump", row.slug, row.label ?? "", row.section ?? "", STATUS_TEXT[row.status]],
      icon: <BotIcon row={row} />,
      run: ({ navigate }: CommandContext) => navigate(rowPath(row)),
    }));
    // The group chats after the Bots, as the sidebar lists them: the faces' cluster, what its row says.
    const groups: Array<Command> = rooms.map((room, offset) => {
      const index = rows.length + offset;
      const names = room.members.map((member) => specOf(member.slug)?.name ?? member.name);
      const view = roomRowView(room, (slug) => specOf(slug)?.name ?? slug, null);
      return {
        id: `room:${room.slug}`,
        title: room.name,
        description: view.line,
        ...(index < 9 ? { shortcut: `mod+${index + 1}` } : {}),
        keywords: ["group chat", "room", "open", "jump", room.slug, ...names],
        icon: <RoomFaces badge={view.badge} faces={room.members.map((member) => ({ slug: member.slug, color: specOf(member.slug)?.avatar.color ?? null, shape: specOf(member.slug)?.avatar.shape ?? null }))} size={28} />,
        run: ({ navigate }: CommandContext) => navigate(roomPath(room.slug)),
      };
    });
    return [...bots, ...groups];
  }, [rows, rooms, directory.records]);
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
  { id: "roster.jump", group: "Bots", placement: "top", useCommands: useBotJumpCommands },
  { id: "roster.this-bot", group: "This Bot", useCommands: useCurrentBotCommands },
];
