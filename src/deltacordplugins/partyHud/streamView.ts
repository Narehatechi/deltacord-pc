/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Streams and cameras in Deltacord's overlay. Discord draws the stream you're watching and everyone's
 * cameras as videos in its window; this copies those pictures, small, into the corner of Deltacord's
 * overlay, so you keep seeing them over a game: the stream big at the bottom, cameras in a row above.
 * Discord's window is kept from going to sleep while it does, since it's usually behind the game.
 */

import { PluginNative } from "@utils/types";
import { findStoreLazy } from "@webpack";
import { ChannelStore, UserStore, VoiceStateStore } from "@webpack/common";

import { callChannel, nameOf } from "./hud";
import { getLook } from "./look";
import { overlayLayout } from "./ownOverlay";
import { settings } from "./settings";

const Native = VencordNative.pluginHelpers.PartyHUD as PluginNative<typeof import("./native")>;
const StreamingStore = findStoreLazy("ApplicationStreamingStore");

const SIZES = { small: 320, medium: 480, large: 640 } as const;
const CAMERA_SIZES = { small: 160, medium: 192, large: 240 } as const;
const MAX_CAMERAS = 6;
const CAMERA_FPS = 15;

interface Found { video: HTMLVideoElement; id: string; name: string; live: boolean; }

let timer: ReturnType<typeof setInterval> | undefined;
let streamHidden = false;
let camerasHidden = false;
let choice = 0;
let awake = false;
let hinted = "";
/** What's in the overlay now, by feed id. */
const shown = new Map<string, number>();
const sending = new Set<string>();
const canvases = new Map<string, HTMLCanvasElement>();
const ids = new WeakMap<HTMLVideoElement, string>();
let nextId = 1;

const idOf = (v: HTMLVideoElement) => {
    let id = ids.get(v);
    if (!id) ids.set(v, (id = `v${nextId++}`));
    return id;
};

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

/** Who has their camera on in your call (you left out). */
function cameraPeople(): string[] {
    const call = callChannel();
    if (!call) return [];
    const me = UserStore.getCurrentUser()?.id;
    const guildId = ChannelStore.getChannel(call)?.guild_id;
    return Object.values(VoiceStateStore.getVoiceStatesForChannel(call) ?? {})
        .filter((s: any) => s.selfVideo && s.userId !== me)
        .map((s: any) => nameOf(s.userId, guildId));
}

const labels = new WeakMap<HTMLVideoElement, { name: string; live: boolean; at: number; }>();

/** The video's name and whether it's a stream, from the tile around it (looked up again every 2 seconds). */
function labelFor(video: HTMLVideoElement): { name: string; live: boolean; } {
    const have = labels.get(video);
    if (have && Date.now() - have.at < 2000) return have;
    const label = { ...readLabel(video), at: Date.now() };
    labels.set(video, label);
    return label;
}

function readLabel(video: HTMLVideoElement): { name: string; live: boolean; } {
    let node: HTMLElement | null = video;
    let name = "";
    let live = false;
    for (let i = 0; i < 10 && node; i++) {
        node = node.parentElement;
        if (!node) break;
        const aria = node.getAttribute("aria-label") ?? "";
        const text = (node.innerText ?? "").split("\n").map(s => s.trim()).filter(Boolean);
        if (text.includes("LIVE") || /stream|screen|go live/i.test(aria) || /stream/i.test(String(node.className))) live = true;
        if (!name && aria && aria.length < 60) name = aria;
        if (!name) name = text.find(t => t !== "LIVE" && t.length > 1 && t.length < 40) ?? "";
        if (name && i >= 3) break;
    }
    // Streams are also much bigger and wider than cameras.
    if (!live && video.videoWidth >= 1280 && video.videoWidth / video.videoHeight > 1.6) live = true;
    return { name: name || (live ? "Stream" : "Camera"), live };
}

/** The streams and cameras Discord is showing right now. */
function found(): Found[] {
    const list: Found[] = [];
    for (const video of document.querySelectorAll("video")) {
        if (video.videoWidth < 32 || video.readyState < 2) continue;
        const { name, live } = labelFor(video);
        list.push({ video, id: idOf(video), name, live });
    }
    return list;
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

const corner = () => (getLook().place === "bottom-right" ? "bottom-left" : "bottom-right");
// As dragged in MOVE THINGS, or the size setting.
const streamSize = () => overlayLayout().stream?.w ?? SIZES[settings.store.streamSize as keyof typeof SIZES] ?? SIZES.medium;
const cameraSize = () => overlayLayout().cameras?.w ?? CAMERA_SIZES[settings.store.streamSize as keyof typeof CAMERA_SIZES] ?? CAMERA_SIZES.medium;

function send(f: Found, kind: "stream" | "camera", size: number) {
    if (sending.has(f.id)) return;
    const { video } = f;
    let canvas = canvases.get(f.id);
    if (!canvas) canvases.set(f.id, (canvas = document.createElement("canvas")));
    // Twice the shown size at most, for sharpness on high-DPI screens.
    const width = Math.round(Math.min(video.videoWidth, size * Math.min(2, Math.max(1, window.devicePixelRatio || 1))));
    const height = Math.round(width * video.videoHeight / video.videoWidth);
    if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
    }
    try {
        canvas.getContext("2d")!.drawImage(video, 0, 0, width, height);
    } catch {
        return;
    }
    sending.add(f.id);
    shown.set(f.id, Date.now());
    canvas.toBlob(async blob => {
        try {
            if (!blob) return;
            const data = new Uint8Array(await blob.arrayBuffer());
            await Native.streamFrame({ type: "frame", id: f.id, kind, name: f.name, size, corner: corner(), data });
        } catch {
            // The overlay was closed.
        } finally {
            sending.delete(f.id);
        }
    }, "image/jpeg", kind === "stream" ? 0.8 : 0.75);
}

function clearAll() {
    if (shown.size) void Native.streamFrame({ type: "off" }).catch(() => { });
    shown.clear();
    canvases.clear();
    keepAwake(false);
}

let ticks = 0;
function tick() {
    ticks++;
    const wantStream = settings.store.streamView && !streamHidden;
    const wantCameras = settings.store.cameraView && !camerasHidden;
    if ((!wantStream && !wantCameras) || !callChannel()) return clearAll();

    const list = found();
    const streams = list.filter(f => f.live);
    const cameras = list.filter(f => !f.live);
    const live = new Set<string>();

    // The stream: one at a time (SWITCH STREAM goes through them), every tick.
    if (wantStream && streams.length) {
        const s = streams[choice % streams.length];
        live.add(s.id);
        send(s, "stream", streamSize());
    }
    // Cameras: up to six, at about 15 frames a second each.
    if (wantCameras) {
        const every = Math.max(1, Math.round((settings.store.streamFps || 24) / CAMERA_FPS));
        for (const c of cameras.slice(0, MAX_CAMERAS)) {
            live.add(c.id);
            if (ticks % every === 0) send(c, "camera", cameraSize());
        }
    }
    // Ones that went away.
    for (const id of [...shown.keys()]) {
        if (live.has(id)) continue;
        shown.delete(id);
        canvases.delete(id);
        void Native.streamFrame({ type: "gone", id }).catch(() => { });
    }
    keepAwake(live.size > 0);

    // Something's on in the call but Discord isn't drawing it: a hint, once, on how to see it here.
    const who = wantStream && !streams.length ? streamers() : [];
    const cams = wantCameras && !cameras.length ? cameraPeople() : [];
    const key = `${who.join(",")}|${cams.join(",")}`;
    if (key === hinted) return;
    hinted = key;
    const hint = (name: string, text: string) => void Native.streamFrame({ type: "hint", name, text, size: streamSize(), corner: corner() }).catch(() => { });
    if (who.length) hint(who.length === 1 ? `${who[0]} is streaming.` : `${who.length} people are streaming.`, "Press Watch in Discord, and it shows here.");
    else if (cams.length) hint(cams.length === 1 ? `${cams[0]}'s camera is on.` : `${cams.length} cameras are on.`, "Open the call in Discord once (click the voice channel), and they show here.");
}

export function startStreamView() {
    if (timer) return;
    timer = setInterval(tick, Math.round(1000 / Math.max(5, Math.min(30, settings.store.streamFps || 24))));
}

export function stopStreamView() {
    clearInterval(timer);
    timer = undefined;
    clearAll();
}

/** For the overlay's menu. */
export function streamMenuState() {
    if (!settings.store.streamView && !settings.store.cameraView) return undefined;
    const list = found();
    const streams = list.filter(f => f.live).length;
    const cameras = list.filter(f => !f.live).length;
    if (!streams && !cameras && !streamers().length && !cameraPeople().length) return undefined;
    return {
        count: settings.store.streamView ? streams : 0,
        showing: !streamHidden,
        cameras: settings.store.cameraView ? cameras : 0,
        camerasShowing: !camerasHidden
    };
}

export function toggleStream() {
    streamHidden = !streamHidden;
    hinted = "";
}

export function toggleCameras() {
    camerasHidden = !camerasHidden;
    hinted = "";
}

export function nextStream() {
    streamHidden = false;
    choice++;
}
