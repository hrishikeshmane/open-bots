import { createRoute, lazyRouteComponent } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";

/**
 * Dev builds only: `/dev/components`, every bot-ui primitive in every state on one page, so motion
 * (enter, exit, press, hover, keyboard, reduced motion) is reviewed in one place.
 */
export default defineFeature({
  id: "components-gallery",
  routes: ({ shell }) =>
    import.meta.env.DEV ? [createRoute({ getParentRoute: () => shell, path: "/dev/components", component: lazyRouteComponent(() => import("./ComponentsGalleryPage"), "ComponentsGalleryPage") })] : [],
});
