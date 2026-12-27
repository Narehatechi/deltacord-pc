/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Drawing the party and the join/leave lines, as one function that needs nothing from outside it.
 * Discord's window, the editor's preview and Deltacord's own overlay window (a separate page, which
 * gets this function's own source) all draw with it, so they always look the same.
 */

import type { Look } from "./lookData";

export interface Member {
    id: string;
    name: string;
    avatar: string;
    /** Their colour, or "" to use the next one from the palette. */
    color: string;
    roleColor?: string;
    muted: boolean;
    down: boolean;
    level: number;
    speaking: boolean;
    joinedAt: number;
}

export type Area = { width: number; height: number; };

// The overlay window gets this function's source, so it must not use anything from outside it.
export function partyEngine() {
    interface Party {
        box: HTMLDivElement;
        shown: Map<string, number>;
        lastTalk: Map<string, number>;
        colors: Map<string, string>;
    }

    function newParty(): Party {
        const box = document.createElement("div");
        box.className = "dc-party";
        return { box, shown: new Map(), lastTalk: new Map(), colors: new Map() };
    }

    function colorFor(party: Party, look: Look, m: Member) {
        if (look.people[m.id]) return look.people[m.id];
        if (m.color) return m.color;
        if (!party.colors.has(m.id)) party.colors.set(m.id, look.palette[party.colors.size % look.palette.length]);
        return party.colors.get(m.id)!;
    }

    function sorted(list: Member[], look: Look, party: Party, me: string | undefined) {
        const people = look.hideSelf ? list.filter(m => m.id !== me) : [...list];
        const byJoin = (a: Member, b: Member) => a.joinedAt - b.joinedAt;
        switch (look.order) {
            case "you-first": return people.sort((a, b) => (a.id === me ? -1 : b.id === me ? 1 : byJoin(a, b)));
            case "talking": return people.sort((a, b) => (party.lastTalk.get(b.id) ?? 0) - (party.lastTalk.get(a.id) ?? 0) || byJoin(a, b));
            case "name": return people.sort((a, b) => a.name.localeCompare(b.name));
            default: return people.sort(byJoin);
        }
    }

    function panel() {
        const el = document.createElement("div");
        el.className = "dc-party-member";
        el.innerHTML = `
            <img class="dc-party-avatar" alt="">
            <div class="dc-party-info">
                <div class="dc-party-name"></div>
                <div class="dc-party-hp"><span class="dc-party-hp-label"></span><div class="dc-party-bar"><div class="dc-party-fill"></div></div><span class="dc-party-state"></span></div>
            </div>`;
        return el;
    }

    /** The look as CSS settings on the party's box. */
    function style(box: HTMLElement, look: Look) {
        const s = box.style;
        s.setProperty("--p-width", look.width ? `${look.width}px` : "auto");
        s.setProperty("--p-pad", `${look.padding}px`);
        s.setProperty("--p-border", `${look.border}px`);
        s.setProperty("--p-bg", withOpacity(look.panelColor, look.panelOpacity));
        s.setProperty("--p-border-color", look.borderColor);
        s.setProperty("--p-gap", `${look.gap}px`);
        s.setProperty("--p-avatar", `${look.avatar}px`);
        s.setProperty("--p-text", `${look.textSize}px`);
        s.setProperty("--p-bar", `${look.barHeight}px`);
        s.setProperty("--p-bar-back", look.barBack);
        s.setProperty("--p-label", look.labelColor);
        s.setProperty("--p-muted", look.mutedColor);
        s.setProperty("--p-down", look.downColor);
        s.setProperty("--p-lift", `${look.textSize / 4}px`);
        box.style.transformOrigin = "0 0";
        box.style.transform = look.scale && look.scale !== 1 ? `scale(${look.scale})` : "";
        box.style.setProperty("--p-bar-width", `${look.barWidth ?? 64}px`);
        box.dataset.row = look.rowStyle ?? "stacked";
        box.dataset.bar = look.barStyle ?? "solid";
        box.dataset.place = look.place;
        box.dataset.dir = look.place === "left" || look.place === "right" ? "column" : look.direction;
        box.dataset.talk = look.talkEffect;
        box.dataset.shape = look.avatarShape;
        box.dataset.font = look.font;
        box.classList.toggle("dc-party-no-avatar", !look.avatar);
        box.classList.toggle("dc-party-no-avatar-border", !look.avatarBorder);
        box.classList.toggle("dc-party-no-hp", !look.showHp);
        box.classList.toggle("dc-party-grey", look.greyMuted);
    }

    /** Draws [list] into the party's box with [look]. [area] is the space it's placed in (the screen, or the editor's preview). */
    function render(party: Party, list: Member[], look: Look, area: { width: number; height: number; }, me?: string) {
        const { box } = party;
        style(box, look);
        const now = Date.now();
        const people = sorted(list, look, party, me).slice(0, look.maxShown);
        const keep = new Set(people.map(m => m.id));
        // People who left slide out first, then go.
        for (const el of [...box.querySelectorAll<HTMLElement>(".dc-party-member")]) {
            if (keep.has(el.dataset.id ?? "")) {
                el.classList.remove("dc-party-leaving");
                continue;
            }
            if (el.classList.contains("dc-party-leaving")) continue;
            el.classList.add("dc-party-leaving");
            setTimeout(() => {
                if (el.classList.contains("dc-party-leaving")) el.remove();
            }, 260);
        }
        // The next panel that's staying (moving a panel restarts its animation, so only real changes move one).
        const live = (n: Element | null) => {
            while (n && (n.classList.contains("dc-party-leaving") || n.classList.contains("dc-party-more"))) n = n.nextElementSibling;
            return n;
        };

        let before: Element | null = live(box.firstElementChild);
        for (const m of people) {
            let el = box.querySelector<HTMLElement>(`.dc-party-member[data-id="${m.id}"]`);
            if (!el) {
                el = panel();
                el.dataset.id = m.id;
            }
            if (el !== before) box.insertBefore(el, before);
            before = live(el.nextElementSibling);

            const color = colorFor(party, look, m);
            const nameColor = look.nameColor === "white" ? "#ffffff" : look.nameColor === "role" && m.roleColor ? m.roleColor : color;
            const img = el.querySelector<HTMLImageElement>(".dc-party-avatar")!;
            if (m.avatar && img.getAttribute("src") !== m.avatar) img.src = m.avatar;
            el.querySelector(".dc-party-name")!.textContent = m.name;
            el.querySelector(".dc-party-hp-label")!.textContent = look.hpLabel;
            el.style.setProperty("--dc-party-color", color);
            el.style.setProperty("--dc-party-name", nameColor);

            const talking = m.speaking && !m.muted && !m.down;
            if (talking) party.lastTalk.set(m.id, now);
            el.classList.toggle("dc-party-speaking", talking);
            el.classList.toggle("dc-party-muted", m.muted && !m.down);
            el.classList.toggle("dc-party-down", m.down);
            const quietFor = (now - (party.lastTalk.get(m.id) ?? 0)) / 1000;
            el.style.opacity = look.idleFade > 0 && !talking && quietFor > look.idleFade ? String(look.idleOpacity / 100) : "";

            // The bar jumps up when they talk and drains down after.
            const target = m.muted || m.down ? 0 : look.barMode === "talking" ? (talking ? 1 : 0) : m.level;
            const prev = party.shown.get(m.id) ?? 0;
            const value = Math.max(target, prev * DRAIN[look.drain]);
            party.shown.set(m.id, value);
            el.querySelector<HTMLElement>(".dc-party-fill")!.style.width = `${Math.round(value * 100)}%`;
            el.querySelector(".dc-party-state")!.textContent = m.down ? look.downText : m.muted ? look.mutedText : "";
        }

        let more = box.querySelector<HTMLElement>(".dc-party-more");
        const extra = list.length - (look.hideSelf && list.some(m => m.id === me) ? 1 : 0) - people.length;
        if (extra > 0) {
            if (!more) {
                more = document.createElement("div");
                more.className = "dc-party-more";
            }
            more.textContent = `+${extra}`;
            box.append(more);
        } else {
            more?.remove();
        }

        place(box, look, area);
    }

    /** Puts the party where the look says, on whole pixels so nothing is drawn between two pixels. */
    function place(box: HTMLElement, look: Look, area: { width: number; height: number; }) {
        const scale = look.scale || 1;
        const w = box.offsetWidth * scale;
        const h = box.offsetHeight * scale;
        const e = look.edge;
        let left: number;
        let top: number;
        switch (look.place) {
            case "top": left = (area.width - w) / 2; top = e; break;
            case "top-left": left = e; top = e; break;
            case "top-right": left = area.width - w - e; top = e; break;
            case "bottom-left": left = e; top = area.height - h - e; break;
            case "bottom-right": left = area.width - w - e; top = area.height - h - e; break;
            case "left": left = e; top = (area.height - h) / 2; break;
            case "right": left = area.width - w - e; top = (area.height - h) / 2; break;
            case "free": left = (area.width * look.x) / 100 - w / 2; top = (area.height * look.y) / 100 - h / 2; break;
            default: left = (area.width - w) / 2; top = area.height - h - e;
        }
        box.style.left = `${Math.round(Math.max(0, Math.min(area.width - w, left)))}px`;
        box.style.top = `${Math.round(Math.max(0, Math.min(area.height - h, top)))}px`;
    }

    /** Draws one line box with the look, into [into] (the overlay, or the editor's preview). */
    function lineBox(look: Look) {
        const box = document.createElement("div");
        box.className = "dc-ov-say";
        box.style.setProperty("--say-size", `${look.lineSize}px`);
        box.style.setProperty("--say-color", look.lineColor);
        box.style.setProperty("--say-bg", look.lineBg);
        box.style.setProperty("--say-border", look.lineBorder);
        box.style.setProperty("--say-border-width", `${Math.max(2, look.lineSize / 8)}px`);
        box.style.setProperty("--say-pad", `${look.lineSize / 2}px`);
        box.style.transformOrigin = "0 0";
        if (look.scale && look.scale !== 1) box.style.transform = `scale(${look.scale})`;
        return box;
    }

    /** Puts a line box at the top, middle or bottom, on whole pixels. */
    function placeLine(box: HTMLElement, look: Look, area: { width: number; height: number; }) {
        const scale = look.scale || 1;
        box.style.maxWidth = `${Math.floor(area.width / scale - 32)}px`;
        const w = box.offsetWidth * scale;
        const h = box.offsetHeight * scale;
        const top = look.linePlace === "center" ? (area.height - h) / 2 : look.linePlace === "bottom" ? area.height - h - area.height * 0.25 : 24;
        box.style.left = `${Math.round((area.width - w) / 2)}px`;
        box.style.top = `${Math.round(top)}px`;
    }

    /** Types [text] into [box]. */
    async function typeInto(box: HTMLElement, text: string, look: Look, onFrame?: () => void) {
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
            // Measured again each letter: the font may finish loading partway.
            onFrame?.();
            await wait(ms);
        }
    }

    /** A colour and how see-through it is (0 to 100), as CSS. */
    function withOpacity(hex: string, opacity: number) {
        const m = /^#?([0-9a-f]{6})$/i.exec(hex);
        if (!m) return hex;
        const n = parseInt(m[1], 16);
        return `rgb(${n >> 16} ${(n >> 8) & 255} ${n & 255} / ${Math.max(0, Math.min(100, opacity))}%)`;
    }

    /** How fast the bar drains each frame. */
    const DRAIN = { slow: 0.94, normal: 0.88, fast: 0.75 };

    /** Milliseconds per letter in the join/leave lines. */
    const SPEED = { slow: 55, normal: 28, fast: 12, instant: 0 };

    const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

    return { newParty, render, lineBox, placeLine, typeInto, withOpacity, wait };
}

export type PartyEngine = ReturnType<typeof partyEngine>;
export type Party = ReturnType<PartyEngine["newParty"]>;
