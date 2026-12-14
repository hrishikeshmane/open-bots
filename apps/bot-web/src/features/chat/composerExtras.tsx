/**
 * What a chat's composer offers beyond typing: the `/` menu's items and file attachments.
 *
 * `/` (T3's slash command menu, bot-ui ComposerCommandMenu): this chat's actions first (Start
 * fresh…, Tidy up, New routine…, the Bot's routines and memory, Connect apps…), then what the
 * model takes as a slash prompt, its own commands and skills as the server lists them (`/name `
 * goes into the field). Tidy up stands for the provider's `/compact`, so that one is not listed twice.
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

export function useComposerExtras(input: {
  readonly environmentId: EnvironmentId;
  /** A Bot's chat (its slug): routines, memory and apps are the Bot's. */
  readonly botSlug: string | null;
  readonly provider: ProviderView | null;
  readonly onStartFresh: (() => void) | null;
  readonly onTidyUp: (() => void) | null;
}): ComposerExtras {
  const { environmentId, botSlug, provider, onStartFresh, onTidyUp } = input;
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
      ...(provider?.slashCommands ?? [])
        .filter((command) => !(onTidyUp && command.name === "compact"))
        .map((command): ComposerMenuItem => ({ id: `prompt:command:${command.name}`, type: "prompt", kind: "command", name: command.name, label: `/${command.name}`, description: command.description ?? "", icon: <TerminalIcon /> })),
      ...(provider?.skills ?? []).map((skill): ComposerMenuItem => ({ id: `prompt:skill:${skill.name}`, type: "prompt", kind: "skill", name: skill.name, label: `/${skill.name}`, description: skill.description ?? "Skill", icon: <SparklesIcon /> })),
    ];
    return [...actions, ...prompts];
  }, [onStartFresh, onTidyUp, botSlug, provider, setDetailsOpen, commandContext]);

  return { commands, attachFiles };
}
