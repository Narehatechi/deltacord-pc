/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { SelectedChannelStore } from "@webpack/common";

import { Native, Snapshot } from "./store";

export type KeepImages = "off" | "dms" | "viewed" | "everywhere";

const queue: { url: string; key: string; }[] = [];
const queued = new Set<string>();
let timer: ReturnType<typeof setInterval> | undefined;

/** Hands pictures to be saved a couple at a time, so a busy chat never floods the connection. */
function pump() {
    for (const job of queue.splice(0, 2)) void Native?.cacheMedia(job.url, job.key).catch(() => { });
    if (!queue.length && timer) {
        clearInterval(timer);
        timer = undefined;
    }
}

function wanted(s: Snapshot, mode: KeepImages) {
    if (mode === "off" || !Native) return false;
    if (mode === "everywhere" || !s.guildId) return true;
    return mode === "viewed" && SelectedChannelStore.getChannelId() === s.channelId;
}

/** Copies a message's pictures ahead of time, so they survive if it's deleted. */
export function prefetchImages(s: Snapshot, mode: KeepImages) {
    if (!wanted(s, mode)) return;
    for (const a of s.attachments) {
        if (!a.image || !a.key || queued.has(a.key)) continue;
        queued.add(a.key);
        if (queued.size > 5000) queued.clear();
        queue.push({ url: a.url, key: a.key });
    }
    if (queue.length > 400) queue.splice(0, queue.length - 400);
    timer ??= setInterval(pump, 400);
}

export function stopPrefetching() {
    queue.length = 0;
    queued.clear();
    if (timer) clearInterval(timer);
    timer = undefined;
}

/** Moves a deleted message's pictures to where they're kept. Resolves to how many were saved. */
export const keepImages = (keys: string[]) => Native ? Native.keepMedia(keys).catch(() => 0) : Promise.resolve(0);

const urls = new Map<string, Promise<string>>();

/** A saved picture as a data URL ("" if it wasn't saved). */
export function keptImage(key: string) {
    let p = urls.get(key);
    if (!p) {
        p = Native ? Native.getMedia(key).catch(() => "") : Promise.resolve("");
        urls.set(key, p);
        if (urls.size > 200) urls.delete(urls.keys().next().value as string);
    }
    return p;
}
