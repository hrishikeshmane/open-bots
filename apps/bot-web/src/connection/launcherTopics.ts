/**
 * The launcher resources bot-web watches (docs/design/launcher-events.md), one atom family each.
 * A topic is the GET path that answers it; the launcher's `WATCHABLE` table
 * (apps/openbots/src/control/launcherEvents.mjs) lists the same routes.
 */
import {
  normalizeBotsProviderInfo,
  normalizeChannelMessages,
  normalizeChannelsList,
  normalizeComputerInfo,
  normalizeControlHealth,
  editGrantPath,
  normalizeEditGrant,
  type ChannelSurface,
  type ConnectionState,
  type BrowserRequest,
  type BrowserView,
  type DeviceView,
  type RemoteSetup,
  type RemoteStatus,
  type RoutineClockInfo,
} from "@open-bots/bot-kit/control";
import type { BotEvents, EventSources } from "@open-bots/bot-kit/events";
import type { BotLimitsResponse } from "@open-bots/bot-kit/limits";
import type { NotificationsInfo } from "@open-bots/bot-kit/notify";

import { topicFamily } from "./launcherEvents";

const segment = encodeURIComponent;
/** Answers the launcher shapes itself (bot-kit's client casts them the same way). */
const asIs = <A>(raw: unknown) => raw as A;

export const healthTopic = topicFamily({ path: (_: true) => "/v1/health", normalize: normalizeControlHealth });
export const botsProviderTopic = topicFamily({ path: (_: true) => "/v1/bots-provider", normalize: normalizeBotsProviderInfo });
export const routineClockTopic = topicFamily<true, RoutineClockInfo>({ path: () => "/v1/routines/clock", normalize: asIs });
export const notificationsTopic = topicFamily<true, NotificationsInfo>({ path: () => "/v1/notifications", normalize: asIs });
export const channelsTopic = topicFamily({ path: (_: true) => "/v1/channels", normalize: normalizeChannelsList });
export const channelMessagesTopic = topicFamily({
  path: ({ surface, bot }: { readonly surface: ChannelSurface; readonly bot: string }) => `/v1/channels/${segment(surface)}/messages?bot=${segment(bot)}`,
  normalize: normalizeChannelMessages,
});
export const devicesTopic = topicFamily<true, { readonly devices: ReadonlyArray<DeviceView>; readonly openCodes: number }>({ path: () => "/v1/devices", normalize: asIs });
/** This computer's browsers, each with its own launcher token (the computer only). */
export const browsersTopic = topicFamily<true, { readonly browsers: ReadonlyArray<BrowserView>; readonly legacyUntil: string | null }>({ path: () => "/v1/browsers", normalize: asIs });
export const remoteTopic = topicFamily<true, RemoteStatus>({ path: () => "/v1/remote", normalize: asIs });
/** What Tailscale still needs before remote access can be on (read-only; the launcher reads Tailscale each time). */
export const remoteSetupTopic = topicFamily<true, RemoteSetup>({ path: () => "/v1/remote/setup", normalize: asIs });
/** Browsers on this computer asking to connect (the computer only). */
export const browserRequestsTopic = topicFamily<true, { readonly requests: ReadonlyArray<BrowserRequest> }>({ path: () => "/v1/pairing/browser-requests", normalize: asIs });
export const computerTopic = topicFamily({ path: (bot: string) => `/v1/bots/${segment(bot)}/computer`, normalize: normalizeComputerInfo });
export const botLimitsTopic = topicFamily<string, BotLimitsResponse>({ path: (bot) => `/v1/bots/${segment(bot)}/limits`, normalize: asIs });
export const eventSourcesTopic = topicFamily<true, EventSources>({ path: () => "/v1/events/sources", normalize: asIs });
export const botEventsTopic = topicFamily<string, BotEvents>({ path: (bot) => `/v1/bots/${segment(bot)}/events`, normalize: asIs });
/** "Allow edits this session" in one chat (the launcher keeps it). */
export const editGrantTopic = topicFamily({ path: ({ bot, thread }: { readonly bot: string; readonly thread: string }) => editGrantPath(bot, thread), normalize: normalizeEditGrant });
export const connectionTopic = topicFamily<string, ConnectionState>({ path: (id) => `/v1/executor/connections/${segment(id)}`, normalize: asIs });
