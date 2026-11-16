import "./styles/index.css";

import { applyStoredTheme, watchSystemTheme } from "@open-bots/bot-ui/hooks/useTheme";
import { trackInputModality } from "@open-bots/bot-ui/lib/inputModality";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app/App";
import { runtimeConfigReady } from "./connection/runtimeConfig";

applyStoredTheme();
// Follow a system light/dark switch on every screen, not only where a theme control is mounted.
watchSystemTheme();
// Pointer or keyboard: overlays move only after a pointer press (theme.css).
trackInputModality();
// The first render waits for /openbots.json (a same-origin answer in milliseconds), so every screen
// reads the one loaded config: a command hint (launcherCli) once named the installed CLI on one
// screen and the dev script on the next. A network that hangs gives up after 2 s.
void Promise.race([runtimeConfigReady, new Promise((resolve) => setTimeout(resolve, 2_000))]).then(() =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
