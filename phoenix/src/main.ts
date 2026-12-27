/*
 * Deltacord for Phoenix
 * Copyright (c) 2026 Narehatechi and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The app: it runs the proxy, starts Phoenix through it, and shows Deltacord's windows (the control
 * panel, the overlay over games, and the Deltalogger log). It stays in the tray while Phoenix runs,
 * because Phoenix's traffic goes through it.
 */

import { execFile, spawn } from "child_process";
import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, screen, shell, Tray } from "electron";
import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import { request } from "https";
import { join } from "path";

import { partyEngine } from "../../src/deltacordplugins/partyHud/draw";
import { editPage } from "../../src/deltacordplugins/partyHud/editPage";
import { layoutPage } from "../../src/deltacordplugins/partyHud/layoutPage";
import { DELTARUNE, Look, PRESETS, sharpSizes } from "../../src/deltacordplugins/partyHud/lookData";
import { overlayPage } from "../../src/deltacordplugins/partyHud/overlayPage";
import { streamPage } from "../../src/deltacordplugins/partyHud/streamPage";
import { heartPng } from "./heart";
import { createLogger, Entry } from "./logger";
import { createParty } from "./party";
import { loadAuthority } from "./proxy/ca";
import { GatewayConnection, startProxy } from "./proxy/proxy";
import { settingsStore } from "./settings";
import { state, stateHooks } from "./state";

if (!app.requestSingleInstanceLock()) app.quit();

const data = app.getPath("userData");
const store = settingsStore(join(data, "settings.json"));
const settings = () => store.get();
const icon = nativeImage.createFromBuffer(heartPng(32));
const here = (...p: string[]) => join(__dirname, ...p);

let panel: BrowserWindow | undefined;
let logWindow: BrowserWindow | undefined;
let tray: Tray | undefined;
let proxyPort = 0;
let proxyError = "";
let gateways: GatewayConnection[] = [];
const recent: string[] = [];

function log(line: string) {
    recent.push(`${new Date().toLocaleTimeString()}  ${line}`);
    if (recent.length > 200) recent.shift();
    tellPanel();
}

// ---- Plugins ----
const logger = createLogger(join(data, "deltalogger"), settings, entry => {
    logWindow?.webContents.send("dc:entry", entry);
    tellPanel();
});

const party = createParty(() => {
    const look = currentLook();
    return { hideSelf: settings().hideSelf, lines: settings().lines, notifications: settings().notifications, joinText: look.joinText, leaveText: look.leaveText };
}, {
    changed: () => overlay.feed(),
    say: text => overlay.run(`window.dcSay && window.dcSay(${JSON.stringify(text)}, ${JSON.stringify(currentLook())})`),
    notify: note => overlay.run(`window.dcNotify && window.dcNotify(${JSON.stringify(note)})`)
});

/** Phoenix's own sign-in headers, kept only in memory, to reply from the overlay's chat. */
let signIn: Record<string, string> | undefined;

const hooks = [
    logger.hooks,
    stateHooks,
    party.hooks,
    {
        headers(h: Record<string, unknown>) {
            const keep: Record<string, string> = {};
            for (const k of ["authorization", "user-agent", "x-super-properties", "x-discord-locale", "x-discord-timezone", "x-debug-options"]) {
                if (typeof h[k] === "string") keep[k] = h[k] as string;
            }
            if (keep.authorization) signIn = keep;
        },
        connections(list: GatewayConnection[]) {
            gateways = list;
            tellPanel();
        }
    }
];

function currentLook(): Look {
    const saved = settings().look ?? {};
    const look = { ...DELTARUNE, ...saved, people: { ...saved.people } } as Look;
    if (settings().hideSelf) look.hideSelf = true;
    return look;
}

/** Sends a message to your call's chat, the way Phoenix would. */
function sendToCall(text: string) {
    const channel = party.callChannel();
    text = text.slice(0, 2000).trim();
    if (!channel || !text || !signIn) return;
    const body = JSON.stringify({ content: text, nonce: String((BigInt(Date.now() - 1420070400000) << 22n)), tts: false, flags: 0 });
    const req = request({
        host: "discord.com",
        path: `/api/v9/channels/${channel}/messages`,
        method: "POST",
        headers: { ...signIn, "content-type": "application/json", "content-length": Buffer.byteLength(body) }
    }, res => res.resume());
    req.on("error", e => log(`Couldn't send to the call's chat: ${e.message}`));
    req.end(body);
}

// ---- The overlay over games ----
const overlay = (() => {
    let win: BrowserWindow | undefined;
    let ready: Promise<unknown> | undefined;
    let interactive = false;
    let last = "";
    let hotkey = "";
    const alive = () => !!win && !win.isDestroyed();

    const styles = () => readFileSync(here("style.css"), "utf8");
    const font = () => readFileSync(here("DeterminationMono.ttf")).toString("base64");
    const setup = () => `(() => { const E = (${partyEngine.toString()})(); (${overlayPage.toString()})(E, ${JSON.stringify(styles())}, ${JSON.stringify(font())}); (${streamPage.toString()})(); (${layoutPage.toString()})(); (${editPage.toString()})(); })();`;

    function open() {
        if (alive()) return;
        const display = screen.getPrimaryDisplay();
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
        w.on("closed", () => {
            if (win === w) win = undefined;
        });
        // The page can't reach anything; it writes what was picked to its console, marked.
        w.webContents.on("console-message", (...args: unknown[]) => {
            const first = args[0] as { message?: string; } | undefined;
            const message = typeof args[2] === "string" ? args[2] : first?.message;
            if (typeof message !== "string" || !message.startsWith("dc-overlay:")) return;
            try {
                act(JSON.parse(message.slice("dc-overlay:".length)));
            } catch {
                // Not ours.
            }
        });
        w.on("blur", () => {
            if (interactive) setInteractive(false);
        });
        const page = "<!doctype html><html><head><meta charset=\"utf-8\"></head><body></body></html>";
        ready = w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(page))
            .then(() => w.webContents.executeJavaScript(setup()))
            .then(() => {
                last = "";
                feed();
            })
            .catch(() => { });
    }

    function run(code: string) {
        if (!alive() || !ready) return;
        void ready.then(() => alive() && win!.webContents.executeJavaScript(code).catch(() => { }));
    }

    function act(action: { type?: string; text?: string; layout?: unknown; patch?: unknown; }) {
        switch (action?.type) {
            case "look": {
                // Only these, with these kinds of values, whatever the page sends.
                const ok: Record<string, unknown> = {};
                const p = (action as { patch?: Record<string, unknown>; }).patch ?? {};
                const places = ["top-left", "top-right", "bottom-left", "bottom-right", "top", "bottom", "left", "right", "free"];
                if (places.includes(p.place as string)) ok.place = p.place;
                if (typeof p.scale === "number" && p.scale >= 0.25 && p.scale <= 4) ok.scale = p.scale;
                if (p.rowStyle === "inline" || p.rowStyle === "stacked") ok.rowStyle = p.rowStyle;
                if (typeof p.avatar === "number" && p.avatar >= 0 && p.avatar <= 64) ok.avatar = p.avatar;
                for (const k of ["showHp", "hideSelf"]) if (typeof p[k] === "boolean") ok[k] = p[k];
                if (typeof p.idleFade === "number" && p.idleFade >= 0 && p.idleFade <= 60) ok.idleFade = p.idleFade;
                if (typeof p.panelOpacity === "number" && p.panelOpacity >= 0 && p.panelOpacity <= 100) ok.panelOpacity = p.panelOpacity;
                store.set({ look: { ...settings().look, ...ok } });
                return feed();
            }
            case "preset": {
                const preset = PRESETS.find(x => x.name === (action as { name?: string; }).name);
                if (preset) store.set({ look: { ...preset.look, people: settings().look?.people } });
                return feed();
            }
            case "pref": {
                const { key, value } = action as { key?: string; value?: unknown; };
                if (key === "overlayNotifications" && typeof value === "boolean") store.set({ notifications: value });
                if (key === "lines" && typeof value === "boolean") store.set({ lines: value });
                if (key === "opacity" && value && typeof value === "object") {
                    const ok: Record<string, number> = {};
                    for (const [k, v] of Object.entries(value)) if (["notes", "chat", "menu", "line"].includes(k) && typeof v === "number" && v >= 0.2 && v <= 1) ok[k] = v;
                    store.set({ opacity: ok });
                }
                return feed();
            }
            case "layout": {
                const json = JSON.stringify(action.layout ?? {});
                if (json.length < 4000 && /^[{}[\]":,.\-\w ]*$/.test(json)) store.set({ layout: JSON.parse(json) });
                return;
            }
            case "close": return setInteractive(false);
            case "disconnect":
                if (!party.leave()) log("Couldn't leave the call from here.");
                return;
            case "send": return sendToCall(String(action.text ?? ""));
        }
    }

    function feed() {
        if (!settings().hud) return;
        const list = party.members();
        const s = { list, look: currentLook(), me: state.me?.id, call: party.call(), chat: party.chat(), layout: settings().layout ?? {},
            prefs: { videos: false, overlayNotifications: settings().notifications, lines: settings().lines, opacity: settings().opacity ?? {} },
            presets: PRESETS.map(p => p.name) };
        const json = JSON.stringify(s);
        if (json === last) return;
        last = json;
        if (list.length || interactive) {
            open();
            if (alive() && !win!.isVisible()) {
                win!.showInactive();
                win!.setAlwaysOnTop(true, "screen-saver");
            }
        }
        run(`window.dcParty && window.dcParty(${json})`);
        if (!list.length && !interactive && alive()) setTimeout(() => {
            if (alive() && !party.members().length && !interactive) win!.hide();
        }, 400);
    }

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
            last = "";
            feed();
        }
    }

    function toggle(which: "menu" | "chat" | "layout" | "edit") {
        open();
        if (interactive) return setInteractive(false);
        void ready?.then(() => {
            setInteractive(true);
            run(`window.dcOpenPanel && window.dcOpenPanel(${JSON.stringify(which)})`);
        });
    }

    function setHotkey(key: string) {
        if (hotkey) {
            try {
                globalShortcut.unregister(hotkey);
            } catch {
                // Already gone.
            }
            hotkey = "";
        }
        if (!key) return true;
        try {
            const ok = globalShortcut.register(key, () => toggle("menu"));
            if (ok) hotkey = key;
            return ok;
        } catch {
            return false;
        }
    }

    function close() {
        if (alive()) win!.destroy();
        win = undefined;
        ready = undefined;
        last = "";
    }

    return { feed, run, toggle, setHotkey, close, preview: () => toggle("menu") };
})();

// ---- Phoenix ----
const local = process.env.LOCALAPPDATA ?? join(app.getPath("home"), "AppData", "Local");

/** Places Phoenix (or the Discord that switches to it) could be. */
function findPhoenix() {
    const found = new Set<string>();
    const look = (dir: string, depth: number) => {
        if (depth < 0) return;
        let names: string[] = [];
        try {
            names = readdirSync(dir);
        } catch {
            return;
        }
        for (const n of names) {
            const p = join(dir, n);
            let isDir = false;
            try {
                isDir = statSync(p).isDirectory();
            } catch {
                continue;
            }
            if (isDir && depth > 0 && !/^(node_modules|cache|code cache|gpucache|crashpad|logs)$/i.test(n)) look(p, depth - 1);
            else if (/phoenix/i.test(p) && /\.exe$/i.test(n) && !/(update|uninstall|crash|helper|squirrel)/i.test(n)) found.add(p);
        }
    };
    for (const d of ["Discord", "DiscordPhoenix", "Discord Phoenix", "DiscordCanary", "DiscordPTB", "Programs"]) look(join(local, d), 3);
    try {
        for (const n of readdirSync(local)) if (/phoenix/i.test(n)) look(join(local, n), 3);
    } catch {
        // No local app data.
    }
    for (const d of ["Discord", "DiscordCanary", "DiscordPTB"]) {
        const update = join(local, d, "Update.exe");
        if (existsSync(update)) found.add(update);
    }
    return [...found];
}

function discordRunning() {
    return new Promise<string[]>(resolve => {
        if (process.platform !== "win32") return resolve([]);
        execFile("tasklist", ["/FO", "CSV", "/NH"], { windowsHide: true }, (_e, out) => {
            const names = new Set<string>();
            for (const line of String(out ?? "").split(/\r?\n/)) {
                const name = line.split("\",\"")[0]?.replace(/^"/, "");
                if (name && /discord|phoenix/i.test(name) && !/deltacord/i.test(name)) names.add(name);
            }
            resolve([...names]);
        });
    });
}

async function launch(closeFirst: boolean) {
    const exe = settings().phoenixPath;
    if (!exe || !existsSync(exe)) return "Pick Phoenix first.";
    if (!proxyPort) return "The proxy isn't running.";
    const running = await discordRunning();
    if (running.length && !closeFirst) return `running:${running.join(", ")}`;
    if (running.length) {
        await Promise.all(running.map(name => new Promise(r => execFile("taskkill", ["/IM", name, "/F"], { windowsHide: true }, r))));
        await new Promise(r => setTimeout(r, 1500));
    }
    const proxy = `http://127.0.0.1:${proxyPort}`;
    const env = { ...process.env, HTTPS_PROXY: proxy, https_proxy: proxy, ALL_PROXY: proxy };
    const args = /update\.exe$/i.test(exe) ? ["--processStart", "Discord.exe"] : [];
    const child = spawn(exe, args, { env, detached: true, stdio: "ignore", windowsHide: false });
    child.on("error", e => log(`Couldn't start Phoenix: ${e.message}`));
    child.unref();
    log(`Started ${exe.split(/[\\/]/).pop()} through Deltacord.`);
    return "ok";
}

// ---- The certificate ----
const ca = loadAuthority(join(data, "certificate"));
const caFile = join(data, "certificate", "deltacord-phoenix-ca.cer");

function certutil(args: string[]) {
    return new Promise<{ ok: boolean; out: string; }>(resolve => {
        if (process.platform !== "win32") return resolve({ ok: false, out: "Only on Windows." });
        execFile("certutil", args, { windowsHide: true }, (e, out, err) => resolve({ ok: !e, out: String(out ?? "") + String(err ?? "") }));
    });
}
let trusted = false;
const checkTrust = async () => {
    trusted = (await certutil(["-user", "-verifystore", "Root", ca.thumbprint])).ok;
    return trusted;
};

// ---- Windows ----
function makePanel() {
    if (panel && !panel.isDestroyed()) return void panel.show();
    panel = new BrowserWindow({
        width: 880,
        height: 640,
        minWidth: 720,
        minHeight: 520,
        backgroundColor: "#000000",
        title: "Deltacord for Phoenix",
        icon,
        autoHideMenuBar: true,
        webPreferences: { preload: here("preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    panel.setMenu(null);
    void panel.loadFile(here("panel.html"));
    panel.on("close", e => {
        // To the tray: Phoenix's traffic still goes through here.
        if (!quitting) {
            e.preventDefault();
            panel?.hide();
        }
    });
}

function makeLog(focus?: string) {
    if (logWindow && !logWindow.isDestroyed()) {
        logWindow.show();
        if (focus) logWindow.webContents.send("dc:focus", focus);
        return;
    }
    logWindow = new BrowserWindow({
        width: 980,
        height: 720,
        minWidth: 640,
        minHeight: 420,
        backgroundColor: "#000000",
        title: "Deltalogger",
        icon,
        autoHideMenuBar: true,
        webPreferences: { preload: here("preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    logWindow.setMenu(null);
    void logWindow.loadFile(here("log.html"));
}

function panelState() {
    return {
        version: app.getVersion(),
        port: proxyPort,
        proxyError,
        trusted,
        thumbprint: ca.thumbprint,
        connected: gateways.length > 0,
        signedIn: !!state.me,
        me: state.me ? { name: state.me.global_name || state.me.username } : undefined,
        inCall: !!party.callChannel(),
        logged: logger.entries().length,
        settings: settings(),
        look: currentLook(),
        presets: PRESETS.map(p => p.name),
        sizes: sharpSizes(currentLook().textSize),
        recent: recent.slice(-40)
    };
}
let tellTimer: ReturnType<typeof setTimeout> | undefined;
function tellPanel() {
    if (tellTimer) return;
    tellTimer = setTimeout(() => {
        tellTimer = undefined;
        if (panel && !panel.isDestroyed()) panel.webContents.send("dc:state", panelState());
    }, 150);
}

ipcMain.handle("dc:state", () => panelState());
ipcMain.handle("dc:set", (_e, patch) => {
    const before = settings();
    const next = store.set(patch ?? {});
    if (next.hotkey !== before.hotkey && !overlay.setHotkey(next.hotkey)) log(`The hotkey ${next.hotkey} couldn't be used (another app has it?).`);
    if (next.startWithWindows !== before.startWithWindows) app.setLoginItemSettings({ openAtLogin: next.startWithWindows, args: ["--hidden"] });
    if (!next.hud) overlay.close();
    overlay.feed();
    tellPanel();
    return panelState();
});
ipcMain.handle("dc:look", (_e, patch: Partial<Look> | null, preset?: string) => {
    let look: Partial<Look> = settings().look ?? {};
    if (preset) look = { ...(PRESETS.find(p => p.name === preset)?.look ?? {}), people: look.people };
    else if (patch === null) look = { people: look.people };
    else look = { ...look, ...patch };
    store.set({ look });
    overlay.feed();
    return panelState();
});
ipcMain.handle("dc:do", async (_e, what: string, arg?: unknown) => {
    switch (what) {
        case "find": return findPhoenix();
        case "launch": return launch(!!arg);
        case "running": return discordRunning();
        case "trust": {
            // Windows asks you to confirm this itself.
            const r = await certutil(["-user", "-addstore", "Root", caFile]);
            await checkTrust();
            tellPanel();
            return r.ok ? "ok" : r.out.trim().split(/\r?\n/).pop();
        }
        case "untrust": {
            const r = await certutil(["-user", "-delstore", "Root", ca.thumbprint]);
            await checkTrust();
            tellPanel();
            return r.ok ? "ok" : r.out.trim().split(/\r?\n/).pop();
        }
        case "showCert": return shell.showItemInFolder(caFile);
        case "log": return makeLog(typeof arg === "string" ? arg : undefined);
        case "overlay": return overlay.preview();
        case "chat": return overlay.toggle("chat");
        case "arrange": return overlay.toggle("layout");
        case "folder": return shell.openPath(data);
    }
    return undefined;
});
ipcMain.handle("dc:entries", () => logger.entries());
ipcMain.handle("dc:picture", (_e, id: string) => {
    const p = logger.picture(String(id));
    return p ? `data:${p.type};base64,${p.data.toString("base64")}` : "";
});
ipcMain.handle("dc:clear", () => {
    logger.clear();
    tellPanel();
});
ipcMain.handle("dc:font", () => readFileSync(here("DeterminationMono.ttf")).toString("base64"));
ipcMain.handle("dc:openExternal", (_e, url: string) => {
    if (/^https:\/\/(discord\.com|cdn\.discordapp\.com|media\.discordapp\.net)\//.test(String(url))) void shell.openExternal(url);
});

let quitting = false;
app.on("before-quit", () => {
    quitting = true;
});
app.on("second-instance", () => makePanel());
app.on("window-all-closed", () => {
    // Stays in the tray.
});
app.on("will-quit", () => globalShortcut.unregisterAll());

void app.whenReady().then(async () => {
    app.setAppUserModelId("com.narehatechi.deltacord.phoenix");
    try {
        const proxy = await startProxy({ ca, port: settings().port, hooks: () => hooks, log });
        proxyPort = proxy.port;
        log(`The proxy is listening on 127.0.0.1:${proxyPort}.`);
    } catch (e: any) {
        proxyError = e?.code === "EADDRINUSE" ? `Port ${settings().port} is already in use.` : String(e?.message ?? e);
        log(`The proxy couldn't start: ${proxyError}`);
    }
    await checkTrust();
    if (!overlay.setHotkey(settings().hotkey)) log(`The hotkey ${settings().hotkey} couldn't be used.`);

    tray = new Tray(icon);
    tray.setToolTip("Deltacord for Phoenix");
    tray.setContextMenu(Menu.buildFromTemplate([
        { label: "Deltacord for Phoenix", click: () => makePanel() },
        { label: "Deltalogger", click: () => makeLog() },
        { label: "Call menu", click: () => overlay.toggle("menu") },
        { type: "separator" },
        { label: "Quit (Phoenix loses its connection until restarted)", click: () => app.quit() }
    ]));
    tray.on("click", () => makePanel());

    if (!process.argv.includes("--hidden")) makePanel();
    if (settings().launchOnStart && settings().phoenixPath) {
        const r = await launch(false);
        if (r !== "ok") log(r.startsWith("running:") ? "Discord was already running, so it wasn't started again." : r);
    }
});

export type PanelState = ReturnType<typeof panelState>;
export type { Entry };
