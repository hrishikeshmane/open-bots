import { defineFeature } from "../../app/registry/types";
import { PwaOverlay } from "./PwaOverlay";
import { ReachBanner } from "./ReachBanner";

/**
 * The installable app (docs/hld/phone-loop.md §5): the service worker and its "Update ready",
 * notification clicks, the needs-you badge, and the honest offline banner on chat screens.
 */
export default defineFeature({
  id: "pwa",
  overlays: [
    { id: "pwa.overlay", component: PwaOverlay },
    { id: "pwa.reach", component: ReachBanner },
  ],
});
