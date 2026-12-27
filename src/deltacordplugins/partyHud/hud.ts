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

import { Member, Party, partyEngine } from "./draw";
import { getLook } from "./look";
import { getLayer } from "./overlay";

export type { Member, Party };

/** The drawing code, for this window. */
export const engine = partyEngine();
export const { newParty, render } = engine;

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
    render(live, list, getLook(), { width: window.innerWidth, height: window.innerHeight }, UserStore.getCurrentUser()?.id);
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
