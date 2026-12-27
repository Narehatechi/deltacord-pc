/*
 * Deltacord for Phoenix
 * Copyright (c) 2026 Narehatechi and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * What the proxy has learned from the gateway: who you are, people's names and avatars, channel and
 * server names, and everyone's voice states. Phoenix has its own copy of all this; this one is only
 * so Deltacord's windows can show names instead of numbers.
 */

import type { GatewayMessage, Hooks } from "./proxy/proxy";

export interface User { id: string; username: string; global_name?: string | null; avatar?: string | null; }
export interface Channel { id: string; name?: string; guild_id?: string; type?: number; recipients?: string[]; }
export interface VoiceState {
    user_id: string;
    channel_id: string | null;
    guild_id?: string | null;
    self_mute?: boolean;
    self_deaf?: boolean;
    mute?: boolean;
    deaf?: boolean;
    nick?: string | null;
    avatar?: string | null;
}

export const state = {
    me: undefined as User | undefined,
    users: new Map<string, User>(),
    channels: new Map<string, Channel>(),
    guilds: new Map<string, { id: string; name: string; }>(),
    nicks: new Map<string, string>(),
    /** By user id (you're only ever in one call at a time, and so is everyone else). */
    voice: new Map<string, VoiceState>(),
    /** Channels Phoenix has opened lately (their messages were fetched). */
    viewed: new Map<string, number>()
};

export const nickKey = (guildId: string, userId: string) => `${guildId}:${userId}`;

export function rememberUser(u: any) {
    if (!u?.id) return;
    const have = state.users.get(u.id);
    state.users.set(u.id, { ...have, id: u.id, username: u.username ?? have?.username ?? "someone", global_name: u.global_name ?? have?.global_name, avatar: u.avatar ?? have?.avatar });
}

function rememberMember(guildId: string | undefined | null, m: any) {
    if (!m) return;
    if (m.user) rememberUser(m.user);
    const id = m.user?.id ?? m.user_id;
    if (guildId && id) {
        if (m.nick) state.nicks.set(nickKey(guildId, id), m.nick);
        else state.nicks.delete(nickKey(guildId, id));
    }
}

function rememberChannel(c: any, guildId?: string) {
    if (!c?.id) return;
    const recipients = c.recipient_ids ?? c.recipients?.map((r: any) => {
        rememberUser(r);
        return r.id;
    });
    state.channels.set(c.id, { id: c.id, name: c.name, guild_id: c.guild_id ?? guildId, type: c.type, recipients });
}

function rememberGuild(g: any) {
    if (!g?.id) return;
    const name = g.name ?? g.properties?.name;
    if (name) state.guilds.set(g.id, { id: g.id, name });
    for (const c of g.channels ?? []) rememberChannel(c, g.id);
    for (const c of g.threads ?? []) rememberChannel(c, g.id);
    for (const m of g.members ?? []) rememberMember(g.id, m);
    for (const v of g.voice_states ?? []) setVoice({ ...v, guild_id: g.id });
}

export function setVoice(v: any) {
    if (!v?.user_id) return;
    if (v.member) rememberMember(v.guild_id, v.member);
    if (!v.channel_id) return void state.voice.delete(v.user_id);
    state.voice.set(v.user_id, {
        user_id: v.user_id,
        channel_id: v.channel_id,
        guild_id: v.guild_id ?? null,
        self_mute: v.self_mute,
        self_deaf: v.self_deaf,
        mute: v.mute,
        deaf: v.deaf,
        avatar: v.member?.avatar ?? null
    });
}

export function nameOf(userId: string, guildId?: string | null) {
    const nick = guildId ? state.nicks.get(nickKey(guildId, userId)) : undefined;
    const u = state.users.get(userId);
    return nick || u?.global_name || u?.username || "someone";
}

export function avatarOf(userId: string, size = 64) {
    const u = state.users.get(userId);
    if (u?.avatar) return `https://cdn.discordapp.com/avatars/${userId}/${u.avatar}.${u.avatar.startsWith("a_") ? "gif" : "png"}?size=${size}`;
    let index = 0;
    try {
        index = Number((BigInt(userId) >> 22n) % 6n);
    } catch {
        // Not a snowflake.
    }
    return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

export function channelLabel(channelId: string) {
    const c = state.channels.get(channelId);
    if (!c) return "a channel";
    if (c.guild_id) {
        const g = state.guilds.get(c.guild_id);
        return `#${c.name ?? "channel"}${g ? ` · ${g.name}` : ""}`;
    }
    if (c.name) return c.name;
    const others = (c.recipients ?? []).filter(id => id !== state.me?.id);
    return others.length ? others.map(id => nameOf(id)).join(", ") : "DMs";
}

/** Keeps [state] up to date from the gateway. */
export const stateHooks: Hooks = {
    dispatch(m: GatewayMessage) {
        const d = m.d;
        switch (m.t) {
            case "READY":
                state.voice.clear();
                if (d.user) {
                    rememberUser(d.user);
                    state.me = state.users.get(d.user.id);
                }
                for (const u of d.users ?? []) rememberUser(u);
                for (const c of d.private_channels ?? []) rememberChannel(c);
                for (const g of d.guilds ?? []) rememberGuild(g);
                // Bots-style READY: members of each guild, if sent.
                for (const list of d.merged_members ?? []) {
                    (list ?? []).forEach((mm: any, i: number) => rememberMember(d.guilds?.[i]?.id, mm));
                }
                break;
            case "READY_SUPPLEMENTAL":
                for (const g of d.guilds ?? []) for (const v of g.voice_states ?? []) setVoice({ ...v, guild_id: g.id });
                (d.merged_members ?? []).forEach((list: any[], i: number) => (list ?? []).forEach(mm => rememberMember(d.guilds?.[i]?.id, mm)));
                break;
            case "GUILD_CREATE":
            case "GUILD_UPDATE":
                rememberGuild(d);
                break;
            case "CHANNEL_CREATE":
            case "CHANNEL_UPDATE":
            case "THREAD_CREATE":
                rememberChannel(d);
                break;
            case "VOICE_STATE_UPDATE":
                setVoice(d);
                break;
            case "CALL_CREATE":
                for (const v of d.voice_states ?? []) setVoice(v);
                break;
            case "GUILD_MEMBER_UPDATE":
            case "GUILD_MEMBER_ADD":
                rememberMember(d.guild_id, d);
                break;
            case "GUILD_MEMBERS_CHUNK":
                for (const mm of d.members ?? []) rememberMember(d.guild_id, mm);
                break;
            case "MESSAGE_CREATE":
            case "MESSAGE_UPDATE":
                if (d.author) rememberUser(d.author);
                if (d.member && d.author) rememberMember(d.guild_id, { ...d.member, user: d.author });
                break;
            case "USER_UPDATE":
                rememberUser(d);
                if (state.me && d.id === state.me.id) state.me = state.users.get(d.id);
                break;
        }
        return undefined;
    },
    wantsRest(call) {
        const m = /\/channels\/(\d+)\/messages$/.exec(call.path);
        if (m && call.method === "GET") state.viewed.set(m[1], Date.now());
        return false;
    }
};
