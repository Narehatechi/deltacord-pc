/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { DATA_DIR } from "@main/utils/constants";
import { IpcMainInvokeEvent, net } from "electron";

/*
 * Deltalogger's picture keeper. Discord deletes an attachment's file soon after its message is deleted,
 * so pictures are copied ahead of time into a small rolling cache, and moved somewhere permanent when
 * their message is deleted. Only Discord's own media hosts are ever fetched.
 */

const ROOT = join(DATA_DIR, "DeltaloggerMedia");
const CACHE = join(ROOT, "cache");
const KEPT = join(ROOT, "kept");
const MAX_FILE = 12 * 1024 * 1024;
const CACHE_LIMIT = 400 * 1024 * 1024;
const KEPT_LIMIT = 1024 * 1024 * 1024;
// A message's pictures are "<message id>-<n>"; someone's old avatar is "<user id>-a<time>".
const KEY = /^\d{5,25}-(?:\d{1,2}|a\d{1,15})$/;
const HOSTS = /^(?:cdn\.discordapp\.com|media\.discordapp\.net|images-ext-\d+\.discordapp\.net)$/i;
const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif" };

let ready = false;
const inFlight = new Set<string>();
/** key -> file name, for each folder, so lookups don't list the folder every time. */
const index = new Map<string, Map<string, string>>([[CACHE, new Map()], [KEPT, new Map()]]);

function setUp() {
    if (ready) return;
    ready = true;
    mkdirSync(CACHE, { recursive: true });
    mkdirSync(KEPT, { recursive: true });
    for (const [dir, map] of index) {
        for (const name of readdirSync(dir)) map.set(name.replace(/\.[^.]+$/, ""), name);
    }
}

function fileFor(dir: string, key: string) {
    const name = index.get(dir)?.get(key);
    return name && existsSync(join(dir, name)) ? join(dir, name) : undefined;
}

const added = (dir: string, name: string) => index.get(dir)?.set(name.replace(/\.[^.]+$/, ""), name);
const removed = (dir: string, name: string) => index.get(dir)?.delete(name.replace(/\.[^.]+$/, ""));

/** Deletes the oldest files in a folder until it fits the limit. */
function trim(dir: string, limit: number) {
    try {
        const files = readdirSync(dir).map(name => {
            const path = join(dir, name);
            const s = statSync(path);
            return { name, path, size: s.size, time: s.mtimeMs };
        }).sort((a, b) => a.time - b.time);
        let total = files.reduce((n, f) => n + f.size, 0);
        for (const f of files) {
            if (total <= limit) break;
            unlinkSync(f.path);
            removed(dir, f.name);
            total -= f.size;
        }
    } catch {
        // A file in use or already gone: try again next time.
    }
}

let trimTimer: ReturnType<typeof setTimeout> | undefined;
const trimSoon = () => {
    clearTimeout(trimTimer);
    trimTimer = setTimeout(() => trim(CACHE, CACHE_LIMIT), 5000);
};

/** Copies a picture from Discord into the cache. Quietly does nothing for anything that isn't a reasonable picture. */
export async function cacheMedia(_e: IpcMainInvokeEvent, url: unknown, key: unknown) {
    if (typeof url !== "string" || typeof key !== "string" || !KEY.test(key)) return;
    setUp();
    if (inFlight.has(key) || fileFor(CACHE, key) || fileFor(KEPT, key)) return;
    let u: URL;
    try {
        u = new URL(url);
    } catch {
        return;
    }
    if (u.protocol !== "https:" || !HOSTS.test(u.hostname)) return;

    inFlight.add(key);
    try {
        const res = await net.fetch(u.toString(), { redirect: "error" });
        if (!res.ok) return;
        const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
        const ext = Object.entries(TYPES).find(([, t]) => t === type)?.[0];
        if (!ext) return;
        if (Number(res.headers.get("content-length") ?? 0) > MAX_FILE) return;
        const bytes = Buffer.from(await res.arrayBuffer());
        if (bytes.length > MAX_FILE) return;
        const name = `${key}.${ext}`;
        writeFileSync(join(CACHE, name), bytes);
        added(CACHE, name);
        trimSoon();
    } catch {
        // Offline or gone already: nothing to keep.
    } finally {
        inFlight.delete(key);
    }
}

/** Moves the cached pictures of a deleted message somewhere permanent. Returns how many were kept. */
export function keepMedia(_e: IpcMainInvokeEvent, keys: unknown): number {
    if (!Array.isArray(keys)) return 0;
    setUp();
    let kept = 0;
    for (const key of keys) {
        if (typeof key !== "string" || !KEY.test(key)) continue;
        if (fileFor(KEPT, key)) {
            kept++;
            continue;
        }
        const from = fileFor(CACHE, key);
        if (!from) continue;
        const name = from.slice(CACHE.length + 1);
        try {
            renameSync(from, join(KEPT, name));
            removed(CACHE, name);
            added(KEPT, name);
            kept++;
        } catch {
            // Couldn't move it; it stays in the cache for now.
        }
    }
    if (kept) trim(KEPT, KEPT_LIMIT);
    return kept;
}

/** A kept or cached picture as a data URL, or "" if there's none. */
export function getMedia(_e: IpcMainInvokeEvent, key: unknown): string {
    if (typeof key !== "string" || !KEY.test(key)) return "";
    setUp();
    const path = fileFor(KEPT, key) ?? fileFor(CACHE, key);
    if (!path) return "";
    const ext = path.split(".").pop()!.toLowerCase();
    try {
        return `data:${TYPES[ext] ?? "application/octet-stream"};base64,${readFileSync(path).toString("base64")}`;
    } catch {
        return "";
    }
}

/** Deletes kept pictures that are no longer in the log ("all" deletes every one). */
export function forgetMedia(_e: IpcMainInvokeEvent, keys: unknown) {
    setUp();
    const list = keys === "all"
        ? [...index.get(KEPT)!.keys()]
        : Array.isArray(keys) ? keys.filter((k): k is string => typeof k === "string" && KEY.test(k)) : [];
    for (const key of list) {
        const path = fileFor(KEPT, key);
        if (!path) continue;
        try {
            unlinkSync(path);
            removed(KEPT, path.slice(KEPT.length + 1));
        } catch {
            // Already gone.
        }
    }
}
