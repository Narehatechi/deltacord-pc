/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Deltacord's own overlay: a see-through window that sits above every other window (games in
 * windowed or borderless mode included), ignores the mouse, never takes focus, and doesn't show in
 * the taskbar. It doesn't touch the game at all, so it works with games Discord's overlay can't reach
 * or that block overlays. Discord's window tells it what to draw.
 */

import { DATA_DIR } from "@main/utils/constants";
import { BrowserWindow, globalShortcut, IpcMainInvokeEvent, screen } from "electron";
import { writeFileSync } from "fs";
import { join } from "path";

let win: BrowserWindow | undefined;
let ready: Promise<unknown> | undefined;
let watch: ReturnType<typeof setInterval> | undefined;
let wanted = false;
let overDiscord = false;
/** While the menu or chat is open, the overlay takes the mouse and keyboard; otherwise it lets everything through. */
let interactive = false;
let hotkey = "";
/** What was picked in the overlay's menu or typed in its chat, for Discord's window to carry out. */
let actions: unknown[] = [];

const alive = () => !!win && !win.isDestroyed();

function updateVisibility() {
    if (!alive()) return;
    const focused = BrowserWindow.getFocusedWindow();
    // Over games, not over Discord: hidden while a Discord window is the one in front (unless asked).
    const show = interactive || (wanted && (overDiscord || !focused || focused === win));
    if (show && !win!.isVisible()) {
        win!.showInactive();
        win!.setAlwaysOnTop(true, "screen-saver");
    } else if (!show && win!.isVisible()) {
        win!.hide();
    }
}

/** Opens the overlay on the screen Discord is on (or the main screen) and starts it with [setup], the page's script. */
export function openOverlay(e: IpcMainInvokeEvent, setup: unknown, options: unknown) {
    if (typeof setup !== "string") return;
    const opts = (options ?? {}) as { screen?: string; overDiscord?: boolean; };
    overDiscord = !!opts.overDiscord;
    if (alive()) return;

    const discord = BrowserWindow.fromWebContents(e.sender);
    const display = opts.screen === "discord" && discord ? screen.getDisplayMatching(discord.getBounds()) : screen.getPrimaryDisplay();
    const w = new BrowserWindow({
        ...display.bounds,
        transparent: true,
        backgroundColor: "#00000000",
        frame: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        focusable: false,
        skipTaskbar: true,
        hasShadow: false,
        alwaysOnTop: true,
        show: false,
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false }
    });
    win = w;
    w.setIgnoreMouseEvents(true);
    w.setAlwaysOnTop(true, "screen-saver");
    w.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
    w.on("closed", () => {
        if (win === w) win = undefined;
    });
    // The page has no way to call back (on purpose: it can't reach anything), so it writes what was
    // picked to its console, and only those lines, marked, are read here.
    w.webContents.on("console-message", (...args: unknown[]) => {
        const first = args[0] as { message?: string; } | undefined;
        const message = typeof args[2] === "string" ? args[2] : first?.message;
        if (typeof message !== "string" || !message.startsWith("dc-overlay:")) return;
        try {
            const action = JSON.parse(message.slice("dc-overlay:".length));
            if (action?.type === "close") setInteractive(false);
            else if (actions.length < 50) actions.push(action);
        } catch {
            // Not ours.
        }
    });
    w.on("blur", () => {
        if (interactive) setInteractive(false);
    });
    const page = "<!doctype html><html><head><meta charset=\"utf-8\"></head><body></body></html>";
    ready = w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(page))
        .then(() => w.webContents.executeJavaScript(setup))
        .catch(() => { });
    clearInterval(watch);
    watch = setInterval(updateVisibility, 300);
}

function run(code: string) {
    if (!alive() || !ready) return;
    void ready.then(() => alive() && win!.webContents.executeJavaScript(code).catch(() => { }));
}

/** What to draw: the people in the call and the look. Empty: nothing, and the overlay hides. Returns what was picked in it since last time. */
export function drawOverlay(_e: IpcMainInvokeEvent, state: unknown) {
    const s = state as { list?: unknown[]; unchanged?: boolean; };
    wanted = Array.isArray(s?.list) && s.list.length > 0;
    updateVisibility();
    if (!s?.unchanged) run(`window.dcParty && window.dcParty(${JSON.stringify(state)})`);
    const picked = actions;
    actions = [];
    return picked;
}

// ---- Hiding Discord's own overlay ----
// Discord's newer overlay is a see-through window of Discord's own (its page is /overlay). Switching
// the setting off doesn't always close it, so while Deltacord's overlay replaces it, that window is
// made invisible and click-through here, and put back after.
let hideDiscord = false;
let hideWatch: ReturnType<typeof setInterval> | undefined;
const hidden = new Set<BrowserWindow>();

function discordOverlayWindows() {
    return BrowserWindow.getAllWindows().filter(b => {
        if (b === win || b.isDestroyed()) return false;
        try {
            return /\/overlay(\b|\/|\?|$)/.test(new URL(b.webContents.getURL()).pathname);
        } catch {
            return false;
        }
    });
}

function hideTick() {
    for (const b of discordOverlayWindows()) {
        if (hideDiscord) {
            if (b.getOpacity() !== 0) b.setOpacity(0);
            b.setIgnoreMouseEvents(true);
            hidden.add(b);
        }
    }
    if (!hideDiscord) {
        for (const b of hidden) {
            if (b.isDestroyed()) continue;
            b.setOpacity(1);
            b.setIgnoreMouseEvents(false);
        }
        hidden.clear();
        clearInterval(hideWatch);
        hideWatch = undefined;
    }
}

export function hideDiscordOverlay(_e: IpcMainInvokeEvent, on: unknown) {
    hideDiscord = !!on;
    if (hideDiscord && !hideWatch) hideWatch = setInterval(hideTick, 500);
    hideTick();
}

/** Writes what was found about Discord's overlay to a file in Deltacord's folder, to fix it if it's still showing. */
export function writeOverlayCheck(_e: IpcMainInvokeEvent, report: unknown) {
    try {
        const windows = BrowserWindow.getAllWindows().map(b => {
            let path = "?";
            try {
                const u = new URL(b.webContents.getURL());
                path = u.protocol === "data:" ? "data: (Deltacord's overlay)" : u.host + u.pathname;
            } catch {
                // No page.
            }
            return `  ${path}  visible=${b.isVisible()} opacity=${b.getOpacity()}${b === win ? " (Deltacord's)" : ""}`;
        });
        writeFileSync(join(DATA_DIR, "partyhud-overlay-check.txt"), `${new Date().toISOString()}\n\n${String(report)}\n\nWindows:\n${windows.join("\n")}\n`);
    } catch {
        // Best-effort.
    }
}

const streamBusy = new Set<string>();

/** A frame of the stream you're watching (or a hint, or "off"), for the overlay's stream corner. */
export function streamFrame(_e: IpcMainInvokeEvent, message: unknown) {
    if (!alive() || !ready) return;
    const m = (message ?? {}) as { type?: string; id?: string; data?: Uint8Array; };
    if (m.type === "frame") {
        // Frames are dropped, never queued, while the overlay is still drawing the last one.
        const id = String(m.id ?? "");
        if (streamBusy.has(id) || !(m.data instanceof Uint8Array) || m.data.length > 4 * 1024 * 1024) return;
        streamBusy.add(id);
        const code = `window.dcStream && window.dcStream(${JSON.stringify({ ...m, data: Buffer.from(m.data).toString("base64") })})`;
        void ready.then(() => alive() && win!.webContents.executeJavaScript(code)).catch(() => { }).finally(() => {
            streamBusy.delete(id);
        });
        return;
    }
    run(`window.dcStream && window.dcStream(${JSON.stringify(m)})`);
}

/** Keeps Discord's window drawing (videos included) while it's behind a game. */
export function keepDiscordAwake(e: IpcMainInvokeEvent, on: unknown) {
    try {
        e.sender.setBackgroundThrottling(!on);
    } catch {
        // An old Electron.
    }
}

/** A message popping up in the overlay. */
export function notifyOverlay(_e: IpcMainInvokeEvent, note: unknown) {
    run(`window.dcNotify && window.dcNotify(${JSON.stringify(note)})`);
}

/** Lets the overlay take the mouse and keyboard (for its menu and chat), or go back to letting everything through. */
function setInteractive(on: boolean) {
    if (!alive()) return;
    interactive = on;
    win!.setIgnoreMouseEvents(!on);
    win!.setFocusable(on);
    if (on) {
        win!.showInactive();
        win!.setAlwaysOnTop(true, "screen-saver");
        win!.focus();
        win!.webContents.focus();
    } else {
        win!.blur();
        run("window.dcClosePanels && window.dcClosePanels()");
        updateVisibility();
    }
}

/** Opens the call menu or the chat over the game (or closes it). */
export function toggleOverlayPanel(_e: IpcMainInvokeEvent | undefined, panel: unknown) {
    if (!alive()) return;
    if (interactive) return setInteractive(false);
    setInteractive(true);
    run(`window.dcOpenPanel && window.dcOpenPanel(${JSON.stringify(panel === "chat" || panel === "layout" || panel === "edit" ? panel : "menu")})`);
}

/** The key that opens the call menu over games (an Electron accelerator, like "Shift+`"). */
export function setOverlayHotkey(_e: IpcMainInvokeEvent, key: unknown) {
    if (hotkey) {
        try {
            globalShortcut.unregister(hotkey);
        } catch {
            // Already gone.
        }
        hotkey = "";
    }
    if (typeof key !== "string" || !key) return false;
    try {
        const ok = globalShortcut.register(key, () => toggleOverlayPanel(undefined, "menu"));
        if (ok) hotkey = key;
        return ok;
    } catch {
        return false;
    }
}

/** A join/leave line. */
export function sayOverlay(_e: IpcMainInvokeEvent, text: unknown, look: unknown) {
    if (typeof text !== "string") return;
    run(`window.dcSay && window.dcSay(${JSON.stringify(text)}, ${JSON.stringify(look)})`);
}

export function closeOverlay() {
    clearInterval(watch);
    watch = undefined;
    wanted = false;
    interactive = false;
    actions = [];
    setOverlayHotkey(undefined as never, "");
    if (alive()) win!.destroy();
    win = undefined;
    ready = undefined;
}
