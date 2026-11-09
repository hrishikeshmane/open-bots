import { defineFeature } from "../../app/registry/types";
import { PhoneViewport } from "./PhoneViewport";
import { PwaOverlay } from "./PwaOverlay";
import { ReachBanner } from "./ReachBanner";

/**
 * The installable app (docs/hld/phone-loop.md §5): the service worker and its "Update ready",
 * notification clicks, the needs-you badge, the honest offline banner on chat screens, and the
 * shell's height above an iOS keyboard.
 */
export default defineFeature({
  id: "pwa",
  overlays: [
    { id: "pwa.overlay", component: PwaOverlay },
    { id: "pwa.reach", component: ReachBanner },
    { id: "pwa.viewport", component: PhoneViewport },
  ],
});
