import { createRoute, lazyRouteComponent } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";

/**
 * Dev builds only: `/dev/avatars`, every character, color, state, reaction and size on light and
 * dark, for design review and the motion QA script (`?perf` shows 30 live avatars for a trace).
 */
export default defineFeature({
  id: "avatar-gallery",
  routes: ({ shell }) =>
    import.meta.env.DEV ? [createRoute({ getParentRoute: () => shell, path: "/dev/avatars", component: lazyRouteComponent(() => import("./AvatarGalleryPage"), "AvatarGalleryPage") })] : [],
});
