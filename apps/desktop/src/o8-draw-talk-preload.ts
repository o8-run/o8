import { contextBridge, ipcRenderer } from "electron";

import { O8_DRAW_TALK_SURFACE_CHANNEL } from "./ipc/channels.ts";

contextBridge.exposeInMainWorld("drawTalk", {
  send: (message: unknown) => ipcRenderer.send(O8_DRAW_TALK_SURFACE_CHANNEL, message),
  onMessage: (listener: (message: unknown) => void) => {
    ipcRenderer.on(O8_DRAW_TALK_SURFACE_CHANNEL, (_event, message: unknown) => listener(message));
  },
});
