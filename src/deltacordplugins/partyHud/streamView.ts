/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Streams and cameras in Deltacord's overlay. Discord shows the stream you're watching and everyone's
 * cameras as videos in its window; each one is sent live to the overlay over a WebRTC connection on
 * this PC (the same video path calls use, decoded by the graphics card), so it plays as smoothly as
 * in Discord. Each box belongs to a person, not to Discord's video element, so when Discord redraws
 * a tile the video just carries on instead of the box flickering. Discord's window is kept from going
 * to sleep while it does, since it's usually behind the game.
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

const SIZES = { small: 256, medium: 320, large: 480 } as const;
const CAMERA_SIZES = { small: 112, medium: 144, large: 192 } as const;
const MAX_CAMERAS = 6;
/** How long a video can be missing from Discord's window (while it redraws) before its box goes. */
const GRACE_MS = 2500;

interface Found { video: HTMLVideoElement; key: string; name: string; live: boolean; }
interface Feed {
    key: string;
    kind: "stream" | "camera";
    name: string;
    size: number;
    video: HTMLVideoElement;
    track: MediaStreamTrack;
    pc: RTCPeerConnection;
    sender: RTCRtpSender;
    seen: number;
}

let timer: ReturnType<typeof setInterval> | undefined;
let streamHidden = false;
let camerasHidden = false;
let choice = 0;
let awake = false;
let hinted = "";
const feeds = new Map<string, Feed>();

/** Who's streaming in your call, from Discord's own list. */
function streamers(): string[] {
    const call = callChannel();
    if (!call) return [];
    try {
        const all: any[] = StreamingStore?.getAllApplicationStreams?.() ?? [];
        const guildId = ChannelStore.getChannel(call)?.guild_id;
        const me = UserStore.getCurrentUser()?.id;
        return all.filter(s => s.channelId === call && s.ownerId && (s.ownerId !== me || settings.store.showMine)).map(s => nameOf(s.ownerId, guildId));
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

/** The video's name and whether it's a stream, from the tile around it. Once a stream, always a stream. */
function labelFor(video: HTMLVideoElement): { name: string; live: boolean; } {
    const have = labels.get(video);
    if (have && Date.now() - have.at < 3000) return have;
    const read = readLabel(video);
    const label = { name: read.name || have?.name || "", live: read.live || !!have?.live, at: Date.now() };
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
    return { name, live };
}

/** The names your own tiles go by in Discord (your nickname here, display name, username). */
function myNames() {
    const me = UserStore.getCurrentUser() as any;
    if (!me) return [];
    const call = callChannel();
    const guildId = call ? ChannelStore.getChannel(call)?.guild_id : undefined;
    return [guildId ? nameOf(me.id, guildId) : undefined, me.globalName, me.global_name, me.username]
        .filter(Boolean).map((n: string) => n.toLowerCase().trim());
}

/** Your own stream or camera preview: its tile has your name, or the video is your own screen being captured. */
function isMine(video: HTMLVideoElement, name: string, names: string[]) {
    const label = name.toLowerCase().trim();
    if (names.some(n => label === n || label.startsWith(n + "'") || label.startsWith(n + ",") || label.startsWith(n + " ") || label.startsWith(n + "("))) return true;
    const track = video.srcObject instanceof MediaStream ? video.srcObject.getVideoTracks()[0] : undefined;
    return !!track && /^(screen|window|web-contents-media-stream):/.test(track.label);
}

/** The streams and cameras Discord is showing right now (yours left out, unless you want them). */
function found(): Found[] {
    const list: Found[] = [];
    const used = new Map<string, number>();
    const names = settings.store.showMine ? [] : myNames();
    for (const video of document.querySelectorAll("video")) {
        if (video.videoWidth < 32 || video.readyState < 2) continue;
        const { name, live } = labelFor(video);
        if (!settings.store.showMine && isMine(video, name, names)) continue;
        const base = `${live ? "stream" : "camera"}:${name || "?"}`;
        // Two with the same name get their own boxes.
        const n = used.get(base) ?? 0;
        used.set(base, n + 1);
        list.push({ video, key: n ? `${base}#${n}` : base, name: name || (live ? "Stream" : "Camera"), live });
    }
    return list;
}

/** The live video track behind one of Discord's videos. */
function trackOf(video: HTMLVideoElement): MediaStreamTrack | undefined {
    const source = video.srcObject;
    if (source instanceof MediaStream) {
        const t = source.getVideoTracks().find(x => x.readyState === "live");
        if (t) return t;
    }
    try {
        return (video as any).captureStream?.().getVideoTracks()[0];
    } catch {
        return undefined;
    }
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

/** Sends only as many pixels as the box shows (twice, for sharp high-DPI screens), at a high bitrate: it never leaves this PC. */
async function tune(f: Feed) {
    try {
        const p = f.sender.getParameters();
        if (!p.encodings?.length) p.encodings = [{}];
        const width = f.video.videoWidth || 1280;
        const want = f.size * Math.min(2, Math.max(1, window.devicePixelRatio || 1));
        p.encodings[0].scaleResolutionDownBy = Math.max(1, width / want);
        p.encodings[0].maxBitrate = f.kind === "stream" ? 12_000_000 : 3_000_000;
        p.encodings[0].maxFramerate = f.kind === "stream" ? 60 : 30;
        (p as any).degradationPreference = "maintain-framerate";
        await f.sender.setParameters(p);
    } catch {
        // Older Chromium: the defaults are fine.
    }
}

function close(key: string, tell = true) {
    const f = feeds.get(key);
    if (!f) return;
    feeds.delete(key);
    try {
        f.pc.close();
    } catch {
        // Already closed.
    }
    if (tell) void Native.streamFrame({ type: "gone", id: key }).catch(() => { });
}

async function connect(found: Found, kind: "stream" | "camera", size: number) {
    const track = trackOf(found.video);
    if (!track) return;
    const pc = new RTCPeerConnection({ iceServers: [] });
    const sender = pc.addTrack(track, new MediaStream([track]));
    const f: Feed = { key: found.key, kind, name: found.name, size, video: found.video, track, pc, sender, seen: Date.now() };
    feeds.set(found.key, f);
    try {
        await pc.setLocalDescription(await pc.createOffer());
        await new Promise<void>(done => {
            if (pc.iceGatheringState === "complete") return done();
            const t = setTimeout(done, 1500);
            pc.addEventListener("icegatheringstatechange", () => {
                if (pc.iceGatheringState !== "complete") return;
                clearTimeout(t);
                done();
            });
        });
        if (feeds.get(found.key) !== f) return pc.close();
        await tune(f);
        await Native.streamFrame({ type: "offer", id: f.key, kind, name: f.name, size, corner: corner(), sdp: pc.localDescription?.sdp });
    } catch {
        close(f.key, false);
    }
}

function clearAll() {
    if (feeds.size) void Native.streamFrame({ type: "off" }).catch(() => { });
    for (const key of [...feeds.keys()]) close(key, false);
    keepAwake(false);
}

/** Starts the video at a high bitrate instead of ramping up from a blurry one (it never leaves this PC). */
function fastStart(sdp: string, kind: "stream" | "camera") {
    const start = kind === "stream" ? 8000 : 2000;
    const extra = `x-google-start-bitrate=${start};x-google-min-bitrate=${Math.round(start / 2)}`;
    const lines = sdp.split("\r\n");
    const out: string[] = [];
    for (const line of lines) {
        const fmtp = /^a=fmtp:(\d+) /.exec(line);
        out.push(fmtp && !line.includes("x-google-start-bitrate") && !/apt=/.test(line) ? `${line};${extra}` : line);
        const rtp = /^a=rtpmap:(\d+) (VP8|VP9|H264|AV1)\//.exec(line);
        if (rtp && !lines.some(l => l.startsWith(`a=fmtp:${rtp[1]} `))) out.push(`a=fmtp:${rtp[1]} ${extra}`);
    }
    return out.join("\r\n");
}

/** The overlay's answer to an offer, or a request to start that video again. */
export function streamAnswer(action: { type?: string; id?: string; sdp?: string; }) {
    const f = feeds.get(String(action.id));
    if (!f) return;
    if (action.type === "rtc-retry") return close(f.key, false);
    if (typeof action.sdp === "string" && f.pc.signalingState === "have-local-offer") {
        void f.pc.setRemoteDescription({ type: "answer", sdp: fastStart(action.sdp, f.kind) }).catch(() => close(f.key, false));
    }
}

function tick() {
    const wantStream = settings.store.streamView && !streamHidden;
    const wantCameras = settings.store.cameraView && !camerasHidden;
    if ((!wantStream && !wantCameras) || !callChannel()) return clearAll();

    const list = found();
    const streams = list.filter(f => f.live);
    const cameras = list.filter(f => !f.live);
    const wanted: { f: Found; kind: "stream" | "camera"; size: number; }[] = [];
    if (wantStream && streams.length) wanted.push({ f: streams[choice % streams.length], kind: "stream", size: streamSize() });
    if (wantCameras) for (const c of cameras.slice(0, MAX_CAMERAS)) wanted.push({ f: c, kind: "camera", size: cameraSize() });

    const now = Date.now();
    for (const { f: found, kind, size } of wanted) {
        const have = feeds.get(found.key);
        if (!have) {
            void connect(found, kind, size);
            continue;
        }
        have.seen = now;
        if (have.pc.connectionState === "failed" || have.pc.connectionState === "closed") {
            close(have.key, false);
            continue;
        }
        // Discord redrew the tile: the same box keeps going with the new video, no reconnecting.
        if (have.video !== found.video || have.track.readyState !== "live") {
            const track = trackOf(found.video);
            have.video = found.video;
            if (track && track !== have.track) {
                have.track = track;
                void have.sender.replaceTrack(track).then(() => tune(have)).catch(() => close(have.key));
            }
        }
        if (have.size !== size || have.name !== found.name) {
            have.size = size;
            have.name = found.name;
            void tune(have);
            void Native.streamFrame({ type: "meta", id: have.key, name: have.name, size, corner: corner() }).catch(() => { });
        }
    }
    // Gone for a while (not just Discord redrawing): its box goes.
    const keys = new Set(wanted.map(x => x.f.key));
    for (const f of [...feeds.values()]) if (!keys.has(f.key) && now - f.seen > GRACE_MS) close(f.key);
    keepAwake(feeds.size > 0);

    // Something's on in the call but Discord isn't showing it: a hint, once, on how to see it here.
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
    timer = setInterval(tick, 400);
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
    for (const f of [...feeds.values()]) if (f.kind === "stream") close(f.key);
}
