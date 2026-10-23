/** Each surface's icon, wherever a channel is named by its mark (Settings' rows, a Bot's chats, the roster). */
import type { ChannelSurface } from "@open-bots/bot-kit/control";
import { SendIcon, SlackIcon, type LucideIcon } from "lucide-react";

export const SURFACE_ICONS: Readonly<Record<ChannelSurface, LucideIcon>> = { slack: SlackIcon, telegram: SendIcon };
