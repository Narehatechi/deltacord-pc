/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * People: old names and pictures, and who left.
 *
 * Deltalogger remembers what each person's username, display name, server nicknames and avatars were
 * the last time it saw them. When one changes it logs the old and the new (and saves the old avatar,
 * which Discord stops showing). Changes made while Discord was closed are noticed when it starts again.
 * It also logs people leaving your servers and group DMs, friends you're no longer friends with, and
 * servers you're no longer in.
 */

import * as DataStore from "@api/DataStore";
import { ChannelStore, GuildStore, RelationshipStore, UserStore } from "@webpack/common";

import { settings } from "./settings";
import { addEntry, LeaveInfo, Native, personSnapshot, ProfileChange } from "./store";

const KEY = "Deltalogger_people";
const MAX_PEOPLE = 20_000;

interface Known {
    /** Username, display name, avatar hash. */
    u?: string;
    d?: string | null;
    a?: string | null;
    /** Per server: nickname and server avatar hash. */
    n?: Record<string, string | null>;
    ga?: Record<string, string | null>;
}

/** What a user or member looks like in Discord's messages (snake_case) or stores (camelCase). */
export interface SeenUser {
    id: string;
    username?: string;
    global_name?: string | null;
    globalName?: string | null;
    avatar?: string | null;
    bot?: boolean;
}

let people: Record<string, Known> = {};
let loaded = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

const ids = (list: string) => new Set(list.split(/[\s,]+/).filter(Boolean));
const ignored = (userId: string, guildId?: string) =>
    ids(settings.store.ignoreUsers).has(userId) || (!!guildId && ids(settings.store.ignoreGuilds).has(guildId));

function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void DataStore.set(KEY, people), 3000);
}

export async function loadPeople() {
    const saved = await DataStore.get<Record<string, Known>>(KEY);
    people = saved && typeof saved === "object" ? saved : {};
    loaded = true;
}

export function unloadPeople() {
    if (saveTimer) {
        clearTimeout(saveTimer);
        void DataStore.set(KEY, people);
    }
}

const isFriend = (id: string) => RelationshipStore.isFriend(id);

function tracked(userId: string) {
    const mode = settings.store.logProfiles;
    if (mode === "off" || !loaded || userId === UserStore.getCurrentUser()?.id) return false;
    return mode === "everyone" || isFriend(userId);
}

const nameOf = (id: string, fallback?: SeenUser) => {
    const u = UserStore.getUser(id);
    return u?.globalName || u?.username || fallback?.global_name || fallback?.globalName || fallback?.username || "Someone";
};

const avatarUrl = (userId: string, hash: string, guildId?: string) => guildId
    ? `https://cdn.discordapp.com/guilds/${guildId}/users/${userId}/avatars/${hash}.${hash.startsWith("a_") ? "gif" : "png"}?size=128`
    : `https://cdn.discordapp.com/avatars/${userId}/${hash}.${hash.startsWith("a_") ? "gif" : "png"}?size=128`;

function logChange(userId: string, change: Omit<ProfileChange, "userId" | "userName">, guildId?: string, user?: SeenUser) {
    if (ignored(userId, guildId)) return;
    const userName = nameOf(userId, user);
    const full: ProfileChange = { userId, userName, ...change };
    // The old avatar disappears from Discord soon, so it's saved now.
    if ((change.what === "avatar" || change.what === "server avatar") && change.before && Native) {
        const key = `${userId}-a${Date.now()}`;
        full.key = key;
        void Native.cacheMedia(change.before, key).then(() => Native.keepMedia([key])).catch(() => { });
    }
    addEntry("profile", personSnapshot(userId, userName, { guildId }), {
        change: full,
        channelName: "",
        guildName: guildId ? GuildStore.getGuild(guildId)?.name ?? "a server" : "Profile"
    });
}

/** Looks at someone and logs whatever changed since last time. [user] fields that are missing are skipped. */
export function seeUser(user: SeenUser | undefined, member?: { guildId: string; nick?: string | null; avatar?: string | null; }) {
    if (!user?.id || user.bot || !tracked(user.id)) return;
    const known = people[user.id];
    const display = user.global_name !== undefined ? user.global_name : user.globalName;
    if (!known) {
        if (Object.keys(people).length >= MAX_PEOPLE) return;
        people[user.id] = { u: user.username, d: display, a: user.avatar };
        if (member) {
            people[user.id].n = { [member.guildId]: member.nick ?? null };
            people[user.id].ga = { [member.guildId]: member.avatar ?? null };
        }
        saveSoon();
        return;
    }

    if (user.username !== undefined && known.u !== undefined && user.username !== known.u) {
        logChange(user.id, { what: "username", before: known.u, after: user.username }, undefined, user);
    }
    if (display !== undefined && known.d !== undefined && (display ?? "") !== (known.d ?? "")) {
        logChange(user.id, { what: "display name", before: known.d ?? "(none)", after: display ?? "(none)" }, undefined, user);
    }
    if (user.avatar !== undefined && known.a !== undefined && user.avatar !== known.a) {
        logChange(user.id, {
            what: "avatar",
            before: known.a ? avatarUrl(user.id, known.a) : "",
            after: user.avatar ? avatarUrl(user.id, user.avatar) : ""
        }, undefined, user);
    }
    if (user.username !== undefined) known.u = user.username;
    if (display !== undefined) known.d = display;
    if (user.avatar !== undefined) known.a = user.avatar;

    if (member) {
        const g = member.guildId;
        known.n ??= {};
        known.ga ??= {};
        if (member.nick !== undefined) {
            if (g in known.n && (known.n[g] ?? "") !== (member.nick ?? "")) {
                logChange(user.id, { what: "server nickname", before: known.n[g] ?? "(none)", after: member.nick ?? "(none)" }, g, user);
                    }
            known.n[g] = member.nick ?? null;
        }
        if (member.avatar !== undefined) {
            if (g in known.ga && known.ga[g] !== member.avatar) {
                logChange(user.id, {
                    what: "server avatar",
                    before: known.ga[g] ? avatarUrl(user.id, known.ga[g]!, g) : "",
                    after: member.avatar ? avatarUrl(user.id, member.avatar, g) : ""
                }, g, user);
                    }
            known.ga[g] = member.avatar ?? null;
        }
    }
    saveSoon();
}

/** On start: checks everyone already known (friends at least) for changes made while Discord was closed. */
export function sweep() {
    if (settings.store.logProfiles === "off") return;
    for (const id of RelationshipStore.getFriendIDs()) {
        const u = UserStore.getUser(id);
        if (u) seeUser({ id, username: u.username, globalName: u.globalName ?? null, avatar: u.avatar ?? null, bot: u.bot });
    }
}

// ---- Leaving ----

function leavesWanted(userId: string | undefined, guildId?: string) {
    const mode = settings.store.logLeaves;
    if (mode === "off") return false;
    if (userId && ignored(userId, guildId)) return false;
    if (mode === "everyone") return true;
    return !userId || isFriend(userId);
}

function logLeave(left: LeaveInfo, place: { guildId?: string; channelId?: string; }) {
    addEntry("left", personSnapshot(left.userId ?? "0", left.userName, place), {
        left,
        channelName: place.channelId && !place.guildId ? left.where : "",
        guildName: place.guildId ? left.where : "Direct Messages"
    });
}

export function memberLeft(guildId: string, user: SeenUser | undefined) {
    if (!user?.id || user.id === UserStore.getCurrentUser()?.id || !leavesWanted(user.id, guildId)) return;
    const where = GuildStore.getGuild(guildId)?.name ?? "a server";
    logLeave({ userId: user.id, userName: nameOf(user.id, user), where, how: "left-server" }, { guildId });
}

export function recipientLeft(channelId: string, user: SeenUser | undefined) {
    if (!user?.id || user.id === UserStore.getCurrentUser()?.id) return;
    if (settings.store.logLeaves === "off" || ignored(user.id)) return;
    const ch = ChannelStore.getChannel(channelId);
    const where = ch?.name || "a group DM";
    logLeave({ userId: user.id, userName: nameOf(user.id, user), where, how: "left-group" }, { channelId });
}

export function friendGone(userId: string) {
    if (settings.store.logLeaves === "off" || ignored(userId)) return;
    logLeave({ userId, userName: nameOf(userId), where: "your friends list", how: "unfriended" }, {});
}

/** Server names, read just before Discord forgets a server. */
const guildNames = new Map<string, string>();
export const rememberGuild = (guildId: string) => {
    const name = GuildStore.getGuild(guildId)?.name;
    if (name) guildNames.set(guildId, name);
};

export function guildGone(guildId: string) {
    if (settings.store.logLeaves === "off" || ignored("0", guildId)) return;
    const where = guildNames.get(guildId) ?? "a server";
    const me = UserStore.getCurrentUser();
    logLeave({ userId: me?.id, userName: "You", where, how: "you-left-server" }, { guildId });
}
