const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", {
  request: (method, endpoint, body) =>
    ipcRenderer.invoke("api-request", { method, endpoint, body }),
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
});
