/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The party HUD: everyone in your voice call as a Deltarune party panel, with an HP bar that fills
 * with how loud they're talking. Muted people's bars go grey; deafened people are DOWN.
 */

import { ChannelStore, GuildMemberStore, SelectedChannelStore, SpeakingStore, UserStore, VoiceStateStore } from "@webpack/common";

import { getLayer } from "./overlay";
import { settings } from "./settings";

/** Kris, Susie, Ralsei, Noelle, then more. Each person keeps one colour while they're in the call. */
const COLORS = ["#00e8ff", "#ff7af0", "#9dff5c", "#ffff3c", "#ff9a3c", "#b48cff", "#ff5c5c", "#5c8bff"];

export interface Member {
    id: string;
    name: string;
    avatar: string;
    color: string;
    muted: boolean;
    down: boolean;
    level: number;
    speaking: boolean;
}

const colorOf = new Map<string, string>();
const shown = new Map<string, number>();

/** Your current voice call's channel, if you're in one. */
export const callChannel = () => SelectedChannelStore.getVoiceChannelId() ?? undefined;

export function nameOf(userId: string, guildId?: string | null) {
    const user = UserStore.getUser(userId);
    const nick = guildId ? GuildMemberStore.getNick(guildId, userId) : undefined;
    const name = nick || user?.globalName || user?.username || "???";
    return settings.store.capitals ? name.toUpperCase() : name;
}

/** Everyone in the call, in the order they joined, you first. */
export function members(): Member[] {
    const channelId = callChannel();
    if (!channelId) return [];
    const guildId = ChannelStore.getChannel(channelId)?.guild_id;
    const me = UserStore.getCurrentUser()?.id;
    const states = Object.values(VoiceStateStore.getVoiceStatesForChannel(channelId) ?? {})
        .sort((a, b) => (a.userId === me ? -1 : b.userId === me ? 1 : (a.connectedAt ?? 0) - (b.connectedAt ?? 0)));

    return states.map(s => {
        if (!colorOf.has(s.userId)) colorOf.set(s.userId, COLORS[colorOf.size % COLORS.length]);
        const user = UserStore.getUser(s.userId);
        const speaking = SpeakingStore.isSpeaking(s.userId);
        // Discord's own loudness, in dB: about -60 is silence, 0 is as loud as it gets.
        const db = SpeakingStore.getVoiceVolume?.(s.userId);
        const loud = typeof db === "number" && Number.isFinite(db) ? Math.min(1, Math.max(0, (db + 60) / 48)) : speaking ? 0.8 : 0;
        return {
            id: s.userId,
            name: nameOf(s.userId, guildId),
            avatar: user?.getAvatarURL?.(guildId ?? undefined, 64, false) ?? "",
            color: colorOf.get(s.userId)!,
            muted: s.selfMute || s.mute || s.suppress,
            down: s.selfDeaf || s.deaf,
            level: speaking ? Math.max(loud, 0.35) : loud * 0.5,
            speaking
        };
    });
}

let box: HTMLDivElement | undefined;
let timer: ReturnType<typeof setInterval> | undefined;

function panel(m: Member) {
    const el = document.createElement("div");
    el.className = "dc-party-member";
    el.dataset.id = m.id;
    el.innerHTML = `
        <img class="dc-party-avatar" alt="">
        <div class="dc-party-info">
            <div class="dc-party-name"></div>
            <div class="dc-party-hp"><span class="dc-party-hp-label">HP</span><div class="dc-party-bar"><div class="dc-party-fill"></div></div></div>
            <div class="dc-party-state"></div>
        </div>`;
    return el;
}

function draw() {
    const list = members();
    if (!list.length) {
        box?.remove();
        box = undefined;
        return;
    }
    if (!box || !box.isConnected) {
        box = document.createElement("div");
        box.className = "dc-party";
        getLayer().append(box);
    }
    box.dataset.place = settings.store.place;

    const max = settings.store.maxShown;
    const visible = list.slice(0, max);
    const keep = new Set(visible.map(m => m.id));
    for (const el of [...box.querySelectorAll<HTMLElement>(".dc-party-member")]) if (!keep.has(el.dataset.id!)) el.remove();

    let before: Element | null = box.firstElementChild;
    for (const m of visible) {
        let el = box.querySelector<HTMLElement>(`.dc-party-member[data-id="${m.id}"]`);
        if (!el) el = panel(m);
        if (el !== before) box.insertBefore(el, before);
        before = el.nextElementSibling;

        const img = el.querySelector<HTMLImageElement>(".dc-party-avatar")!;
        if (img.src !== m.avatar && m.avatar) img.src = m.avatar;
        el.querySelector(".dc-party-name")!.textContent = m.name;
        el.style.setProperty("--dc-party-color", m.color);
        el.classList.toggle("dc-party-speaking", m.speaking && !m.muted);
        el.classList.toggle("dc-party-muted", m.muted && !m.down);
        el.classList.toggle("dc-party-down", m.down);

        // The bar jumps up when they talk and drains down slowly, like an HP bar taking a hit in reverse.
        const prev = shown.get(m.id) ?? 0;
        const now = m.muted || m.down ? 0 : Math.max(m.level, prev * 0.88);
        shown.set(m.id, now);
        el.querySelector<HTMLElement>(".dc-party-fill")!.style.width = `${Math.round(now * 100)}%`;
        el.querySelector(".dc-party-state")!.textContent = m.down ? "DOWN" : m.muted ? "MUTED" : "";
    }

    let more = box.querySelector<HTMLElement>(".dc-party-more");
    if (list.length > max) {
        if (!more) {
            more = document.createElement("div");
            more.className = "dc-party-more";
        }
        more.textContent = `+${list.length - max}`;
        box.append(more);
    } else {
        more?.remove();
    }
}

export function startHud() {
    stopHud();
    timer = setInterval(draw, 70);
    draw();
}

export function stopHud() {
    clearInterval(timer);
    timer = undefined;
    box?.remove();
    box = undefined;
    shown.clear();
}
