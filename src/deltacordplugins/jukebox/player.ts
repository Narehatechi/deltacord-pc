/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * What the Jukebox is doing: the queue, repeat and shuffle, and being "on air" in the call (the mic
 * switched to the cable). It goes on air when something plays during a call, and gives the mic back
 * a little after everything has stopped, or when you leave the call.
 */

import { Cable, findCable, giveBackMic, inVoiceCall, realMicId, realSpeakerId, takeOverMic, unlockDeviceNames } from "./call";
import { Engine, Fun, NO_FUN, Repeat } from "./engine";
import { readTrack, Shelf, Track, tracks } from "./library";
import { settings } from "./settings";

export type AirState = "off" | "on" | "no-cable" | "error";

let engine: Engine | undefined;
let queue: string[] = [];
let queueIndex = 0;
let current: Track | undefined;
let airState: AirState = "off";
let airError = "";
let releaseTimer: ReturnType<typeof setTimeout> | undefined;
/** Hearing your own mic. Not saved: it's off again each time Discord starts, so the mic never opens by itself. */
let monitoring = false;
let note: { text: string; bad: boolean; } | undefined;
const listeners = new Set<() => void>();
const decoded = new Map<string, Promise<AudioBuffer>>();

const changed = () => listeners.forEach(fn => fn());

export function onPlayerChange(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
}

export function say(text: string, bad = false) {
    note = { text, bad };
    changed();
    const mine = note;
    setTimeout(() => {
        if (note === mine) {
            note = undefined;
            changed();
        }
    }, 5000);
}

export const currentNote = () => note;

export function fun(): Fun {
    try {
        return { ...NO_FUN, ...JSON.parse(settings.store.fun || "{}") };
    } catch {
        return { ...NO_FUN };
    }
}

export function setFun(change: Partial<Fun>) {
    const next = { ...fun(), ...change };
    settings.store.fun = JSON.stringify(next);
    // Backwards speech needs the Jukebox on air even with no music; turning it off lets the mic go back.
    if (change.voiceBackwards === true) {
        getEngine().setFun(next);
        void airIfInCall();
    } else {
        engine?.setFun(next);
        if (change.voiceBackwards === false) releaseWhenIdle();
    }
    changed();
}

/** Hear your own mic, the way the call hears it (backwards and with effects, if those are on). */
export async function setMonitor(on: boolean) {
    monitoring = on;
    const e = getEngine();
    applyMix();
    try {
        if (on) {
            await unlockDeviceNames();
            await e.openMic(await realMicId());
            await e.setHearDevice(await realSpeakerId());
        } else if (!e.isOnAir) {
            e.closeMic();
        }
    } catch (err) {
        monitoring = false;
        applyMix();
        say(`Couldn't open your mic: ${(err as Error)?.message ?? err}`, true);
    }
    changed();
}

export const isMonitoring = () => monitoring;
export const micLevel = () => engine?.micLevel() ?? 0;
export const listening = () => !!engine?.listening;

/** You joined a call: with backwards speech on, go on air straight away. */
export function joinedCall() {
    if (fun().voiceBackwards) void airIfInCall();
}

export function applyMix() {
    const s = settings.store;
    engine?.setMix({ volume: s.volume, voice: s.voice, effectsVolume: s.effectsVolume, hear: s.hear, hearVolume: s.hearVolume, monitor: monitoring, monitorVolume: s.monitorVolume, duck: s.duck, fade: s.fade, micCleanup: s.micCleanup, micEcho: s.micEcho });
    changed();
}

function getEngine() {
    if (!engine) {
        engine = new Engine();
        engine.onEnded = () => void next(true);
        engine.setFun(fun());
        applyMix();
        const e = engine;
        void realSpeakerId().then(id => e.setHearDevice(id)).catch(() => { });
    }
    return engine;
}

function buffer(shelf: Shelf, track: Track) {
    let p = decoded.get(track.id);
    if (!p) {
        p = readTrack(track.id).then(data => {
            if (!data) throw new Error(`${track.name} is missing. Remove it and add it again.`);
            return getEngine().decode(data);
        });
        p.catch(() => decoded.delete(track.id));
        decoded.set(track.id, p);
        // Songs take room once decoded; keep only a few around.
        const limit = shelf === "songs" ? 3 : 40;
        const ofShelf = [...decoded.keys()].filter(id => tracks(shelf).some(t => t.id === id));
        if (ofShelf.length > limit) decoded.delete(ofShelf[0]);
    }
    return p;
}

/** Goes on air if you're in a call; otherwise the music just plays for you. */
async function airIfInCall() {
    clearTimeout(releaseTimer);
    const e = getEngine();
    if (e.isOnAir || !inVoiceCall()) return;
    try {
        await unlockDeviceNames();
        const cable: Cable | undefined = await findCable();
        if (!cable) {
            airState = "no-cable";
            changed();
            return;
        }
        const mic = await realMicId();
        await e.goOnAir(cable.sinkId, mic);
        await takeOverMic(cable);
        airState = "on";
        airError = "";
    } catch (err) {
        airState = "error";
        airError = String((err as Error)?.message ?? err);
        await e.goOffAir(monitoring).catch(() => { });
        await giveBackMic().catch(() => { });
    }
    changed();
}

/** Gives the mic back when nothing's playing anymore (after a short wait, so the next song doesn't flicker it). */
function releaseWhenIdle() {
    clearTimeout(releaseTimer);
    releaseTimer = setTimeout(() => {
        if (engine && (engine.playing || engine.effectsPlaying || fun().voiceBackwards)) return releaseWhenIdle();
        void release();
    }, 20_000);
}

export async function release() {
    clearTimeout(releaseTimer);
    if (engine?.isOnAir) await engine.goOffAir(monitoring);
    await giveBackMic().catch(() => { });
    if (airState === "on") airState = "off";
    changed();
}

function shuffled(ids: string[], first: string) {
    const rest = ids.filter(id => id !== first);
    for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    return [first, ...rest];
}

async function start(track: Track) {
    current = track;
    changed();
    try {
        const b = await buffer("songs", track);
        if (current !== track) return;
        await airIfInCall();
        getEngine().play(b);
    } catch (err) {
        say(String((err as Error)?.message ?? err), true);
    }
    changed();
}

/** Plays the list from [track] on. */
export function play(track: Track) {
    const ids = tracks("songs").map(t => t.id);
    queue = settings.store.shuffle ? shuffled(ids, track.id) : ids;
    queueIndex = Math.max(0, queue.indexOf(track.id));
    void start(track);
}

export function playAll() {
    const songs = tracks("songs");
    if (!songs.length) return say("Add some songs first.");
    play(settings.store.shuffle ? songs[Math.floor(Math.random() * songs.length)] : songs[0]);
}

const trackById = (id: string) => tracks("songs").find(t => t.id === id);

/** The next song. [auto]: the last one ended by itself (repeat one applies). */
export async function next(auto = false) {
    const repeat = settings.store.repeat as Repeat;
    if (auto && repeat === "one" && current) return start(current);
    let i = queueIndex + 1;
    if (i >= queue.length) {
        if (repeat !== "all" && auto) {
            current = undefined;
            changed();
            releaseWhenIdle();
            return;
        }
        i = 0;
    }
    const t = trackById(queue[i]);
    if (!t) return;
    queueIndex = i;
    await start(t);
}

export async function previous() {
    const e = engine;
    // Like most players: a few seconds in, "previous" restarts the song.
    if (e && e.position() > 4 && current) return e.seek(0);
    const i = queueIndex - 1 < 0 ? queue.length - 1 : queueIndex - 1;
    const t = trackById(queue[i]);
    if (!t) return;
    queueIndex = i;
    await start(t);
}

export function pause(paused: boolean) {
    engine?.pause(paused);
    if (paused) releaseWhenIdle();
    else void airIfInCall();
    changed();
}

export function seek(seconds: number, relative: boolean) {
    if (!engine) return;
    engine.seek(relative ? engine.position() + seconds : seconds);
    changed();
}

export function stop() {
    engine?.stop();
    current = undefined;
    releaseWhenIdle();
    changed();
}

export async function playEffect(track: Track) {
    try {
        const b = await buffer("effects", track);
        await airIfInCall();
        getEngine().effect(b);
        releaseWhenIdle();
    } catch (err) {
        say(String((err as Error)?.message ?? err), true);
    }
    changed();
}

export function stopEffects() {
    engine?.stopEffects();
    changed();
}

export function setMode(repeat: Repeat, shuffle: boolean) {
    settings.store.repeat = repeat;
    if (shuffle !== settings.store.shuffle) {
        settings.store.shuffle = shuffle;
        const ids = tracks("songs").map(t => t.id);
        queue = shuffle && current ? shuffled(ids, current.id) : ids;
        queueIndex = current ? Math.max(0, queue.indexOf(current.id)) : 0;
    }
    changed();
}

export function forgetTrack(id: string) {
    decoded.delete(id);
    if (current?.id === id) stop();
}

/** What the panel shows. */
export function state() {
    return {
        current,
        playing: !!engine?.playing,
        paused: !!engine?.paused,
        position: engine?.position() ?? 0,
        duration: engine?.duration() ?? 0,
        effectsPlaying: engine?.effectsPlaying ?? 0,
        air: airState,
        airError,
        inCall: inVoiceCall(),
        queueLength: queue.length
    };
}

/** Leaving the call: stop sending, give the mic back. */
export function leftCall() {
    if (engine?.isOnAir) void release();
}

export async function shutDown() {
    clearTimeout(releaseTimer);
    monitoring = false;
    await giveBackMic().catch(() => { });
    const e = engine;
    engine = undefined;
    decoded.clear();
    current = undefined;
    airState = "off";
    await e?.close().catch(() => { });
}
