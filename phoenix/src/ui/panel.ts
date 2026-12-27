/*
 * Deltacord for Phoenix
 * Copyright (c) 2026 Narehatechi and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/* The control panel: setting up (certificate, finding Phoenix, starting it), and the plugins' settings. */

import type { PanelState } from "../main";

declare const dc: any;

let s: PanelState;
let tab = "home";
let note = "";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
};
const btn = (text: string, onClick: () => void, cls = "") => {
    const b = el("button", `btn ${cls}`, text);
    b.addEventListener("click", onClick);
    return b;
};

function toggleRow(label: string, hint: string, key: keyof PanelState["settings"]) {
    const row = el("div", "row");
    const l = el("div", "label", label);
    if (hint) l.append(el("span", "hint", hint));
    const t = el("div", `toggle${s.settings[key] ? " on" : ""}`);
    t.addEventListener("click", async () => {
        s = await dc.set({ [key]: !s.settings[key] });
        draw();
    });
    row.append(l, t);
    return row;
}

function choiceRow(label: string, options: { label: string; value: unknown; }[], current: unknown, pick: (v: any) => void) {
    const row = el("div", "row");
    row.append(el("div", "label", label));
    const c = el("div", "choice");
    for (const o of options) c.append(btn(o.label, () => pick(o.value), o.value === current ? "on" : ""));
    row.append(c);
    return row;
}

const TABS = [
    ["home", "SET UP"],
    ["logger", "DELTALOGGER"],
    ["party", "PARTYHUD"],
    ["activity", "ACTIVITY"],
    ["help", "HELP"]
] as const;

const page = el("div", "box page");
const tabs = el("div", "box tabs");
const soul = el("div", "soul");
const bottom = el("div", "box bottom");

function drawTabs() {
    tabs.replaceChildren(...TABS.map(([id, label]) => {
        const t = el("div", `tab${tab === id ? " on" : ""}`, label);
        t.addEventListener("click", () => {
            tab = id;
            note = "";
            draw(true);
        });
        t.addEventListener("mouseenter", () => moveSoul(t));
        t.addEventListener("mouseleave", () => moveSoul());
        return t;
    }), soul);
    moveSoul();
}

function moveSoul(over?: HTMLElement) {
    const on = over ?? tabs.querySelector<HTMLElement>(".tab.on");
    if (on) soul.style.top = `${on.offsetTop + Math.round((on.offsetHeight - 16) / 2)}px`;
}

function step(done: boolean, what: string, hint: string, ...actions: HTMLElement[]) {
    const row = el("div", `step${done ? " done" : ""}`);
    const w = el("div", "what", what);
    w.append(el("span", "hint", hint));
    w.querySelector(".hint")!.setAttribute("style", "display:block;color:#808080;margin-top:4px");
    row.append(el("div", "mark", done ? "✓" : "·"), w, ...actions);
    return row;
}

async function launch(closeFirst = false) {
    const r: string = await dc.do("launch", closeFirst);
    if (r.startsWith("running:")) return confirmClose(r.slice(8));
    note = r === "ok" ? "* Phoenix is starting through Deltacord." : `* ${r}`;
    draw();
}

function confirmClose(names: string) {
    const m = el("div", "modal");
    const b = el("div", "box");
    b.append(
        el("h1", "", "* Discord is already open."),
        el("p", "", `It has to be started again through Deltacord (${names}). Closing it drops you from any call you're in.`),
        el("div", "row")
    );
    b.lastElementChild!.append(
        btn("CLOSE IT AND START", () => {
            m.remove();
            void launch(true);
        }, "big"),
        btn("NOT NOW", () => m.remove(), "big")
    );
    m.append(b);
    m.addEventListener("click", e => e.target === m && m.remove());
    document.body.append(m);
}

async function pickPhoenix() {
    const found: string[] = await dc.do("find");
    const m = el("div", "modal");
    const b = el("div", "box");
    b.append(el("h1", "", "* Where's Phoenix?"));
    if (found.length) {
        b.append(el("p", "", "Found these. Discord's Update.exe starts whichever client you switched on in Settings > Phoenix."));
        for (const f of found) {
            const r = el("div", "row");
            r.append(el("div", "label", f), btn("USE", async () => {
                s = await dc.set({ phoenixPath: f });
                m.remove();
                draw();
            }));
            b.append(r);
        }
    } else {
        b.append(el("p", "", "Couldn't find it on its own. Paste the path to Phoenix's .exe:"));
    }
    const r = el("div", "row");
    const input = el("input");
    input.type = "text";
    input.placeholder = "C:\\Users\\...\\Phoenix.exe";
    input.value = s.settings.phoenixPath;
    input.style.flex = "1";
    r.append(input, btn("USE", async () => {
        s = await dc.set({ phoenixPath: input.value.trim().replace(/^"|"$/g, "") });
        m.remove();
        draw();
    }), btn("CANCEL", () => m.remove()));
    b.append(r);
    m.append(b);
    document.body.append(m);
}

function home() {
    page.append(el("h1", "", "* Deltacord for Phoenix"));
    page.append(el("p", "", "Phoenix is Discord's new app, written in Rust instead of being a web page, so Deltacord can't load into it. Instead, Phoenix is started through a small proxy on this PC, and Deltacord works on what Discord sends it."));
    page.append(step(!!s.port, "The proxy is running", s.port ? `On 127.0.0.1:${s.port}, only reachable from this PC.` : s.proxyError || "Starting..."));
    page.append(step(s.trusted, "Trust Deltacord's certificate", "Made on this PC, for this PC. It only works for Discord's own sites (discord.com, discord.gg, discordapp.com, discordapp.net); Windows refuses it for anything else. Windows will ask you to confirm.",
        s.trusted ? btn("REMOVE", async () => {
            note = `* ${await dc.do("untrust")}`;
            draw();
        }, "danger") : btn("TRUST", async () => {
            const r = await dc.do("trust");
            note = r === "ok" ? "* Trusted." : `* ${r}`;
            draw();
        })));
    page.append(step(!!s.settings.phoenixPath, "Find Phoenix", s.settings.phoenixPath || "Turn Phoenix on in Discord first (Settings > Phoenix).", btn(s.settings.phoenixPath ? "CHANGE" : "FIND", pickPhoenix)));
    page.append(step(s.connected, "Start Phoenix through Deltacord", s.connected ? `Connected${s.me ? ` as ${s.me.name}` : ""}.` : "Always start it from here (or turn on \"Start Phoenix with Deltacord\"). Started any other way, it goes straight to Discord, without Deltacord.",
        btn("START", () => void launch())));
    if (note) page.append(el("p", "warn", note));
    page.append(el("h2", "", "* When this starts"));
    page.append(toggleRow("Start with Windows", "In the tray, quietly.", "startWithWindows"));
    page.append(toggleRow("Start Phoenix with Deltacord", "Opens Phoenix through the proxy when Deltacord starts.", "launchOnStart"));
}

function logger() {
    page.append(el("h1", "", "* Deltalogger"));
    page.append(el("p", "", `Erased and edited messages stay in Phoenix's chat, marked in grey under them. ${s.logged} things logged so far.`));
    const r = el("div", "row");
    r.append(btn("OPEN THE LOG", () => dc.do("log"), "big"));
    page.append(r);
    page.append(el("h2", "", "* In chat"));
    page.append(toggleRow("Keep erased messages", "\"* This message was erased.\", \"* A ghost ping was erased.\" or \"* This message was swept away.\" under them.", "keepDeleted"));
    page.append(toggleRow("Keep what edited messages said", "\"* Before: ...\" under them (the last 3 versions).", "keepEdits"));
    page.append(toggleRow("Leave my own messages alone", "Your own erased messages stay gone, and your edits aren't marked (so editing again doesn't pick the note up).", "ignoreSelf"));
    page.append(toggleRow("Keep pictures", "In DMs, pings and channels you have open, so erased pictures still open. Kept 3 days, up to 1 GB.", "keepPictures"));
    page.append(el("h2", "", "* Also log"));
    page.append(toggleRow("Removed reactions", "", "logReactions"));
    page.append(toggleRow("People leaving or being kicked", "", "logLeaves"));
    page.append(toggleRow("Name changes", "Nicknames, display names and usernames.", "logNames"));
}

function party() {
    const look = s.look;
    page.append(el("h1", "", "* PartyHUD"));
    page.append(el("p", "", "Your call's party over games, in Deltacord's own overlay window, with join/leave lines, message popups and the call's chat. Phoenix doesn't tell the gateway who's talking, so the bars don't move when someone talks."));
    page.append(toggleRow("Show the party over games", "", "hud"));
    page.append(toggleRow("Join and leave lines", `"${look.joinText}"`, "lines"));
    page.append(toggleRow("Messages pop up over games", "DMs, pings, and everything in your call's chat (even on Do Not Disturb).", "notifications"));
    page.append(toggleRow("Leave myself out of the party", "", "hideSelf"));
    page.append(el("h2", "", "* Look"));
    page.append(choiceRow("Place", [
        { label: "TOP LEFT", value: "top-left" },
        { label: "TOP RIGHT", value: "top-right" },
        { label: "BOTTOM LEFT", value: "bottom-left" },
        { label: "BOTTOM RIGHT", value: "bottom-right" }
    ], look.place, async v => {
        s = await dc.look({ place: v });
        draw();
    }));
    page.append(choiceRow("Size", s.sizes.map(z => ({ label: `${Math.round(z * look.textSize)}px`, value: z })), look.scale, async v => {
        s = await dc.look({ scale: v });
        draw();
    }));
    const presets = el("div", "row");
    presets.append(el("div", "label", "Looks"));
    const c = el("div", "choice");
    for (const p of s.presets) c.append(btn(p.toUpperCase(), async () => {
        s = await dc.look(null, p);
        draw();
    }));
    presets.append(c);
    page.append(presets);
    page.append(el("h2", "", "* Call menu"));
    const hk = el("div", "row");
    const input = el("input");
    input.type = "text";
    input.value = s.settings.hotkey;
    input.addEventListener("change", async () => {
        s = await dc.set({ hotkey: input.value.trim() });
        draw();
    });
    hk.append(el("div", "label", "Hotkey"), input);
    page.append(hk);
    page.append(el("p", "", "Opens the call menu over games: CHAT and LEAVE CALL. Mute and deafen stay in Phoenix (Deltacord can't reach its microphone)."));
    const r = el("div", "row");
    r.append(btn("OPEN THE MENU", () => dc.do("overlay")), btn("OPEN THE CHAT", () => dc.do("chat")), btn("MOVE THINGS", () => dc.do("arrange")));
    page.append(r);
    page.append(el("p", "", "MOVE THINGS: drag the party, the join/leave line, popups, chat and menu anywhere over your games, and resize them from their yellow corner. Enter saves, Esc cancels."));
    const r2 = el("div", "row");
    page.append(r2);
    page.append(r);
}

function activity() {
    page.append(el("h1", "", "* Activity"));
    page.append(el("div", "mono-log", s.recent.join("\n") || "Nothing yet."));
    const r = el("div", "row");
    r.append(btn("OPEN DELTACORD'S FOLDER", () => dc.do("folder")));
    page.append(r);
}

function help() {
    page.append(el("h1", "", "* Help"));
    const lines = [
        "* Works: Deltalogger (erased and edited messages in chat, history, pictures, the log), PartyHUD over games, join/leave lines, popups, the call's chat, moving and resizing everything in the overlay.",
        "* Doesn't work in Phoenix: Deltacord's theme, BattleBox, menus and Deltavoice, since those draw inside Discord's window, and Phoenix's window isn't a web page.",
        "* Phoenix must be started from here. Started any other way, it connects straight to Discord.",
        "* Quitting Deltacord while Phoenix runs cuts Phoenix off until you start it again from here.",
        "* To undo everything: REMOVE the certificate on SET UP, then quit Deltacord from the tray.",
        "* Client mods are against Discord's Terms of Service, like any Deltacord."
    ];
    for (const l of lines) page.append(el("p", "", l));
    const r = el("div", "row");
    r.append(btn("SHOW THE CERTIFICATE FILE", () => dc.do("showCert")));
    page.append(r);
    page.append(el("p", "", `Certificate thumbprint: ${s.thumbprint}`));
}

function drawBottom() {
    const dot = (ok: boolean, bad = false) => el("span", `dot${ok ? " ok" : bad ? " bad" : ""}`, "♥");
    const status = el("div", "status");
    status.append(dot(s.connected, !s.port), document.createTextNode(s.connected ? (s.inCall ? " IN A CALL" : " CONNECTED") : s.port ? " WAITING FOR PHOENIX" : " PROXY STOPPED"));
    bottom.replaceChildren(status, btn("START PHOENIX", () => void launch(), "big"), btn("LOG", () => dc.do("log"), "big"));
}

function draw(animate = false) {
    const scroll = page.scrollTop;
    page.replaceChildren();
    if (animate) {
        page.style.animation = "none";
        void page.offsetHeight;
        page.style.animation = "";
    }
    ({ home, logger, party, activity, help } as Record<string, () => void>)[tab]();
    if (!animate) page.scrollTop = scroll;
    drawTabs();
    drawBottom();
}

void (async () => {
    s = await dc.state();
    const app = el("div", "app");
    app.append(tabs, page, bottom);
    document.body.append(app);
    draw(true);
    dc.onState((next: PanelState) => {
        s = next;
        // Not while typing.
        if (document.activeElement?.tagName === "INPUT") return drawBottom();
        draw();
    });
})();
