import "./styles/index.css";

import { applyStoredTheme, watchSystemTheme } from "@open-bots/bot-ui/hooks/useTheme";
import { trackInputModality } from "@open-bots/bot-ui/lib/inputModality";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app/App";

applyStoredTheme();
// Follow a system light/dark switch on every screen, not only where a theme control is mounted.
watchSystemTheme();
// Pointer or keyboard: overlays move only after a pointer press (theme.css).
trackInputModality();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
