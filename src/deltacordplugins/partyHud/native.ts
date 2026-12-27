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

import { BrowserWindow, IpcMainInvokeEvent, screen } from "electron";

let win: BrowserWindow | undefined;
let ready: Promise<unknown> | undefined;
let watch: ReturnType<typeof setInterval> | undefined;
let wanted = false;
let overDiscord = false;

const alive = () => !!win && !win.isDestroyed();

function updateVisibility() {
    if (!alive()) return;
    const focused = BrowserWindow.getFocusedWindow();
    // Over games, not over Discord: hidden while a Discord window is the one in front (unless asked).
    const show = wanted && (overDiscord || !focused || focused === win);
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

/** What to draw: the people in the call and the look. Empty: nothing, and the overlay hides. */
export function drawOverlay(_e: IpcMainInvokeEvent, state: unknown) {
    const s = state as { list?: unknown[]; };
    wanted = Array.isArray(s?.list) && s.list.length > 0;
    updateVisibility();
    run(`window.dcParty && window.dcParty(${JSON.stringify(state)})`);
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
    if (alive()) win!.destroy();
    win = undefined;
    ready = undefined;
}
