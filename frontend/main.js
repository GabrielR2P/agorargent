const { app, BrowserWindow, ipcMain, shell } = require("electron");
const path = require("path");

const API_URL = "http://127.0.0.1:8000";

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, "renderer", "index.html"));

  // Allow navigation between index.html and dashboard.html
  win.webContents.on("will-navigate", (event, url) => {
    const allowed = ["index.html", "dashboard.html"];
    const file = url.split("/").pop();
    if (!allowed.includes(file)) event.preventDefault();
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// Open URLs in the system default browser
ipcMain.handle("open-external", (_event, url) => shell.openExternal(url));

// Forward API calls from renderer via IPC
ipcMain.handle("api-request", async (_event, { method, endpoint, body }) => {
  const fetch = (await import("node-fetch")).default;
  const res = await fetch(`${API_URL}${endpoint}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
});
