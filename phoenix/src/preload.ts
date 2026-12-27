/*
 * Deltacord for Phoenix
 * Copyright (c) 2026 Narehatechi and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("dc", {
    state: () => ipcRenderer.invoke("dc:state"),
    set: (patch: unknown) => ipcRenderer.invoke("dc:set", patch),
    look: (patch: unknown, preset?: string) => ipcRenderer.invoke("dc:look", patch, preset),
    do: (what: string, arg?: unknown) => ipcRenderer.invoke("dc:do", what, arg),
    entries: () => ipcRenderer.invoke("dc:entries"),
    picture: (id: string) => ipcRenderer.invoke("dc:picture", id),
    clear: () => ipcRenderer.invoke("dc:clear"),
    open: (url: string) => ipcRenderer.invoke("dc:openExternal", url),
    onState: (cb: (s: unknown) => void) => ipcRenderer.on("dc:state", (_e, s) => cb(s)),
    onEntry: (cb: (e: unknown) => void) => ipcRenderer.on("dc:entry", (_e, x) => cb(x)),
    onFocus: (cb: (id: string) => void) => ipcRenderer.on("dc:focus", (_e, x) => cb(x))
});
