/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Streams in Deltacord's overlay. When you watch a stream (or a camera) in Discord, Discord draws it
 * in a video in its window. This copies that picture, a few dozen times a second, small, into the
 * stream corner of Deltacord's overlay, so you can keep watching over a game. Discord's window is
 * kept from going to sleep while it does, since it's usually behind the game.
 */

import { PluginNative } from "@utils/types";
import { findStoreLazy } from "@webpack";
import { ChannelStore } from "@webpack/common";

import { callChannel, nameOf } from "./hud";
import { getLook } from "./look";
import { settings } from "./settings";

const Native = VencordNative.pluginHelpers.PartyHUD as PluginNative<typeof import("./native")>;
const StreamingStore = findStoreLazy("ApplicationStreamingStore");

const SIZES = { small: 320, medium: 480, large: 640 } as const;

let timer: ReturnType<typeof setInterval> | undefined;
let canvas: HTMLCanvasElement | undefined;
let current: HTMLVideoElement | undefined;
let currentName = "";
let choice = 0;
let hiddenByYou = false;
let sending = false;
let awake = false;
let hinted = "";
let lastSent = 0;

interface Found { video: HTMLVideoElement; name: string; live: boolean; }

/** Who's streaming in your call, from Discord's own list. */
function streamers(): string[] {
    const call = callChannel();
    if (!call) return [];
    try {
        const all: any[] = StreamingStore?.getAllApplicationStreams?.() ?? [];
        const guildId = ChannelStore.getChannel(call)?.guild_id;
        return all.filter(s => s.channelId === call).map(s => s.ownerId).filter(Boolean).map(id => nameOf(id, guildId));
    } catch {
        return [];
    }
}

const labels = new WeakMap<HTMLVideoElement, { name: string; live: boolean; at: number; }>();

/** A label for the video's tile: its name, from the tile around it (looked up again every 2 seconds). */
function labelFor(video: HTMLVideoElement): { name: string; live: boolean; } {
    const have = labels.get(video);
    if (have && Date.now() - have.at < 2000) return have;
    const label = { ...readLabel(video), at: Date.now() };
    labels.set(video, label);
    return label;
}

function readLabel(video: HTMLVideoElement): { name: string; live: boolean; } {
    let node: HTMLElement | null = video;
    for (let i = 0; i < 10 && node; i++) {
        node = node.parentElement;
        if (!node) break;
        const aria = node.getAttribute("aria-label");
        const text = (node.innerText ?? "").split("\n").map(s => s.trim()).filter(Boolean);
        const live = text.some(t => t === "LIVE") || /stream|screen|live/i.test(aria ?? "");
        if (aria && aria.length < 60) return { name: aria, live };
        const name = text.find(t => t !== "LIVE" && t.length > 1 && t.length < 40);
        if (name) return { name, live };
    }
    return { name: "Stream", live: false };
}

/** The streams and cameras Discord is showing right now, streams first, biggest first. */
function found(): Found[] {
    const list: Found[] = [];
    for (const video of document.querySelectorAll("video")) {
        if (video.videoWidth < 32 || video.readyState < 2) continue;
        const { name, live } = labelFor(video);
        list.push({ video, name, live });
    }
    return list.sort((a, b) => Number(b.live) - Number(a.live) || b.video.videoWidth * b.video.videoHeight - a.video.videoWidth * a.video.videoHeight);
}

/** Discord's window keeps drawing videos while it's behind a game. */
function keepAwake(on: boolean) {
    if (awake === on) return;
    awake = on;
    void Native.keepDiscordAwake(on).catch(() => { });
    if (on) {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    } else {
        delete (document as any).hidden;
        delete (document as any).visibilityState;
    }
}

function corner() {
    return getLook().place === "bottom-right" ? "bottom-left" : "bottom-right";
}

function tick() {
    if (!settings.store.streamView || hiddenByYou || !callChannel()) {
        if (current || lastSent) void Native.streamFrame({ type: "off" }).catch(() => { });
        current = undefined;
        lastSent = 0;
        keepAwake(false);
        return;
    }
    const list = found();
    if (!current || !current.isConnected || current.videoWidth < 32 || !list.some(f => f.video === current)) {
        const pickedOne = list[choice % Math.max(1, list.length)];
        current = pickedOne?.video;
        currentName = pickedOne?.name ?? "";
    }
    const size = SIZES[settings.store.streamSize as keyof typeof SIZES] ?? SIZES.medium;
    if (!current) {
        keepAwake(false);
        if (lastSent) void Native.streamFrame({ type: "off" }).catch(() => { });
        lastSent = 0;
        // Someone started streaming: a hint, once, on how to see it here.
        const who = streamers();
        const key = who.join(",");
        if (key !== hinted) {
            hinted = key;
            if (who.length) {
                void Native.streamFrame({
                    type: "hint",
                    name: who.length === 1 ? `${who[0]} is streaming.` : `${who.length} people are streaming.`,
                    text: "Press Watch in Discord, and it shows here.",
                    size,
                    corner: corner()
                }).catch(() => { });
            }
        }
        return;
    }
    keepAwake(true);
    if (sending) return;
    sending = true;
    canvas ??= document.createElement("canvas");
    // Twice the shown size at most, for sharpness on high-DPI screens.
    const width = Math.min(current.videoWidth, size * Math.min(2, Math.max(1, window.devicePixelRatio || 1)));
    const height = Math.round(width * current.videoHeight / current.videoWidth);
    if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
    }
    const ctx = canvas.getContext("2d")!;
    try {
        ctx.drawImage(current, 0, 0, width, height);
    } catch {
        sending = false;
        current = undefined;
        return;
    }
    canvas.toBlob(async blob => {
        try {
            if (!blob) return;
            const data = new Uint8Array(await blob.arrayBuffer());
            lastSent = Date.now();
            await Native.streamFrame({ type: "frame", name: currentName, size, corner: corner(), data });
        } catch {
            // The overlay was closed.
        } finally {
            sending = false;
        }
    }, "image/jpeg", 0.8);
}

export function startStreamView() {
    if (timer) return;
    timer = setInterval(tick, Math.round(1000 / Math.max(5, Math.min(30, settings.store.streamFps || 24))));
}

export function stopStreamView() {
    clearInterval(timer);
    timer = undefined;
    current = undefined;
    keepAwake(false);
    void Native.streamFrame({ type: "off" }).catch(() => { });
}

/** For the overlay's menu. */
export function streamMenuState() {
    if (!settings.store.streamView) return undefined;
    const count = found().length;
    if (!count && !streamers().length) return undefined;
    return { count, showing: !hiddenByYou };
}

export function toggleStream() {
    hiddenByYou = !hiddenByYou;
    hinted = "";
}

export function nextStream() {
    hiddenByYou = false;
    choice++;
    current = undefined;
}
