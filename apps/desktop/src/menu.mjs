/**
 * The app menu: T3 Code's (apps/desktop/src/window/DesktopApplicationMenu.ts) in OpenBots' words.
 * Shortcuts the web app handles itself (⌘K search, ⌘N New Bot, ⌘, Settings) are shown here but
 * not registered (`registerAccelerator: false`), so a key press reaches the page as before, and
 * choosing the item presses the same keys in the page (`actions.press`): one behaviour, the page's.
 */
export function menuTemplate(actions, { appName, isMac, quickAskAccelerator }) {
  const pageShortcut = (label, accelerator) => ({ label, accelerator, registerAccelerator: false, click: () => actions.press(accelerator) });
  return [
    ...(isMac
      ? [
          {
            label: appName,
            submenu: [
              { role: "about", label: `About ${appName}` },
              { type: "separator" },
              pageShortcut("Settings…", "CmdOrCtrl+,"),
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide", label: `Hide ${appName}` },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              // ⌘Q quits the app only; the Bots keep running (tray.mjs says the same).
              { role: "quit", label: `Quit ${appName}, Keep Bots Running` },
              ...(actions.quitAndStop ? [{ label: "Quit and Stop Bots", click: () => actions.quitAndStop() }] : []),
            ],
          },
        ]
      : []),
    {
      label: "File",
      submenu: [
        pageShortcut("New Bot", "CmdOrCtrl+N"),
        pageShortcut("Search…", "CmdOrCtrl+K"),
        { label: "Quick Ask…", accelerator: quickAskAccelerator ?? undefined, registerAccelerator: false, click: () => actions.quickAsk() },
        { type: "separator" },
        { label: "Pop Out Chat", accelerator: "CmdOrCtrl+Shift+O", click: () => actions.popOut() },
        { type: "separator" },
        isMac ? { role: "close", label: "Close Window" } : { role: "quit" },
        ...(isMac ? [] : [pageShortcut("Settings…", "CmdOrCtrl+,")]),
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { label: "Back", accelerator: "CmdOrCtrl+[", click: () => actions.back() },
        { label: "Forward", accelerator: "CmdOrCtrl+]", click: () => actions.forward() },
        { type: "separator" },
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [{ label: "OpenBots on GitHub", click: () => actions.external("https://github.com/hrishikeshmane/open-bots") }],
    },
  ];
}
