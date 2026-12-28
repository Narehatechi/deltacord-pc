/*
 * Deltacord for Phoenix
 * Copyright (c) 2026 Narehatechi and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * PartyHUD for Phoenix: the people in your call, read from voice states on the gateway, drawn by the
 * same engine as Deltacord's PartyHUD in Deltacord's own overlay window. It also makes the join/leave
 * lines, keeps the call's chat, and picks which messages pop up over games.
 *
 * Phoenix doesn't tell the gateway who is talking (that's in the voice audio itself), so here
 * nobody's bar shakes when they talk; everything else is the same.
 */

import type { Member } from "../../src/deltacordplugins/partyHud/draw";
import { Media, mediaOf } from "../../src/deltacordplugins/partyHud/media";
import type { GatewayConnection, GatewayMessage, Hooks } from "./proxy/proxy";
import { avatarOf, channelLabel, nameOf, state } from "./state";

export interface Note { avatar?: string; title: string; where?: string; text: string; tag?: string; call?: boolean; media?: Media[]; }

export interface PartyOut {
    /** The party changed (people, mutes). */
    changed(): void;
    say(text: string): void;
    notify(note: Note): void;
}

export interface PartySettings {
    hideSelf: boolean;
    lines: boolean;
    notifications: boolean;
    joinText: string;
    leaveText: string;
}

export function createParty(settings: () => PartySettings, out: PartyOut) {
    const joined = new Map<string, number>();
    const chat: { id: string; author: string; avatar: string; color?: string; text: string; media?: Media[]; }[] = [];
    let chatFor = "";
    let lastPeople = new Set<string>();
    let lastChannel: string | null = null;
    let gateways: GatewayConnection[] = [];

    const myChannel = () => (state.me ? state.voice.get(state.me.id)?.channel_id ?? null : null);

    function members(): Member[] {
        const channel = myChannel();
        if (!channel) return [];
        const list: Member[] = [];
        for (const v of state.voice.values()) {
            if (v.channel_id !== channel) continue;
            if (!joined.has(v.user_id)) joined.set(v.user_id, Date.now());
            list.push({
                id: v.user_id,
                name: nameOf(v.user_id, v.guild_id),
                avatar: avatarOf(v.user_id, 32),
                color: "",
                muted: !!(v.self_mute || v.mute),
                down: !!(v.self_deaf || v.deaf),
                level: 0,
                speaking: false,
                joinedAt: joined.get(v.user_id)!
            });
        }
        return list.sort((a, b) => a.joinedAt - b.joinedAt);
    }

    function checkLines() {
        const channel = myChannel();
        const people = new Set(members().map(m => m.id));
        if (channel !== lastChannel) {
            // You joined, left or moved: no lines for everyone who was already there.
            lastChannel = channel;
            lastPeople = people;
            if (!channel) joined.clear();
            if (channel !== chatFor) {
                chatFor = channel ?? "";
                chat.length = 0;
            }
            out.changed();
            return;
        }
        const s = settings();
        const guildId = channel ? state.channels.get(channel)?.guild_id : undefined;
        if (s.lines) {
            for (const id of people) if (!lastPeople.has(id) && id !== state.me?.id) out.say(s.joinText.replaceAll("{name}", nameOf(id, guildId)));
            for (const id of lastPeople) if (!people.has(id) && id !== state.me?.id) out.say(s.leaveText.replaceAll("{name}", nameOf(id, guildId)));
        }
        for (const id of lastPeople) if (!people.has(id)) joined.delete(id);
        lastPeople = people;
        out.changed();
    }

    function plain(text: string, guildId?: string | null) {
        return (text ?? "")
            .replace(/<@!?(\d+)>/g, (_, id) => `@${nameOf(id, guildId)}`)
            .replace(/<#(\d+)>/g, (_, id) => `#${state.channels.get(id)?.name ?? "channel"}`)
            .replace(/<a?:(\w+):\d+>/g, ":$1:")
            .replace(/^-# /gm, "");
    }

    function describe(m: any) {
        const { media, spoilers, onlyLink } = mediaOf(m);
        let text = onlyLink ? "" : plain(m.content ?? "", m.guild_id);
        if (spoilers) text = `${text}${text ? " " : ""}(${spoilers === 1 ? "a spoiler" : `${spoilers} spoilers`})`;
        if (!text && !media.length && m.attachments?.length) text = "(sent a file)";
        if (!text && !media.length && m.embeds?.length) text = "(sent an embed)";
        if (!text && !media.length && m.sticker_items?.length) text = "(sent a sticker)";
        return text.length > 300 ? text.slice(0, 297) + "..." : text;
    }

    function onMessage(m: any) {
        if (!m?.author) return;
        const me = state.me?.id;
        const call = myChannel();
        const fromCall = !!call && m.channel_id === call;
        if (fromCall) {
            chat.push({ id: m.id, author: nameOf(m.author.id, m.guild_id), avatar: avatarOf(m.author.id, 32), text: describe(m), media: mediaOf(m).media });
            if (chat.length > 30) chat.splice(0, chat.length - 30);
            out.changed();
        }
        if (!settings().notifications || m.author.id === me) return;
        const dm = !m.guild_id;
        const pinged = (m.mentions ?? []).some((u: any) => u.id === me) || m.referenced_message?.author?.id === me;
        // Over games: your call's chat always; otherwise DMs and pings.
        if (!fromCall && !dm && !pinged) return;
        out.notify({
            avatar: avatarOf(m.author.id, 64),
            title: nameOf(m.author.id, m.guild_id),
            where: dm ? undefined : channelLabel(m.channel_id),
            text: describe(m),
            media: mediaOf(m).media,
            tag: fromCall ? "call chat" : pinged && !dm ? "pinged you" : undefined,
            call: fromCall
        });
    }

    const hooks: Hooks = {
        dispatch(msg: GatewayMessage) {
            switch (msg.t) {
                case "READY":
                case "READY_SUPPLEMENTAL":
                case "VOICE_STATE_UPDATE":
                case "CALL_CREATE":
                case "CALL_DELETE":
                    // The state hooks come first, so the voice states are already up to date here.
                    checkLines();
                    break;
                case "MESSAGE_CREATE":
                    onMessage(msg.d);
                    break;
                case "MESSAGE_UPDATE": {
                    // GIFs and link pictures arrive a moment later, in an update.
                    const have = chat.find(c => c.id === msg.d?.id);
                    if (have && msg.d) {
                        if (msg.d.embeds) have.media = mediaOf(msg.d).media;
                        if (typeof msg.d.content === "string") have.text = describe(msg.d);
                        out.changed();
                    }
                    break;
                }
            }
            return undefined;
        },
        sent(msg) {
            // Phoenix leaving or joining a call itself.
            if (msg.op === 4) setTimeout(checkLines, 50);
        },
        connections(list) {
            gateways = list;
        }
    };

    return {
        hooks,
        members,
        callChannel: myChannel,
        call() {
            const channel = myChannel();
            const v = state.me ? state.voice.get(state.me.id) : undefined;
            return {
                channelName: channel ? state.channels.get(channel)?.name || channelLabel(channel) : "",
                muted: !!v?.self_mute,
                deaf: !!v?.self_deaf,
                canMute: false
            };
        },
        chat() {
            const channel = myChannel();
            return { name: channel ? channelLabel(channel) : "", messages: chat };
        },
        /** Leaves the call, the way Discord does when a server moves you out (Phoenix follows along). */
        leave() {
            const v = state.me ? state.voice.get(state.me.id) : undefined;
            const g = gateways.find(c => !c.closed);
            if (!v || !g) return false;
            g.send({ op: 4, d: { guild_id: v.guild_id ?? null, channel_id: null, self_mute: !!v.self_mute, self_deaf: !!v.self_deaf } });
            return true;
        }
    };
}

export type Party = ReturnType<typeof createParty>;
