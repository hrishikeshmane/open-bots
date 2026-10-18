import "./styles/index.css";

import { applyStoredTheme, watchSystemTheme } from "@open-bots/bot-ui/hooks/useTheme";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app/App";

applyStoredTheme();
// Follow a system light/dark switch on every screen, not only where a theme control is mounted.
watchSystemTheme();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
