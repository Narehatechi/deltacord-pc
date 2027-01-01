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
const CANDIDATES = 'button[aria-label], [role="button"][aria-label]';
/**
 * Only the button that opens the soundboard. Discord also labels other things with "soundboard", like
 * the small badge on each person's picture in a call; those must never be copied.
 */
// Discord sometimes adds to the name ("Soundboard - New sounds!", "Open Soundboard (Ctrl+...)"), so
// only the start has to match; the badges on people's pictures start differently ("Playing...").
const IS_SOUNDBOARD_BUTTON = /^(?:open |show |toggle )?soundboard\b/i;
/** A call button is small. Anything bigger (a person's tile, a panel) is never the right thing to copy. */
const MAX_SIZE = 96;

const small = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.width <= MAX_SIZE && r.height <= MAX_SIZE;
};

const NOTE = `<path fill="currentColor" d="M20 3a1 1 0 0 0-1.2-1l-10 2A1 1 0 0 0 8 5v10.55A4 4 0 1 0 10 19V9.8l8-1.6v5.35A4 4 0 1 0 20 17V3Z"/>`;

let observer: MutationObserver | undefined;
let scheduled = false;
let active = false;

/** Where the original's picture is drawn, and how big. Some of Discord's icons are animations that draw themselves later. */
function iconOf(from: HTMLElement) {
    const el = from.querySelector<HTMLElement>("svg, canvas") ?? from.querySelector<HTMLElement>("[class*='lottie' i], [class*='icon' i]");
    const r = el?.getBoundingClientRect();
    const size = r && r.width >= 8 && r.width <= 48 ? Math.round(r.width) : 20;
    // The same spot in the copy, found by walking the same children.
    const path: number[] = [];
    for (let n: Element | null = el ?? null; n && n !== from; n = n.parentElement) path.unshift([...n.parentElement?.children ?? []].indexOf(n));
    return { path: el ? path : undefined, size };
}

function makeButton(from: HTMLElement) {
    const icon = iconOf(from);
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
    // A music note in place of the soundboard's picture, the same size. The picture itself is never
    // copied: an animated one copies as an empty box.
    let spot: Element | undefined = copy;
    for (const i of icon.path ?? []) spot = spot?.children[i];
    const note = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    note.setAttribute("viewBox", "0 0 24 24");
    note.setAttribute("width", String(icon.size));
    note.setAttribute("height", String(icon.size));
    note.setAttribute("aria-hidden", "true");
    note.classList.add("jb-note-icon");
    note.innerHTML = NOTE;
    if (spot && spot !== copy) spot.replaceWith(note);
    else target.append(note);
    copy.querySelectorAll("svg:not(.jb-note-icon), canvas").forEach(n => n.remove());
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
    for (const soundboard of document.querySelectorAll<HTMLElement>(CANDIDATES)) {
        // Without any symbols or invisible characters Discord puts in front.
        const label = (soundboard.getAttribute("aria-label") ?? "").normalize("NFKC").replace(/^[^\p{L}]+/u, "");
        if (!IS_SOUNDBOARD_BUTTON.test(label)) continue;
        if (soundboard.closest(`[${MARK}]`) || !small(soundboard)) continue;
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
        // Never copy anything with a photo or video in it, or anything bigger than a button.
        if (!small(item) || item.querySelector("img, video")) continue;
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
