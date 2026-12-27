/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Feeds Deltacord's own overlay window (native.ts): who's in the call and how the party looks, a
 * few times a second, and the join/leave lines. The window draws with the same code as everything
 * else (draw.ts), sent to it as source when it opens.
 */

import { PluginNative } from "@utils/types";
import { UserStore } from "@webpack/common";
import css from "file://style.css";

import { fontBase64 } from "../deltacordTheme/font";
import { Area, partyEngine } from "./draw";
import { members } from "./hud";
import { getLook, Look } from "./look";
import { settings } from "./settings";

const Native = VencordNative.pluginHelpers.PartyHUD as PluginNative<typeof import("./native")>;

/** The overlay page's own script: puts the font, the styles and an empty party in, and waits to be told what to draw. */
function overlayPage(E: ReturnType<typeof partyEngine>, styles: string, font: string) {
    const style = document.createElement("style");
    style.textContent = `@font-face { font-family: "Deltacord Determination"; src: url(data:font/ttf;base64,${font}) format("truetype"); }
html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: transparent !important; }
${styles}`;
    document.head.append(style);
    const layer = document.createElement("div");
    layer.className = "dc-ov-layer";
    document.body.append(layer);
    const party = E.newParty();
    layer.append(party.box);
    const area = (): Area => ({ width: window.innerWidth, height: window.innerHeight });

    const w = window as unknown as Record<string, unknown>;
    w.dcParty = (state: { list: any[]; look: Look; me?: string; }) => {
        party.box.style.display = state.list.length ? "" : "none";
        if (state.list.length) E.render(party, state.list, state.look, area(), state.me);
    };

    const queue: { text: string; look: Look; }[] = [];
    let showing = false;
    const next = async () => {
        const line = queue.shift();
        if (!line) {
            showing = false;
            return;
        }
        showing = true;
        const box = E.lineBox(line.look);
        layer.append(box);
        await E.typeInto(box, line.text, line.look, () => E.placeLine(box, line.look, area()));
        await E.wait((line.look.lineTime * 1000) / (queue.length ? 2 : 1));
        box.classList.add("dc-ov-out");
        await E.wait(250);
        box.remove();
        void next();
    };
    w.dcSay = (text: string, look: Look) => {
        queue.push({ text, look });
        if (!showing) void next();
    };
}

const setupScript = () => `(() => { const E = (${partyEngine.toString()})(); (${overlayPage.toString()})(E, ${JSON.stringify(css)}, ${JSON.stringify(fontBase64)}); })();`;

let timer: ReturnType<typeof setInterval> | undefined;
let last = "";

function feed() {
    const list = members();
    const state = { list, look: getLook(), me: UserStore.getCurrentUser()?.id };
    const json = JSON.stringify(state);
    if (json === last) return;
    last = json;
    void Native?.drawOverlay(state).catch(() => { });
}

export const ownOverlayWanted = () => settings.store.hud && settings.store.overlay === "deltacord" && !!Native;

export function startOwnOverlay() {
    if (timer || !Native) return;
    void Native.openOverlay(setupScript(), { screen: settings.store.overlayScreen, overDiscord: settings.store.overDiscord }).catch(() => { });
    last = "";
    timer = setInterval(feed, 70);
}

export function stopOwnOverlay() {
    clearInterval(timer);
    timer = undefined;
    void Native?.closeOverlay().catch(() => { });
}

export function sayOwnOverlay(text: string) {
    if (timer) void Native?.sayOverlay(text, getLook()).catch(() => { });
}
