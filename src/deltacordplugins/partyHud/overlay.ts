/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Discord's in-game overlay is Discord itself, loaded again in a see-through window over the game (its
 * address starts with /overlay). Deltacord loads there too, so anything put on that page shows over
 * the game. This is the one layer every Deltacord overlay feature draws on: the party HUD, join and
 * leave lines, and messages let through Do Not Disturb.
 */

export const isOverlay = () => (window as { __OVERLAY__?: boolean; }).__OVERLAY__ === true || location.pathname.startsWith("/overlay");

import { addDeterminationFont } from "../deltacordTheme/font";
import { partyEngine } from "./draw";
import { getLook } from "./look";

const { lineBox, placeLine, typeInto, wait } = partyEngine();
export { lineBox, placeLine, typeInto };

let layer: HTMLDivElement | undefined;

/** A see-through layer above everything, that never takes clicks away from the game or Discord. */
export function getLayer() {
    if (!layer || !layer.isConnected) {
        addDeterminationFont();
        layer = document.createElement("div");
        layer.className = "dc-ov-layer";
        document.body.append(layer);
    }
    return layer;
}

export function removeLayer() {
    layer?.remove();
    layer = undefined;
}

const queue: string[] = [];
let showing = false;

/** A text box like Deltarune's: "* Tulip joins the party!", typed out letter by letter. */
export function say(text: string) {
    queue.push(text);
    if (!showing) void next();
}

async function next() {
    const text = queue.shift();
    if (text === undefined) {
        showing = false;
        return;
    }
    showing = true;
    const look = getLook();
    const box = lineBox(look);
    getLayer().append(box);
    const area = () => ({ width: window.innerWidth, height: window.innerHeight });
    await typeInto(box, text, look, () => placeLine(box, look, area()));
    // More lines waiting: each one stays half as long.
    await wait((look.lineTime * 1000) / (queue.length ? 2 : 1));
    box.classList.add("dc-ov-out");
    await wait(250);
    box.remove();
    void next();
}

