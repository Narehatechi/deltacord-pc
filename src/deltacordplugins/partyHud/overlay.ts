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

const queue: { text: string; color?: string; }[] = [];
let showing = false;

/** A Deltarune text box at the top: "* Tulip joins the party!", typed out letter by letter. */
export function say(text: string, color?: string) {
    queue.push({ text, color });
    if (!showing) void next();
}

async function next() {
    const line = queue.shift();
    if (!line) {
        showing = false;
        return;
    }
    showing = true;
    const box = document.createElement("div");
    box.className = "dc-ov-say";
    if (line.color) box.style.setProperty("--dc-say-color", line.color);
    const shown = document.createElement("span");
    const rest = document.createElement("span");
    rest.className = "dc-ov-rest";
    rest.textContent = line.text;
    box.append(shown, rest);
    getLayer().append(box);

    const chars = [...line.text];
    for (let i = 1; i <= chars.length; i++) {
        shown.textContent = chars.slice(0, i).join("");
        rest.textContent = chars.slice(i).join("");
        await wait(28);
    }
    // Longer lines stay a little longer; more lines waiting, a little shorter.
    await wait(Math.min(4500, 1600 + chars.length * 40) / (queue.length ? 2 : 1));
    box.classList.add("dc-ov-out");
    await wait(250);
    box.remove();
    void next();
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
