// The quick-ask window's bridge: who it sends to, send, close. Sandboxed (only `electron`).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("quickAsk", {
  target: () => ipcRenderer.invoke("quick-ask:target"),
  send: (text) => ipcRenderer.invoke("quick-ask:send", text),
  close: () => ipcRenderer.send("quick-ask:close"),
  resize: (height) => ipcRenderer.send("quick-ask:resize", height),
  onShow: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("quick-ask:shown", listener);
    return () => ipcRenderer.removeListener("quick-ask:shown", listener);
  },
});
