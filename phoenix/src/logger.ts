/*
 * Deltacord for Phoenix
 * Copyright (c) 2026 Narehatechi and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Deltalogger for Phoenix. It works on the gateway on its way into Phoenix:
 * - a message being deleted is turned into an update that keeps it, marked
 *   "* This message was erased." (or "* A ghost ping was erased." when it pinged you, or
 *   "* This message was swept away." when many went at once);
 * - an edit keeps what it said before under it;
 * - when Phoenix loads a channel's history, the erased messages are put back where they were, and
 *   edited ones get their old versions again;
 * - pictures in DMs, pings and the channels you have open are kept, so an erased picture still opens
 *   (Phoenix asks Discord's CDN for it, and the proxy answers from here instead);
 * - removed reactions, people leaving and name changes go in the log.
 * Everything is written to a log on this PC that the Deltalogger window shows.
 */

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "fs";
import { get } from "https";
import { join } from "path";

import type { GatewayMessage, Hooks, RestCall } from "./proxy/proxy";
import { avatarOf, channelLabel, nameOf, state } from "./state";

export type Kind = "deleted" | "ghost" | "swept" | "edited" | "reaction" | "left" | "profile";

export interface Entry {
    id: string;
    kind: Kind;
    time: number;
    channelId?: string;
    guildId?: string | null;
    messageId?: string;
    where?: string;
    author?: { id: string; name: string; avatar: string; };
    content?: string;
    before?: string;
    after?: string;
    emoji?: string;
    attachments?: { id: string; filename: string; url: string; type?: string; kept: boolean; }[];
    /** The message as Discord sent it, to put it back into history. */
    message?: any;
}

export interface LoggerSettings {
    keepDeleted: boolean;
    keepEdits: boolean;
    ignoreSelf: boolean;
    keepPictures: boolean;
    logReactions: boolean;
    logLeaves: boolean;
    logNames: boolean;
}

export const NOTES: Record<string, string> = {
    deleted: "* This message was erased.",
    ghost: "* A ghost ping was erased.",
    swept: "* This message was swept away."
};

const MAX_CACHE = 40000;
const MAX_ENTRIES = 20000;
const PICTURE_BYTES = 10 * 1024 * 1024;
const PICTURES_TOTAL = 1024 * 1024 * 1024;

export function createLogger(dir: string, settings: () => LoggerSettings, onEntry: (e: Entry) => void) {
    const pictures = join(dir, "pictures");
    mkdirSync(pictures, { recursive: true });
    const logFile = join(dir, "deltalogger.jsonl");

    const messages = new Map<string, any>();
    const entries: Entry[] = [];
    const edits = new Map<string, { content: string; time: number; }[]>();
    const erased = new Map<string, Entry>();
    const pictureTypes = new Map<string, string>();
    const erasedPictures = new Set<string>();

    // What was logged before.
    if (existsSync(logFile)) {
        const lines = readFileSync(logFile, "utf8").split("\n").filter(Boolean).slice(-MAX_ENTRIES);
        for (const line of lines) {
            try {
                add(JSON.parse(line), false);
            } catch {
                // A broken line is skipped.
            }
        }
        // Kept short: only what's still in memory is written back.
        writeFileSync(logFile, entries.map(e => JSON.stringify(e)).join("\n") + (entries.length ? "\n" : ""));
    }
    prunePictures();

    function add(e: Entry, save = true) {
        entries.push(e);
        if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
        if (e.messageId && (e.kind === "deleted" || e.kind === "ghost" || e.kind === "swept")) {
            erased.set(e.messageId, e);
            for (const a of e.attachments ?? []) if (a.kept) {
                erasedPictures.add(a.id);
                if (a.type) pictureTypes.set(a.id, a.type);
            }
        }
        if (e.messageId && e.kind === "edited" && e.before !== undefined) {
            const list = edits.get(e.messageId) ?? [];
            list.push({ content: e.before, time: e.time });
            edits.set(e.messageId, list.slice(-5));
        }
        if (save) {
            try {
                appendFileSync(logFile, JSON.stringify(e) + "\n");
            } catch {
                // The log is best-effort.
            }
            onEntry(e);
        }
    }

    const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    const mine = (m: any) => !!state.me && m?.author?.id === state.me.id;
    const personOf = (id: string, guildId?: string | null) => ({ id, name: nameOf(id, guildId), avatar: avatarOf(id) });

    function remember(m: any) {
        if (!m?.id) return;
        messages.delete(m.id);
        messages.set(m.id, m);
        if (messages.size > MAX_CACHE) messages.delete(messages.keys().next().value as string);
    }

    // ---- Pictures ----
    let fetching = 0;
    const waiting: (() => void)[] = [];
    function keepPictures(m: any) {
        if (!settings().keepPictures || !m.attachments?.length) return;
        const viewedAt = state.viewed.get(m.channel_id) ?? 0;
        const pinged = pingsMe(m);
        if (m.guild_id && !pinged && Date.now() - viewedAt > 30 * 60e3) return;
        for (const a of m.attachments) {
            const type = String(a.content_type ?? "");
            if (!/^(image|video)\//.test(type) || (a.size ?? 0) > PICTURE_BYTES || !a.url) continue;
            const file = join(pictures, a.id);
            if (existsSync(file)) continue;
            pictureTypes.set(a.id, type);
            const run = () => {
                fetching++;
                const done = () => {
                    fetching--;
                    waiting.shift()?.();
                };
                get(a.url, res => {
                    if (res.statusCode !== 200) {
                        res.resume();
                        return done();
                    }
                    const chunks: Buffer[] = [];
                    let size = 0;
                    res.on("data", c => {
                        size += c.length;
                        if (size <= PICTURE_BYTES) chunks.push(c);
                    });
                    res.on("end", () => {
                        if (size <= PICTURE_BYTES) {
                            try {
                                writeFileSync(file, Buffer.concat(chunks));
                                writeFileSync(file + ".type", type);
                            } catch {
                                // Disk full or similar.
                            }
                        }
                        done();
                    });
                    res.on("error", done);
                }).on("error", done);
            };
            if (fetching < 3) run();
            else waiting.push(run);
        }
    }

    function prunePictures() {
        try {
            const files = readdirSync(pictures).filter(f => !f.endsWith(".type")).map(f => {
                const s = statSync(join(pictures, f));
                return { f, t: s.mtimeMs, size: s.size };
            }).sort((a, b) => b.t - a.t);
            let total = 0;
            for (const x of files) {
                total += x.size;
                // Erased ones stay; others go after 3 days or when the folder is over 1 GB.
                if (erasedPictures.has(x.f)) continue;
                if (total > PICTURES_TOTAL || Date.now() - x.t > 3 * 24 * 3600e3) {
                    for (const name of [x.f, x.f + ".type"]) {
                        try {
                            unlinkSync(join(pictures, name));
                        } catch {
                            // Already gone.
                        }
                    }
                }
            }
        } catch {
            // Nothing to tidy.
        }
    }
    setInterval(prunePictures, 3600e3).unref?.();

    // ---- Marking messages ----
    function pingsMe(m: any) {
        const me = state.me?.id;
        if (!me) return false;
        return (m.mentions ?? []).some((u: any) => u.id === me) || m.referenced_message?.author?.id === me;
    }

    const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
    const short = (s: string, n = 180) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

    function withEdits(m: any) {
        const list = edits.get(m.id);
        if (!list?.length || !settings().keepEdits || mine(m)) return m;
        const lines = list.slice(-3).map(x => `-# * Before: ${short(oneLine(x.content)) || "(nothing)"}`);
        return { ...m, content: `${m.content ?? ""}\n${lines.join("\n")}` };
    }

    function erasedVersion(e: Entry) {
        const m = e.message;
        const note = `-# ${NOTES[e.kind] ?? NOTES.deleted}`;
        return withEdits({ ...m, content: m.content ? `${m.content}\n${note}` : note });
    }

    function erase(id: string, channelId: string, guildId: string | null | undefined, kind: "deleted" | "swept"): GatewayMessage | undefined {
        const m = messages.get(id);
        if (!m) {
            add({ id: newId(), kind, time: Date.now(), channelId, guildId, messageId: id, where: channelLabel(channelId), content: "(a message from before Deltacord started)" });
            return undefined;
        }
        const k: Kind = kind === "deleted" && pingsMe(m) ? "ghost" : kind;
        const entry: Entry = {
            id: newId(),
            kind: k,
            time: Date.now(),
            channelId,
            guildId,
            messageId: id,
            where: channelLabel(channelId),
            author: m.author ? personOf(m.author.id, guildId) : undefined,
            content: m.content ?? "",
            attachments: (m.attachments ?? []).map((a: any) => ({ id: a.id, filename: a.filename, url: a.url, type: a.content_type, kept: existsSync(join(pictures, a.id)) })),
            message: m
        };
        add(entry);
        if (!settings().keepDeleted || (settings().ignoreSelf && mine(m))) return undefined;
        return { op: 0, t: "MESSAGE_UPDATE", d: erasedVersion(entry) };
    }

    const hooks: Hooks = {
        dispatch(msg) {
            const d = msg.d;
            const s = settings();
            switch (msg.t) {
                case "MESSAGE_CREATE":
                    remember(d);
                    keepPictures(d);
                    return undefined;
                case "MESSAGE_UPDATE": {
                    const old = messages.get(d.id);
                    if (old && typeof d.content === "string" && d.content !== old.content && !(s.ignoreSelf && mine(old))) {
                        add({
                            id: newId(), kind: "edited", time: Date.now(), channelId: d.channel_id, guildId: d.guild_id, messageId: d.id,
                            where: channelLabel(d.channel_id), author: old.author ? personOf(old.author.id, d.guild_id) : undefined,
                            before: old.content, after: d.content
                        });
                    }
                    remember(old ? { ...old, ...d } : d);
                    if (erased.has(d.id)) return [];
                    return [{ ...msg, d: withEdits(d) }];
                }
                case "MESSAGE_DELETE": {
                    const out = erase(d.id, d.channel_id, d.guild_id, "deleted");
                    return out ? [{ ...out, s: msg.s }] : undefined;
                }
                case "MESSAGE_DELETE_BULK": {
                    const kept: GatewayMessage[] = [];
                    const gone: string[] = [];
                    for (const id of d.ids ?? []) {
                        const out = erase(id, d.channel_id, d.guild_id, "swept");
                        if (out) kept.push({ ...out, s: msg.s });
                        else gone.push(id);
                    }
                    return gone.length ? [...kept, { ...msg, d: { ...d, ids: gone } }] : kept.length ? kept : [msg];
                }
                case "MESSAGE_REACTION_REMOVE":
                    if (s.logReactions && d.user_id !== state.me?.id) {
                        const m = messages.get(d.message_id);
                        add({
                            id: newId(), kind: "reaction", time: Date.now(), channelId: d.channel_id, guildId: d.guild_id, messageId: d.message_id,
                            where: channelLabel(d.channel_id), author: personOf(d.user_id, d.guild_id),
                            emoji: d.emoji?.id ? `:${d.emoji.name}:` : d.emoji?.name, content: m?.content
                        });
                    }
                    return undefined;
                case "GUILD_MEMBER_REMOVE":
                    if (s.logLeaves && d.user?.id) {
                        add({ id: newId(), kind: "left", time: Date.now(), guildId: d.guild_id, where: state.guilds.get(d.guild_id)?.name ?? "a server", author: personOf(d.user.id, d.guild_id) });
                    }
                    return undefined;
                case "GUILD_MEMBER_UPDATE": {
                    const id = d.user?.id;
                    if (s.logNames && id) {
                        const before = nameOf(id, d.guild_id);
                        const after = d.nick || d.user.global_name || d.user.username;
                        if (after && before !== "someone" && before !== after) {
                            add({ id: newId(), kind: "profile", time: Date.now(), guildId: d.guild_id, where: state.guilds.get(d.guild_id)?.name, author: personOf(id, d.guild_id), before, after });
                        }
                    }
                    return undefined;
                }
                case "PRESENCE_UPDATE": {
                    const u = d.user;
                    const have = u?.id && state.users.get(u.id);
                    if (s.logNames && have && u.username && (u.username !== have.username || (u.global_name !== undefined && u.global_name !== have.global_name))) {
                        add({
                            id: newId(), kind: "profile", time: Date.now(), author: personOf(u.id),
                            before: have.global_name || have.username, after: u.global_name || u.username, where: `@${have.username} → @${u.username}`
                        });
                    }
                    return undefined;
                }
            }
            return undefined;
        },

        wantsRest: (call: RestCall) => call.method === "GET" && /^\/api\/v\d+\/channels\/\d+\/messages$/.test(call.path),

        rest(call, body) {
            if (!Array.isArray(body)) return undefined;
            const channelId = /channels\/(\d+)\//.exec(call.path)![1];
            for (const m of body) remember(m);
            let list = body.map(withEdits);
            const s = settings();
            if (!s.keepDeleted) return list;
            const ids = list.map(m => BigInt(m.id));
            const limit = Number(call.query.get("limit") ?? 50);
            const before = call.query.get("before");
            const after = call.query.get("after");
            const around = call.query.get("around");
            const lo = ids.length ? ids.reduce((a, b) => (a < b ? a : b)) : undefined;
            const hi = ids.length ? ids.reduce((a, b) => (a > b ? a : b)) : undefined;
            const extra: any[] = [];
            const have = new Set(list.map(m => m.id));
            for (const e of erased.values()) {
                if (e.channelId !== channelId || !e.message || have.has(e.messageId!)) continue;
                if (s.ignoreSelf && mine(e.message)) continue;
                const id = BigInt(e.messageId!);
                let fits = false;
                if (lo !== undefined && hi !== undefined && id > lo && id < hi) fits = true;
                // The newest page: erased messages newer than everything still there.
                if (!before && !after && !around && (hi === undefined || id > hi)) fits = true;
                // The start of the channel: older than everything still there.
                if (!after && !around && list.length < limit && (lo === undefined || id < lo) && (!before || id < BigInt(before))) fits = true;
                if (before && id >= BigInt(before)) fits = false;
                if (after && id <= BigInt(after)) fits = false;
                if (fits) extra.push(erasedVersion(e));
            }
            if (!extra.length) return list;
            list = [...list, ...extra].sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1));
            return list;
        },

        file(call) {
            if (!/^(cdn\.discordapp\.com|media\.discordapp\.net)$/.test(call.host)) return undefined;
            const m = /^\/attachments\/\d+\/(\d+)\//.exec(call.path);
            if (!m || !erasedPictures.has(m[1])) return undefined;
            const file = join(pictures, m[1]);
            if (!existsSync(file)) return undefined;
            let type = pictureTypes.get(m[1]);
            if (!type && existsSync(file + ".type")) type = readFileSync(file + ".type", "utf8");
            return { type: type || "application/octet-stream", data: readFileSync(file) };
        }
    };

    return {
        hooks,
        entries: () => entries,
        picture: (id: string) => {
            const file = join(pictures, id);
            if (!existsSync(file)) return undefined;
            return { type: pictureTypes.get(id) ?? (existsSync(file + ".type") ? readFileSync(file + ".type", "utf8") : "image/png"), data: readFileSync(file) };
        },
        clear() {
            entries.length = 0;
            erased.clear();
            edits.clear();
            erasedPictures.clear();
            writeFileSync(logFile, "");
        }
    };
}

export type Logger = ReturnType<typeof createLogger>;
