/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Deltavoice's text sounds: Deltacord's blip, your own main sound, a mix of extra sounds (one at random
 * for each letter), and a voice of their own for anyone you like (a sound and/or a pitch).
 * Sound files are kept in Deltacord's own storage, so they stay after a restart.
 */

import * as DataStore from "@api/DataStore";

import blipBase64 from "file://blip.wav?base64";
import { settings } from "./settings";

export interface SoundRef {
    id: string;
    name: string;
}

export interface Voice {
    /** Their name when the voice was set (for the list). */
    name: string;
    sound?: SoundRef;
    /** More sounds just for them: each letter plays one of these or their main sound, at random. */
    mix?: SoundRef[];
    /** 0.5 (low) to 2 (high); 1 is normal. */
    pitch?: number;
}

interface Library {
    main?: SoundRef;
    extras: SoundRef[];
    voices: Record<string, Voice>;
}

const LIBRARY_KEY = "Deltavoice_library";
const FILE_KEY = (id: string) => `Deltavoice_sound_${id}`;
export const MAX_SOUND = 2 * 1024 * 1024;
export const MAX_EXTRAS = 15;
export const PITCH_STEP = 0.15;
/** At most one sound this often (ms): about every frame, like the game's text voice. */
const SOUND_GAP = 30;
const WOBBLE = { off: 0, subtle: 0.05, strong: 0.14 } as const;

let library: Library = { extras: [], voices: {} };
const listeners = new Set<() => void>();
let ctx: AudioContext | undefined;
const buffers = new Map<string, Promise<AudioBuffer | undefined>>();
let lastSound = 0;
let lastMixed = -1;

export const getLibrary = () => library;

export function onLibraryChange(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
}

async function save() {
    await DataStore.set(LIBRARY_KEY, library);
    listeners.forEach(fn => fn());
}

export async function loadLibrary() {
    const saved = await DataStore.get<Library>(LIBRARY_KEY);
    library = { extras: [], voices: {}, ...(saved ?? {}) };
    listeners.forEach(fn => fn());
}

function audio() {
    ctx ??= new AudioContext({ latencyHint: "interactive" });
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
}

function base64ToBuffer(b64: string) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
}

/** A sound, decoded once. "blip" is Deltacord's own. */
function buffer(id: string) {
    let p = buffers.get(id);
    if (!p) {
        p = (async () => {
            const data = id === "blip" ? base64ToBuffer(blipBase64) : await DataStore.get<ArrayBuffer>(FILE_KEY(id));
            if (!data) return undefined;
            return audio().decodeAudioData(data.slice(0));
        })().catch(() => undefined);
        buffers.set(id, p);
    }
    return p;
}

/** Loads the sounds now, so the first letter isn't silent. */
export function preload() {
    void buffer(library.main?.id ?? "blip");
    for (const e of library.extras) void buffer(e.id);
    for (const v of Object.values(library.voices)) for (const e of v.mix ?? []) void buffer(e.id);
}

/** One of several sounds at random, never the same one twice running. */
function pick(ids: string[]) {
    if (ids.length === 1) return ids[0];
    let i = Math.floor(Math.random() * ids.length);
    if (i === lastMixed) i = (i + 1) % ids.length;
    lastMixed = i;
    return ids[i];
}

/** The sound for a letter: the person's own, or the main sound (mixed with the extras, never the same twice running). */
function soundFor(userId?: string) {
    const voice = userId ? library.voices[userId] : undefined;
    // Their own sounds: their main one and their own mix.
    const own = [voice?.sound, ...(voice?.mix ?? [])].filter((s): s is SoundRef => !!s).map(s => s.id);
    if (own.length) return pick(own);
    return pick([library.main?.id ?? "blip", ...library.extras.map(e => e.id)]);
}

const pitchOf = (userId?: string) => Math.min(2, Math.max(0.5, (userId && library.voices[userId]?.pitch) || 1));

/** Plays someone's text voice once (at most one sound per frame, so fast text doesn't pile up). */
export function playVoice(userId?: string, force = false) {
    if (!force && settings.store.sound === false) return;
    const now = performance.now();
    if (!force && now - lastSound < SOUND_GAP) return;
    // Everyone starts with no voice: only people you've given one make sound (unless you chose otherwise).
    if (!force && settings.store.everyone !== "sound" && !(userId && library.voices[userId])) return;
    lastSound = now;
    const id = soundFor(userId);
    const amount = WOBBLE[settings.store.wobble as keyof typeof WOBBLE] ?? WOBBLE.subtle;
    // A little random pitch on each letter, so it sounds spoken rather than stamped.
    const rate = Math.min(2, Math.max(0.5, pitchOf(userId) * (1 + (Math.random() * 2 - 1) * amount)));
    void buffer(id).then(b => {
        if (!b) return;
        const a = audio();
        const source = a.createBufferSource();
        source.buffer = b;
        source.playbackRate.value = rate;
        const gain = a.createGain();
        gain.gain.value = (settings.store.volume ?? 60) / 100;
        source.connect(gain).connect(a.destination);
        source.start();
    });
}

/** Asks for a sound file. Returns undefined if nothing was picked. */
export function pickSoundFile(): Promise<File | undefined> {
    return new Promise(resolve => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "audio/*,.wav,.mp3,.ogg";
        input.style.display = "none";
        input.addEventListener("change", () => {
            resolve(input.files?.[0]);
            input.remove();
        });
        input.addEventListener("cancel", () => {
            resolve(undefined);
            input.remove();
        });
        document.body.append(input);
        input.click();
    });
}

/** Keeps a picked sound file. Checks it's short and really a sound. */
async function keep(file: File): Promise<SoundRef> {
    if (file.size > MAX_SOUND) throw new Error("That sound is over 2 MB; it should be short.");
    const data = await file.arrayBuffer();
    try {
        await audio().decodeAudioData(data.slice(0));
    } catch {
        throw new Error("That file isn't a sound Deltacord can play (WAV, MP3 or OGG).");
    }
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    await DataStore.set(FILE_KEY(id), data);
    return { id, name: file.name.replace(/\.[a-z0-9]{2,4}$/i, "") };
}

async function drop(ref?: SoundRef) {
    if (!ref) return;
    buffers.delete(ref.id);
    await DataStore.del(FILE_KEY(ref.id));
}

export async function setMainSound(file: File) {
    const ref = await keep(file);
    await drop(library.main);
    library.main = ref;
    await save();
    return ref;
}

/** Back to Deltacord's blip (and no mix). */
export async function resetMainSound() {
    await drop(library.main);
    for (const e of library.extras) await drop(e);
    library.main = undefined;
    library.extras = [];
    await save();
}

export async function addExtraSound(file: File) {
    if (library.extras.length >= MAX_EXTRAS) throw new Error(`The mix holds up to ${MAX_EXTRAS} sounds.`);
    const ref = await keep(file);
    library.extras = [...library.extras, ref];
    await save();
    return ref;
}

export async function removeExtraSound(id: string) {
    const ref = library.extras.find(e => e.id === id);
    library.extras = library.extras.filter(e => e.id !== id);
    await drop(ref);
    await save();
}

export function playSound(id: string) {
    void buffer(id).then(b => {
        if (!b) return;
        const a = audio();
        const s = a.createBufferSource();
        s.buffer = b;
        s.connect(a.destination);
        s.start();
    });
}

/** Sets (or changes) someone's voice: a new sound file and/or a pitch. */
export async function setVoice(userId: string, name: string, change: { file?: File; pitch?: number; clearSound?: boolean; }) {
    const voice: Voice = { ...(library.voices[userId] ?? {}), name };
    if (change.clearSound) {
        await drop(voice.sound);
        voice.sound = undefined;
    }
    if (change.file) {
        const ref = await keep(change.file);
        await drop(voice.sound);
        voice.sound = ref;
    }
    if (change.pitch != null && isFinite(change.pitch)) voice.pitch = Math.round(Math.min(2, Math.max(0.5, change.pitch)) * 100) / 100;
    library.voices = { ...library.voices, [userId]: voice };
    await save();
    return voice;
}

/** Adds a sound to someone's own mix. */
export async function addToVoiceMix(userId: string, name: string, file: File) {
    const voice: Voice = { ...(library.voices[userId] ?? {}), name };
    if ((voice.mix ?? []).length >= MAX_EXTRAS) throw new Error(`A mix holds up to ${MAX_EXTRAS} extra sounds.`);
    const ref = await keep(file);
    voice.mix = [...(voice.mix ?? []), ref];
    library.voices = { ...library.voices, [userId]: voice };
    await save();
    return ref;
}

export async function removeFromVoiceMix(userId: string, soundId: string) {
    const voice = library.voices[userId];
    if (!voice) return;
    const ref = voice.mix?.find(e => e.id === soundId);
    library.voices = { ...library.voices, [userId]: { ...voice, mix: (voice.mix ?? []).filter(e => e.id !== soundId) } };
    await drop(ref);
    await save();
}

export async function removeVoice(userId: string) {
    const voice = library.voices[userId];
    if (!voice) return false;
    await drop(voice.sound);
    for (const e of voice.mix ?? []) await drop(e);
    const { [userId]: _, ...rest } = library.voices;
    library.voices = rest;
    await save();
    return true;
}

export const describeVoice = (v?: Voice) => !v
    ? "no voice"
    : `${v.sound ? `sound "${v.sound.name}"` : "your text sound"}${v.mix?.length ? ` + ${v.mix.length} more mixed in` : ""}${v.pitch && v.pitch !== 1 ? `, pitch ${v.pitch}` : ""}`;

export async function closeAudio() {
    buffers.clear();
    const a = ctx;
    ctx = undefined;
    await a?.close().catch(() => { });
}
