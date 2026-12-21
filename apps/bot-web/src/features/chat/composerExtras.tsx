/**
 * What a chat's composer offers beyond typing: the `/` menu's items and file attachments.
 *
 * `/` (T3's slash command menu, bot-ui ComposerCommandMenu): this chat's actions first (Start
 * fresh…, Tidy up, New routine…, the Bot's routines and memory, Connect apps…), then what the
 * model takes as a slash prompt, its own commands and skills as the server lists them (`/name `
 * goes into the field). Where OpenBots names one of the provider's own commands it lists only its
 * own (`providerMenuCommands`): Start fresh for `/clear`, Tidy up for `/compact`; and it never lists
 * the provider's commands in `UNLISTED_PROVIDER_COMMANDS`.
 *
 * Files (T3's file attachments, `t3.attachments.upload`): where the server keeps them, the
 * composer uploads a file as soon as it is attached and the message names it by id.
 */
import type { ComposerMenuItem } from "@open-bots/bot-ui/composer/composerSlashCommandSearch";
import type { ChatFileAttachmentRef, CommandResult, EnvironmentId, ProviderView } from "@open-bots/t3-adapter";
import { BlocksIcon, BrainIcon, RefreshCwIcon, Repeat2Icon, SparklesIcon, TerminalIcon, WandSparklesIcon } from "lucide-react";
import { useCallback, useMemo } from "react";
import { botPath } from "../../app/shell/selection";

import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { useServerInfo } from "../../connection/hooks";
import { runCommand } from "../../lib/commands";
import { openConnectApps } from "../connectors/dialogStore";
import { requestRoutineDialog } from "../details/intents";

export type AttachFile = (file: File, events: { readonly onProgress?: (progress: number) => void; readonly onAbortable?: (abort: () => void) => void }) => Promise<CommandResult<ChatFileAttachmentRef>>;

export interface ComposerExtras {
  readonly commands: ReadonlyArray<ComposerMenuItem>;
  /** The server keeps files a message references, up to this size; absent: images (and a Bot's inbox) only. */
  readonly attachFiles?: { readonly maxBytes: number; readonly upload: AttachFile; readonly discard: (id: string) => void } | undefined;
}

/**
 * The provider's commands for the `/` menu, without the ones OpenBots names itself, as T3's own
 * composer drops the provider's `/clear` where it offers its fresh session. Measured in a Claude
 * Bot's chat: `/clear` starts a new conversation as Start fresh does, but with no line in the chat
 * and no Undo, in Claude Code's words ("loops", "/resume": not OpenBots'); `/compact` in a chat with
 * nothing to tidy says "You tidied up this chat" and then fails. So each is hidden wherever this
 * chat can offer its own (`startFresh`: the server starts fresh contexts; `tidyUp`: the model can
 * tidy up), whether or not that one can run this moment: an empty chat has nothing to clear or tidy.
 */
export function providerMenuCommands<C extends { readonly name: string }>(commands: ReadonlyArray<C>, own: { readonly startFresh: boolean; readonly tidyUp: boolean }, driver: string | null): ReadonlyArray<C> {
  const unlisted = (driver === null ? undefined : UNLISTED_PROVIDER_COMMANDS[driver]) ?? NONE;
  return commands.filter((command) => !(own.startFresh && command.name === "clear") && !(own.tidyUp && command.name === "compact") && !unlisted.has(command.name));
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The provider's own commands a Bot's chat never lists, by driver (a person's skills come in the
 * provider's skills, never here). Measured in a Claude Bot's chat, each picked and sent: these
 * (i) write a file outside the chat, (ii) print a home or internal path, or (iii) change the
 * Bot's own instructions or settings. Typed out in full, each still goes to the provider as before:
 * the menu is a list, not a gate. Every other command stays listed.
 */
export const UNLISTED_PROVIDER_COMMANDS: Readonly<Record<string, ReadonlySet<string>>> = {
  claudeAgent: new Set([
    // (i) a heap snapshot in the server's home, its path printed in the chat (ii)
    "heapdump",
    // (i) a debug log in the Bots' Claude home, and Claude is told to name its path (ii)
    "debug",
    // (i) an HTML usage report in the Bots' Claude home
    "insights",
    // (i) a key in the Claude settings every Bot shares
    "config",
    "autocompact",
    // (i) the Bot folder's .claude/settings.local.json; (iii) how the Bot writes
    "output-style",
    // (ii) the full paths of the Bot's own files, or of the Bots' Claude home
    "context",
    "agents",
    // (iii) asks Claude to write or rewrite the Bot's CLAUDE.md, settings, permissions, skills or hooks
    "init",
    "doctor",
    "update-config",
    "fewer-permission-prompts",
    "auto-mode-setup",
    "run-skill-generator",
    "plugin-authoring",
  ]),
};

export function useComposerExtras(input: {
  readonly environmentId: EnvironmentId;
  /** A Bot's chat (its slug): routines, memory and apps are the Bot's. */
  readonly botSlug: string | null;
  readonly provider: ProviderView | null;
  readonly onStartFresh: (() => void) | null;
  readonly onTidyUp: (() => void) | null;
  /** This chat offers its own Start fresh and Tidy up (now or once there is something to act on). */
  readonly offers: { readonly startFresh: boolean; readonly tidyUp: boolean };
}): ComposerExtras {
  const { environmentId, botSlug, provider, onStartFresh, onTidyUp, offers } = input;
  const { startFresh: offersStartFresh, tidyUp: offersTidyUp } = offers;
  const shell = useShell();
  const info = useServerInfo(environmentId);
  const maxBytes = info?.fileAttachments?.maxUploadBytes ?? null;

  const upload = useCallback<AttachFile>((file, events) => runCommand(t3.attachments.upload, { environmentId, file, ...events }), [environmentId]);
  const discard = useCallback((id: string) => void runCommand(t3.attachments.discard, { environmentId, id }), [environmentId]);
  const attachFiles = useMemo(() => (maxBytes === null ? undefined : { maxBytes, upload, discard }), [maxBytes, upload, discard]);

  const { setDetailsOpen, commandContext } = shell;
  const commands = useMemo<ReadonlyArray<ComposerMenuItem>>(() => {
    const actions: Array<ComposerMenuItem> = [];
    if (onStartFresh) actions.push({ id: "action:fresh", type: "action", label: "Start fresh", description: "Your next message starts a new conversation; memory and files stay", keywords: ["new", "clear", "reset"], icon: <RefreshCwIcon />, run: onStartFresh });
    if (onTidyUp) actions.push({ id: "action:tidy", type: "action", label: "Tidy up", description: "Summarise the chat so far to free up room", keywords: ["compact", "summarise", "context"], icon: <WandSparklesIcon />, run: onTidyUp });
    if (botSlug !== null) {
      actions.push(
        {
          id: "action:new-routine",
          type: "action",
          label: "New routine…",
          description: "Run something on a schedule",
          keywords: ["schedule", "recurring", "every"],
          icon: <Repeat2Icon />,
          run: () => {
            setDetailsOpen(true);
            requestRoutineDialog({ slug: botSlug, routineId: "new" });
          },
        },
        { id: "action:routines", type: "action", label: "Routines", description: "What runs on its own", keywords: ["schedule"], icon: <Repeat2Icon />, run: () => setDetailsOpen(true) },
        { id: "action:memory", type: "action", label: "Memory", description: "What it remembers", keywords: ["notes", "remember"], icon: <BrainIcon />, run: () => commandContext.navigate(botPath(botSlug, "memory")) },
        { id: "action:apps", type: "action", label: "Connect apps…", description: "Gmail, Calendar, Slack…", keywords: ["connectors", "integrations", "sign in"], icon: <BlocksIcon />, run: () => openConnectApps() },
      );
    }
    const prompts: Array<ComposerMenuItem> = [
      ...providerMenuCommands(provider?.slashCommands ?? [], { startFresh: offersStartFresh, tidyUp: offersTidyUp }, provider?.driver ?? null).map((command): ComposerMenuItem => ({ id: `prompt:command:${command.name}`, type: "prompt", kind: "command", name: command.name, label: `/${command.name}`, description: command.description ?? "", icon: <TerminalIcon /> })),
      ...(provider?.skills ?? []).map((skill): ComposerMenuItem => ({ id: `prompt:skill:${skill.name}`, type: "prompt", kind: "skill", name: skill.name, label: `/${skill.name}`, description: skill.description ?? "Skill", icon: <SparklesIcon /> })),
    ];
    return [...actions, ...prompts];
  }, [onStartFresh, onTidyUp, offersStartFresh, offersTidyUp, botSlug, provider, setDetailsOpen, commandContext]);

  return { commands, attachFiles };
}
