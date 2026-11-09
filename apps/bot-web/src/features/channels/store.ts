/**
 * The launcher's channels (`GET /v1/channels`) for the whole app: Settings › Notifications › Channels and every
 * Bot chat read the same copy, a topic of the launcher's stream (connection/launcherEvents.ts), so
 * a change shows at once and nothing polls. A launcher older than channels answers 404.
 */
import { isSurfaceView, type ChannelsList, type ChannelSurface, type ChannelView, type ChannelViewOf, type SlackView, type TelegramView } from "@open-bots/bot-kit/control";

import { useLauncherControl } from "../../connection/control";
import { applyTopic, peekTopic, refreshTopic, useLauncherTopic, type Resource } from "../../connection/launcherEvents";
import { channelsTopic } from "../../connection/launcherTopics";

export interface ChannelsState {
  /** no-control: this browser has no launcher token. unsupported: the launcher predates channels. */
  readonly status: "no-control" | "loading" | "ready" | "unsupported" | "error";
  readonly list: ChannelsList | null;
  readonly error: string | null;
}

const NO_CONTROL: ChannelsState = { status: "no-control", list: null, error: null };
const LOADING: ChannelsState = { status: "loading", list: null, error: null };
const UNSUPPORTED: ChannelsState = { status: "unsupported", list: null, error: "OpenBots on your computer is too old for channels. Update it, then try again." };

function channelsState(resource: Resource<ChannelsList>): ChannelsState {
  switch (resource.status) {
    case "no-control":
      return NO_CONTROL;
    case "loading":
      return LOADING;
    case "ready":
      return { status: "ready", list: resource.value, error: null };
    case "error":
      if (resource.httpStatus === 404) return UNSUPPORTED;
      // Keep the last list through a blip; say so only when there is none.
      return resource.value !== null ? { status: "ready", list: resource.value, error: resource.error } : { status: "error", list: null, error: resource.error };
  }
}

/** Reads the list now (after a write whose answer isn't the list). */
export const refreshChannels = (): Promise<void> => refreshTopic(channelsTopic, true);

/** A write answered with the surface's new view: show it at once, in its place (the stream confirms it). */
export function setChannelView(view: ChannelView): void {
  const current = peekTopic(channelsTopic, true);
  const list = current.status === "ready" || current.status === "error" ? current.value : null;
  if (list === null) return;
  const known = list.surfaces.some((surface) => surface.surface === view.surface);
  const surfaces = known ? list.surfaces.map((surface) => (surface.surface === view.surface ? view : surface)) : [...list.surfaces, view];
  applyTopic(channelsTopic, true, { ...list, surfaces });
}

/** Slack's (M1 callers). */
export const setSlackView: (view: SlackView) => void = setChannelView;

/** The channels of the active server's launcher, live while mounted. */
export function useChannels(): ChannelsState {
  return channelsState(useLauncherTopic(channelsTopic, true, useLauncherControl()));
}

/** One surface's view, or null (not known yet, an older launcher without it, or no launcher). */
export function surfaceOf<S extends ChannelSurface>(channels: ChannelsState, surface: S): ChannelViewOf<S> | null {
  return channels.list?.surfaces.find((view): view is ChannelViewOf<S> => isSurfaceView(view, surface)) ?? null;
}

/** The Slack surface, or null (not known yet, or no launcher). */
export function slackOf(channels: ChannelsState): SlackView | null {
  return surfaceOf(channels, "slack");
}

/** The Telegram surface, or null (not known yet, a launcher before M2, or no launcher). */
export function telegramOf(channels: ChannelsState): TelegramView | null {
  return surfaceOf(channels, "telegram");
}

/**
 * The channels a Bot's DM is bound to, for the roster's surface marks (docs/hld/channels.md §5.2):
 * each surface that is connected, on and talking to this Bot, in surface order. Never from a chat's text.
 */
export function boundSurfacesOf(channels: ChannelsState, slug: string): ReadonlyArray<ChannelSurface> {
  return (channels.list?.surfaces ?? []).filter((view) => view.connected && view.enabled && view.bot !== null && !view.bot.gone && view.bot.botId === slug).map((view) => view.surface);
}
