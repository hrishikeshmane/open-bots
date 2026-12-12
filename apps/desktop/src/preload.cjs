// The web app's bridge to the desktop app: `window.openbotsDesktop` (apps/bot-web/src/lib/desktop.ts
// reads it; in a browser it is absent). Sandboxed, so nothing but `electron` is required here and the
// channel names are spelled out (main.mjs has the same ones).
const { contextBridge, ipcRenderer } = require("electron");

const role = process.argv.includes("--openbots-window=popout") ? "popout" : "main";

const listen = (channel, callback) => {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld("openbotsDesktop", {
  version: 1,
  platform: process.platform,
  role,
  report: (state) => ipcRenderer.send("openbots:report", state),
  notify: (notice) => ipcRenderer.send("openbots:notify", notice),
  popOut: (path) => ipcRenderer.send("openbots:pop-out", path),
  retry: () => ipcRenderer.send("openbots:retry"),
  signInToClaude: () => ipcRenderer.send("openbots:sign-in-claude"),
  signInToCodex: () => ipcRenderer.send("openbots:sign-in-codex"),
  // Settings › General's Desktop app rows. The main process checks the sender and every argument (settings.mjs).
  getOpenAtLogin: () => ipcRenderer.invoke("openbots:get-open-at-login"),
  setOpenAtLogin: (on) => ipcRenderer.invoke("openbots:set-open-at-login", on),
  getQuickAsk: () => ipcRenderer.invoke("openbots:get-quick-ask"),
  setQuickAsk: (accelerator) => ipcRenderer.invoke("openbots:set-quick-ask", accelerator),
  setWindowBackground: (colour) => ipcRenderer.send("openbots:window-background", colour),
  setReducedMotion: (reduced) => ipcRenderer.send("openbots:reduced-motion", reduced),
  onNavigate: (callback) => listen("openbots:navigate", callback),
  onSend: (callback) =>
    listen("openbots:send", (request) => {
      Promise.resolve()
        .then(() => callback({ slug: request.slug, text: request.text }))
        .then(
          (result) => ipcRenderer.send("openbots:send-result", { id: request.id, ...result }),
          (error) => ipcRenderer.send("openbots:send-result", { id: request.id, ok: false, error: String(error?.message ?? error) }),
        );
    }),
});
