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
import { getLook, Look, SPEED } from "./look";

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

/** Draws one line box with the look, into [into] (the overlay, or the editor's preview). */
export function lineBox(look: Look) {
    const box = document.createElement("div");
    box.className = "dc-ov-say";
    box.style.setProperty("--say-size", `${look.lineSize}px`);
    box.style.setProperty("--say-color", look.lineColor);
    box.style.setProperty("--say-bg", look.lineBg);
    box.style.setProperty("--say-border", look.lineBorder);
    box.style.setProperty("--say-border-width", `${Math.max(2, look.lineSize / 8)}px`);
    box.style.setProperty("--say-pad", `${look.lineSize / 2}px`);
    return box;
}

/** Puts a line box at the top, middle or bottom, on whole pixels. */
export function placeLine(box: HTMLElement, look: Look, area: { width: number; height: number; }) {
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    const top = look.linePlace === "center" ? (area.height - h) / 2 : look.linePlace === "bottom" ? area.height - h - area.height * 0.25 : 24;
    box.style.left = `${Math.round((area.width - w) / 2)}px`;
    box.style.top = `${Math.round(top)}px`;
}

/** Types [text] into [box]. */
export async function typeInto(box: HTMLElement, text: string, look: Look, onFrame?: () => void) {
    const shown = document.createElement("span");
    const rest = document.createElement("span");
    rest.className = "dc-ov-rest";
    rest.textContent = text;
    box.replaceChildren(shown, rest);
    onFrame?.();
    const chars = [...text];
    const ms = SPEED[look.lineSpeed];
    if (!ms) {
        shown.textContent = text;
        rest.textContent = "";
        return;
    }
    for (let i = 1; i <= chars.length; i++) {
        shown.textContent = chars.slice(0, i).join("");
        rest.textContent = chars.slice(i).join("");
        await wait(ms);
    }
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

export const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
