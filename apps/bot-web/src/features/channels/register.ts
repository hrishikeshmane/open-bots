/**
 * Channels (docs/hld/channels.md): the owner's DM with a Bot in Slack. Settings › Notifications › Channels lives in
 * the settings page (`ChannelsSettings`); this feature owns the "Tap to continue" page, full screen
 * (one button at 390 px). The chat's "via Slack" is `useChannelFeed`, used by the chat core.
 */
import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { ContinuePage } from "./ContinuePage";

export default defineFeature({
  id: "channels",
  routes: ({ root }) => [createRoute({ getParentRoute: () => root, path: "/channels/continue", component: ContinuePage })],
});
