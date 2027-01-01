/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { PluginNative } from "@utils/types";
import { Message } from "@vencord/discord-types";
import { ChannelStore, GuildMemberStore, GuildStore, SnowflakeUtils, UserStore } from "@webpack/common";

import { settings } from "./settings";

export const Native = VencordNative.pluginHelpers.Deltalogger as PluginNative<typeof import("./native")>;

/** A message as Discord sends it over the wire (snake_case). */
export interface RawMessage {
    id: string;
    channel_id: string;
    guild_id?: string;
    content?: string;
    author?: { id: string; username: string; global_name?: string | null; bot?: boolean; };
    attachments?: { filename: string; url: string; content_type?: string; }[];
    sticker_items?: { name: string; }[];
    embeds?: { title?: string; description?: string; url?: string; }[];
    mentions?: { id: string; }[];
    mention_everyone?: boolean;
    mention_roles?: string[];
    message_reference?: { message_id?: string; };
    referenced_message?: RawMessage | null;
}

export interface Attachment {
    name: string;
    url: string;
    image: boolean;
    /** Name of the saved copy, for pictures. */
    key?: string;
}

export interface Snapshot {
    id: string;
    channelId: string;
    guildId?: string;
    authorId: string;
    authorName: string;
    bot: boolean;
    content: string;
    attachments: Attachment[];
    stickers: string[];
    embed?: string;
    replyTo?: { author: string; content: string; };
    mentionsMe: boolean;
}

export type EntryKind = "deleted" | "edited" | "reaction" | "profile" | "left";

/** A reaction someone took back. */
export interface ReactionInfo {
    emoji: string;
    /** For custom emoji: its picture. */
    emojiUrl?: string;
    userId: string;
    userName: string;
}

/** A change to someone's name or picture. */
export interface ProfileChange {
    userId: string;
    userName: string;
    what: "username" | "display name" | "server nickname" | "avatar" | "server avatar";
    before: string;
    after: string;
    /** For avatars: the saved copy of the old one. */
    key?: string;
}

/** Someone leaving: a server, a group DM, your friends list. Or you no longer being in a server. */
export interface LeaveInfo {
    userId?: string;
    userName: string;
    where: string;
    how: "left-server" | "left-group" | "unfriended" | "you-left-server";
}

export interface Entry {
    key: string;
    kind: EntryKind;
    at: number;
    ghostPing: boolean;
    bulk?: boolean;
    channelName: string;
    guildName: string;
    message: Snapshot;
    /** For edits: the text before this edit. */
    before?: string;
    /** For deletes: how many of its pictures were saved. */
    keptImages?: number;
    reaction?: ReactionInfo;
    change?: ProfileChange;
    left?: LeaveInfo;
}

const KEY = "Deltalogger_log";
const IMAGE = /\.(png|jpe?g|gif|webp|avif)$/i;
const cache = new Map<string, Snapshot>();
const listeners = new Set<() => void>();
let log: Entry[] = [];
let saveTimer: ReturnType<typeof setTimeout> | undefined;

const ids = (list: string) => new Set(list.split(/[\s,]+/).filter(Boolean));

function mentionsMe(guildId: string | undefined, userIds: string[], everyone: boolean, roles: string[]) {
    const me = UserStore.getCurrentUser();
    if (!me) return false;
    if (everyone || userIds.includes(me.id)) return true;
    if (!guildId || !roles.length) return false;
    const myRoles = GuildMemberStore.getMember(guildId, me.id)?.roles ?? [];
    return roles.some(r => myRoles.includes(r));
}

const guildOf = (channelId: string) => ChannelStore.getChannel(channelId)?.guild_id ?? undefined;

function attachmentsOf(messageId: string, list: { filename: string; url: string; content_type?: string; }[]): Attachment[] {
    return list.map((a, i) => {
        const image = (a.content_type ?? "").startsWith("image/") || IMAGE.test(a.filename);
        return { name: a.filename, url: a.url, image, key: image ? `${messageId}-${i}` : undefined };
    });
}

function embedOf(embeds: RawMessage["embeds"]) {
    const e = embeds?.find(x => x.title || x.description || x.url);
    return e ? [e.title, e.description, e.url].filter(Boolean).join(" · ").slice(0, 300) : undefined;
}

export function fromRaw(m: RawMessage, previous?: Snapshot): Snapshot | undefined {
    if (!m?.id || !m.channel_id || (!m.author && !previous)) return;
    const guildId = m.guild_id ?? previous?.guildId ?? guildOf(m.channel_id);
    const ref = m.referenced_message;
    const refSnap = ref?.id ? recall(ref.id) : m.message_reference?.message_id ? recall(m.message_reference.message_id) : undefined;
    return {
        id: m.id,
        channelId: m.channel_id,
        guildId,
        authorId: m.author?.id ?? previous?.authorId ?? "",
        authorName: m.author ? m.author.global_name || m.author.username : previous?.authorName ?? "Someone",
        bot: m.author?.bot ?? previous?.bot ?? false,
        content: m.content ?? previous?.content ?? "",
        attachments: m.attachments ? attachmentsOf(m.id, m.attachments) : previous?.attachments ?? [],
        stickers: m.sticker_items?.map(s => s.name) ?? previous?.stickers ?? [],
        embed: m.embeds ? embedOf(m.embeds) : previous?.embed,
        replyTo: ref?.author
            ? { author: ref.author.global_name || ref.author.username, content: (ref.content ?? "").slice(0, 200) }
            : refSnap ? { author: refSnap.authorName, content: refSnap.content.slice(0, 200) } : previous?.replyTo,
        mentionsMe: m.mentions
            ? mentionsMe(guildId, m.mentions.map(u => u.id), !!m.mention_everyone, m.mention_roles ?? [])
            : previous?.mentionsMe ?? false
    };
}

/** A message from Discord's own store (camelCase fields). */
export function fromStore(m: Message): Snapshot {
    const guildId = guildOf(m.channel_id);
    const raw = m as unknown as { attachments?: { filename: string; url: string; content_type?: string; }[]; stickerItems?: { name: string; }[]; };
    return {
        id: m.id,
        channelId: m.channel_id,
        guildId,
        authorId: m.author.id,
        authorName: m.author.globalName || m.author.username,
        bot: !!m.author.bot,
        content: m.content ?? "",
        attachments: attachmentsOf(m.id, raw.attachments ?? []),
        stickers: raw.stickerItems?.map(s => s.name) ?? [],
        mentionsMe: mentionsMe(guildId, m.mentions ?? [], m.mentionEveryone, m.mentionRoles ?? [])
    };
}

export function remember(snapshot: Snapshot) {
    cache.delete(snapshot.id);
    cache.set(snapshot.id, snapshot);
    const limit = settings.store.cacheSize;
    while (cache.size > limit) cache.delete(cache.keys().next().value as string);
}

export const recall = (id: string) => cache.get(id);
export const forget = (id: string) => cache.delete(id);

export function shouldLog(s: Snapshot) {
    const { scope, ignoreBots, ignoreSelf, ignoreUsers, ignoreChannels, ignoreGuilds } = settings.store;
    if (scope === "dms" && s.guildId) return false;
    if (scope === "servers" && !s.guildId) return false;
    if (ignoreBots && s.bot) return false;
    if (ignoreSelf && s.authorId === UserStore.getCurrentUser()?.id) return false;
    if (ids(ignoreUsers).has(s.authorId) || ids(ignoreChannels).has(s.channelId)) return false;
    return !(s.guildId && ids(ignoreGuilds).has(s.guildId));
}

export const sentAt = (s: Snapshot) => SnowflakeUtils.extractTimestamp(s.id);

export const isGhostPing = (s: Snapshot) =>
    s.mentionsMe && Date.now() - sentAt(s) <= settings.store.ghostPingMinutes * 60_000;

export function channelLabel(channelId: string) {
    const channel = ChannelStore.getChannel(channelId);
    if (!channel) return "unknown channel";
    if (channel.name) return `#${channel.name}`;
    const other = UserStore.getUser(channel.recipients?.[0] ?? "");
    return other ? `DM with ${other.globalName || other.username}` : "a DM";
}

export function addEntry(kind: EntryKind, message: Snapshot, extra: Partial<Pick<Entry, "before" | "ghostPing" | "bulk" | "reaction" | "change" | "left" | "channelName" | "guildName">> = {}) {
    const entry: Entry = {
        key: `${kind}-${message.id}-${Date.now()}`,
        kind,
        at: Date.now(),
        ghostPing: !!extra.ghostPing,
        bulk: extra.bulk || undefined,
        channelName: extra.channelName ?? (message.channelId ? channelLabel(message.channelId) : ""),
        guildName: extra.guildName ?? (message.guildId ? GuildStore.getGuild(message.guildId)?.name ?? "a server" : "Direct Messages"),
        message,
        before: extra.before,
        reaction: extra.reaction,
        change: extra.change,
        left: extra.left
    };
    log.unshift(entry);
    prune();
    changed();
    return entry;
}

/** Records how many of a deleted message's pictures were saved. */
export function setKeptImages(entry: Entry, count: number) {
    entry.keptImages = count;
    changed();
}

export const imageKeys = (e: Entry) => [
    ...e.message.attachments.flatMap(a => a.key ? [a.key] : []),
    ...(e.change?.key ? [e.change.key] : [])
];

/** A stand-in message for entries that aren't about a message (profile changes, leaves). */
export function personSnapshot(userId: string, userName: string, place: { channelId?: string; guildId?: string; } = {}): Snapshot {
    return {
        id: `${userId}-${Date.now()}`,
        channelId: place.channelId ?? "",
        guildId: place.guildId,
        authorId: userId,
        authorName: userName,
        bot: false,
        content: "",
        attachments: [],
        stickers: [],
        mentionsMe: false
    };
}

function forgetImages(keys: string[] | "all") {
    if (keys === "all" || keys.length) void Native?.forgetMedia(keys).catch(() => { });
}

function prune() {
    const oldest = Date.now() - settings.store.keepDays * 86_400_000;
    const before = log;
    log = log.filter(e => e.at >= oldest).slice(0, settings.store.maxEntries);
    if (log.length !== before.length) {
        const gone = new Set(before.filter(e => !log.includes(e)).flatMap(imageKeys));
        for (const e of log) for (const k of imageKeys(e)) gone.delete(k);
        forgetImages([...gone]);
    }
}

function changed() {
    listeners.forEach(fn => fn());
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 1500);
}

export async function save() {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    await DataStore.set(KEY, log);
}

/** Entries saved by the first Deltalogger lack a few fields. */
function upgrade(e: Entry): Entry {
    e.message.stickers ??= [];
    e.message.attachments = (e.message.attachments ?? []).map(a => ({ ...a, image: a.image ?? IMAGE.test(a.name) }));
    return e;
}

export async function load() {
    const saved = await DataStore.get<Entry[]>(KEY);
    log = Array.isArray(saved) ? saved.map(upgrade) : [];
    prune();
    listeners.forEach(fn => fn());
}

export function unload() {
    if (saveTimer) void save();
    cache.clear();
}

export const getLog = () => log;

export function removeEntry(key: string) {
    const entry = log.find(e => e.key === key);
    log = log.filter(e => e.key !== key);
    if (entry && entry.kind !== "edited") forgetImages(imageKeys(entry));
    changed();
}

/** Everything logged about one message (its deletion, edits, reactions), or only some kinds. */
export function removeMessage(messageId: string, kinds?: EntryKind[]) {
    const gone = log.filter(e => e.message.id === messageId && (!kinds || kinds.includes(e.kind)));
    if (!gone.length) return 0;
    log = log.filter(e => !gone.includes(e));
    for (const e of gone) if (e.kind !== "edited") forgetImages(imageKeys(e));
    changed();
    return gone.length;
}

/** Every deleted message logged in one channel. */
export function removeDeletedIn(channelId: string) {
    const gone = log.filter(e => e.kind === "deleted" && e.message.channelId === channelId);
    if (!gone.length) return 0;
    log = log.filter(e => !gone.includes(e));
    for (const e of gone) forgetImages(imageKeys(e));
    changed();
    return gone.length;
}

export function clearLog() {
    log = [];
    forgetImages("all");
    changed();
}

export function subscribe(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
}
