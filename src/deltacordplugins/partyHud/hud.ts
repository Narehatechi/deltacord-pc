/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The party HUD: everyone in your voice call as a Deltarune party panel, with an HP bar that fills
 * with how loud they're talking. Muted people's bars go grey; deafened people are DOWN. How it all
 * looks comes from the saved look (look.ts); the editor draws its preview with the same code.
 */

import { ChannelStore, GuildMemberStore, SelectedChannelStore, SpeakingStore, UserStore, VoiceStateStore } from "@webpack/common";

import { DRAIN, getLook, Look, withOpacity } from "./look";
import { getLayer } from "./overlay";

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

/** Your current voice call's channel, if you're in one. */
export const callChannel = () => SelectedChannelStore.getVoiceChannelId() ?? undefined;

export function nameOf(userId: string, guildId?: string | null) {
    const user = UserStore.getUser(userId);
    const nick = guildId ? GuildMemberStore.getNick(guildId, userId) : undefined;
    const name = nick || user?.globalName || user?.username || "???";
    return getLook().capitals ? name.toUpperCase() : name;
}

/** Everyone in the call. */
export function members(): Member[] {
    const channelId = callChannel();
    if (!channelId) return [];
    const guildId = ChannelStore.getChannel(channelId)?.guild_id;
    return Object.values(VoiceStateStore.getVoiceStatesForChannel(channelId) ?? {}).map(s => {
        const user = UserStore.getUser(s.userId);
        const speaking = SpeakingStore.isSpeaking(s.userId);
        // Discord's own loudness, in dB: about -60 is silence, 0 is as loud as it gets.
        const db = SpeakingStore.getVoiceVolume?.(s.userId);
        const loud = typeof db === "number" && Number.isFinite(db) ? Math.min(1, Math.max(0, (db + 60) / 48)) : speaking ? 0.8 : 0;
        return {
            id: s.userId,
            name: nameOf(s.userId, guildId),
            avatar: user?.getAvatarURL?.(guildId ?? undefined, 128, false) ?? "",
            color: "",
            roleColor: guildId ? GuildMemberStore.getMember(guildId, s.userId)?.colorString ?? undefined : undefined,
            muted: s.selfMute || s.mute || s.suppress,
            down: s.selfDeaf || s.deaf,
            level: speaking ? Math.max(loud, 0.35) : loud * 0.5,
            speaking,
            joinedAt: s.connectedAt ?? 0
        };
    });
}

/** A drawn party: its box, and what it remembers between frames. */
export interface Party {
    box: HTMLDivElement;
    shown: Map<string, number>;
    lastTalk: Map<string, number>;
    colors: Map<string, string>;
}

export function newParty(): Party {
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

function sorted(list: Member[], look: Look, party: Party) {
    const me = UserStore.getCurrentUser?.()?.id;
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
export function render(party: Party, list: Member[], look: Look, area: { width: number; height: number; }) {
    const { box } = party;
    style(box, look);
    const now = Date.now();
    const people = sorted(list, look, party).slice(0, look.maxShown);
    const keep = new Set(people.map(m => m.id));
    for (const el of [...box.querySelectorAll<HTMLElement>(".dc-party-member")]) if (!keep.has(el.dataset.id ?? "")) el.remove();

    let before: Element | null = box.firstElementChild;
    for (const m of people) {
        let el = box.querySelector<HTMLElement>(`.dc-party-member[data-id="${m.id}"]`);
        if (!el) {
            el = panel();
            el.dataset.id = m.id;
        }
        if (el !== before) box.insertBefore(el, before);
        before = el.nextElementSibling;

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
    const extra = list.length - (look.hideSelf ? 1 : 0) - people.length;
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
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    const e = look.edge;
    let left: number;
    let top: number;
    switch (look.place) {
        case "top": left = (area.width - w) / 2; top = e; break;
        case "left": left = e; top = (area.height - h) / 2; break;
        case "right": left = area.width - w - e; top = (area.height - h) / 2; break;
        case "free": left = (area.width * look.x) / 100 - w / 2; top = (area.height * look.y) / 100 - h / 2; break;
        default: left = (area.width - w) / 2; top = area.height - h - e;
    }
    box.style.left = `${Math.round(Math.max(0, Math.min(area.width - w, left)))}px`;
    box.style.top = `${Math.round(Math.max(0, Math.min(area.height - h, top)))}px`;
}

let live: Party | undefined;
let timer: ReturnType<typeof setInterval> | undefined;

function drawLive() {
    const list = members();
    if (!list.length) {
        live?.box.remove();
        return;
    }
    live ??= newParty();
    if (!live.box.isConnected) getLayer().append(live.box);
    render(live, list, getLook(), { width: window.innerWidth, height: window.innerHeight });
}

export function startHud() {
    stopHud();
    timer = setInterval(drawLive, 70);
    drawLive();
}

export function stopHud() {
    clearInterval(timer);
    timer = undefined;
    live?.box.remove();
    live = undefined;
}
