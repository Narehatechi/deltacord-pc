/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * A Jukebox button right after Discord's soundboard button, wherever Discord shows one: the call
 * controls under a call, and the voice panel above your name. Like on mobile, it's a copy of the
 * soundboard button with a music note, so it looks exactly like its neighbours.
 *
 * It finds the soundboard button by what screen readers call it, which stays the same when Discord
 * renames its styles. If there isn't one (some calls don't have a soundboard), there's simply no button,
 * and the Jukebox still opens with Ctrl+Alt+J.
 */

import { togglePanel } from "./panel";

const MARK = "data-dc-jukebox";
const SOUNDBOARD = 'button[aria-label*="soundboard" i], [role="button"][aria-label*="soundboard" i]';

const NOTE = `<path fill="currentColor" d="M20 3a1 1 0 0 0-1.2-1l-10 2A1 1 0 0 0 8 5v10.55A4 4 0 1 0 10 19V9.8l8-1.6v5.35A4 4 0 1 0 20 17V3Z"/>`;

let observer: MutationObserver | undefined;
let scheduled = false;
let active = false;

function makeButton(from: HTMLElement) {
    const copy = from.cloneNode(true) as HTMLElement;
    copy.setAttribute(MARK, "");
    const target = copy.matches("button, [role='button']") ? copy : copy.querySelector<HTMLElement>("button, [role='button']") ?? copy;
    for (const el of [copy, ...copy.querySelectorAll<HTMLElement>("[id], [aria-describedby], [aria-controls], [aria-expanded]")]) {
        el.removeAttribute("id");
        el.removeAttribute("aria-describedby");
        el.removeAttribute("aria-controls");
        el.removeAttribute("aria-expanded");
    }
    target.setAttribute("aria-label", "Jukebox");
    target.title = "Jukebox";
    // Swap the soundboard's icon for a music note, the same size.
    const svg = copy.querySelector("svg");
    if (svg) {
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.innerHTML = NOTE;
    }
    // Discord's "selected" look, if the soundboard happened to be open when copied.
    for (const el of [copy, ...copy.querySelectorAll<HTMLElement>("[class]")]) {
        for (const cls of [...el.classList]) if (/active|selected|open/i.test(cls)) el.classList.remove(cls);
    }
    copy.addEventListener("click", e => {
        e.preventDefault();
        e.stopPropagation();
        togglePanel();
    }, true);
    return copy;
}

function place() {
    scheduled = false;
    if (!active) return;
    for (const soundboard of document.querySelectorAll<HTMLElement>(SOUNDBOARD)) {
        if (soundboard.closest(`[${MARK}]`)) continue;
        // Discord wraps each call button in boxes of its own (for tooltips and popouts). Climb to the
        // row the buttons sit in (the first box that also holds another button), and copy the soundboard's
        // whole box within that row, so the copy lines up with the others.
        let item: HTMLElement = soundboard;
        while (item.parentElement && item.parentElement !== document.body) {
            const parent: HTMLElement = item.parentElement;
            const others = [...parent.querySelectorAll("button, [role='button']")].some(b => !item.contains(b) && !b.closest(`[${MARK}]`));
            if (others) break;
            item = parent;
        }
        if (item.parentElement?.querySelector(`:scope > [${MARK}]`)) continue;
        item.after(makeButton(item));
    }
}

// Discord changes the page constantly; looking a few times a second is plenty.
const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(place, 300);
};

export function startButton() {
    active = true;
    observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    schedule();
}

export function stopButton() {
    active = false;
    observer?.disconnect();
    observer = undefined;
    document.querySelectorAll(`[${MARK}]`).forEach(n => n.remove());
}

/** Lights the button up while something's playing. */
export function markPlaying(playing: boolean) {
    document.querySelectorAll<HTMLElement>(`[${MARK}]`).forEach(n => n.classList.toggle("jb-button-on", playing));
}
