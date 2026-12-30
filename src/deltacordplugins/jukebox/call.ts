/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Switching Discord's microphone to the virtual cable while the Jukebox plays, and back afterwards.
 *
 * What it changes is written down first (in Deltacord's own storage), so if Discord closes or crashes
 * mid-song, the next start puts your real mic and noise suppression back.
 */

import * as DataStore from "@api/DataStore";
import { findByPropsLazy } from "@webpack";
import { FluxDispatcher, MediaEngineStore, SelectedChannelStore } from "@webpack/common";

const RESTORE_KEY = "Jukebox_restore";

interface Restore {
    inputDeviceId: string;
    noiseSuppression: boolean;
    noiseCancellation: boolean;
    // Saved by newer versions only.
    echoCancellation?: boolean;
    automaticGainControl?: boolean;
    mode?: string;
    modeOptions?: Record<string, unknown>;
}

const AudioActions = findByPropsLazy("setNoiseCancellation", "setNoiseSuppression");

const CABLE_IN = /cable input/i;
const CABLE_OUT = /cable output/i;

export interface Cable {
    /** Where the Jukebox plays the mix (the browser's id for "CABLE Input"). */
    sinkId: string;
    /** What Discord should use as its microphone (Discord's id for "CABLE Output"). */
    discordInputId: string;
}

function discordInputs() {
    return Object.values(MediaEngineStore.getInputDevices() ?? {});
}

/** The cable's two ends, or undefined if VB-CABLE isn't installed. */
export async function findCable(): Promise<Cable | undefined> {
    const discordInput = discordInputs().find(d => CABLE_OUT.test(d.name));
    if (!discordInput) return undefined;
    const outputs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "audiooutput");
    const sink = outputs.find(d => CABLE_IN.test(d.label));
    return sink ? { sinkId: sink.deviceId, discordInputId: discordInput.id } : undefined;
}

/** Asks for the mic once, so device names (labels) can be read. */
export async function unlockDeviceNames() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    if (devices.some(d => d.label)) return;
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach(t => t.stop());
}

/** The browser's id for the mic Discord is using now (before the Jukebox switches it). */
export async function realMicId(): Promise<string> {
    const saved = await DataStore.get<Restore>(RESTORE_KEY);
    const discordId = saved?.inputDeviceId ?? MediaEngineStore.getInputDeviceId();
    const name = discordInputs().find(d => d.id === discordId)?.name;
    const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "audioinput");
    // Never the cable itself (your voice would be the music going round in a loop, and the mic silent).
    const notCable = inputs.filter(d => !CABLE_OUT.test(d.label) && d.deviceId !== "communications");
    const fallback = () => {
        const def = inputs.find(d => d.deviceId === "default");
        if (def && !CABLE_OUT.test(def.label)) return "default";
        return notCable.find(d => d.deviceId !== "default")?.deviceId ?? "default";
    };
    if (!name || discordId === "default" || CABLE_OUT.test(name)) return fallback();
    // Discord and Chromium name devices slightly differently; match on the shared part.
    const match = notCable.find(d => d.label === name)
        ?? notCable.find(d => d.label && (d.label.includes(name) || name.includes(d.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, ""))));
    return match?.deviceId ?? fallback();
}

/** The browser's id for the speakers or headset Discord plays through, so you hear yourself there too. */
export async function realSpeakerId(): Promise<string> {
    const discordId = MediaEngineStore.getOutputDeviceId();
    const name = Object.values(MediaEngineStore.getOutputDevices() ?? {}).find(d => d.id === discordId)?.name;
    if (!name || discordId === "default") return "";
    const outputs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "audiooutput" && !CABLE_IN.test(d.label));
    const match = outputs.find(d => d.label === name)
        ?? outputs.find(d => d.label && (d.label.includes(name) || name.includes(d.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, ""))));
    return match?.deviceId ?? "";
}

function setNoise(suppression: boolean, cancellation: boolean) {
    try {
        AudioActions.setNoiseSuppression(suppression);
        AudioActions.setNoiseCancellation(cancellation);
    } catch {
        FluxDispatcher.dispatch({ type: "AUDIO_SET_NOISE_SUPPRESSION", enabled: suppression });
        FluxDispatcher.dispatch({ type: "AUDIO_SET_NOISE_CANCELLATION", enabled: cancellation });
    }
}

function call(name: string, args: unknown[], fallback: () => void) {
    const fn = (AudioActions as Record<string, unknown>)?.[name];
    if (typeof fn === "function") {
        try {
            fn.apply(AudioActions, args);
            return;
        } catch {
            // Fall through to the plain event.
        }
    }
    fallback();
}

const setEcho = (enabled: boolean) => call("setEchoCancellation", [enabled], () => FluxDispatcher.dispatch({ type: "AUDIO_SET_ECHO_CANCELLATION", enabled }));
const setGain = (enabled: boolean) => call("setAutomaticGainControl", [enabled], () => FluxDispatcher.dispatch({ type: "AUDIO_SET_AUTOMATIC_GAIN_CONTROL", enabled }));
const setVoiceMode = (mode: string, options: Record<string, unknown>) =>
    call("setMode", [mode, options], () => FluxDispatcher.dispatch({ type: "AUDIO_SET_MODE", context: "default", mode, options }));

const setInput = (id: string) => FluxDispatcher.dispatch({ type: "AUDIO_SET_INPUT_DEVICE", id });

/**
 * Points Discord's microphone at the cable, and turns off everything in Discord that's made for voices
 * and cuts music out:
 * - noise suppression and Krisp, which treat music as noise;
 * - echo cancellation, which removes anything that also plays from your speakers (and you hear the music too);
 * - automatic gain, which keeps turning quiet music down further;
 * - voice activity detection (Krisp's, and the sensitivity slider), which stops sending when no one's talking.
 * Push to talk becomes voice activity while the Jukebox is on, so the music goes out without holding a key.
 */
export async function takeOverMic(cable: Cable) {
    if (!await DataStore.get<Restore>(RESTORE_KEY)) {
        const restore: Restore = {
            inputDeviceId: MediaEngineStore.getInputDeviceId(),
            noiseSuppression: MediaEngineStore.getNoiseSuppression(),
            noiseCancellation: MediaEngineStore.getNoiseCancellation(),
            echoCancellation: MediaEngineStore.getEchoCancellation(),
            automaticGainControl: MediaEngineStore.getAutomaticGainControl(),
            mode: MediaEngineStore.getMode(),
            modeOptions: { ...MediaEngineStore.getModeOptions() }
        };
        if (CABLE_OUT.test(discordInputs().find(d => d.id === restore.inputDeviceId)?.name ?? "")) restore.inputDeviceId = "default";
        await DataStore.set(RESTORE_KEY, restore);
    }
    setInput(cable.discordInputId);
    setNoise(false, false);
    setEcho(false);
    setGain(false);
    setVoiceMode("VOICE_ACTIVITY", { ...MediaEngineStore.getModeOptions(), threshold: -100, autoThreshold: false, vadUseKrisp: false });
}

/** Puts back the mic and noise suppression Discord had before the Jukebox. */
export async function giveBackMic() {
    const restore = await DataStore.get<Restore>(RESTORE_KEY);
    if (!restore) return false;
    const exists = discordInputs().some(d => d.id === restore.inputDeviceId);
    setInput(exists ? restore.inputDeviceId : "default");
    setNoise(restore.noiseSuppression, restore.noiseCancellation);
    if (restore.echoCancellation !== undefined) setEcho(restore.echoCancellation);
    if (restore.automaticGainControl !== undefined) setGain(restore.automaticGainControl);
    if (restore.mode && restore.modeOptions) setVoiceMode(restore.mode, restore.modeOptions);
    await DataStore.del(RESTORE_KEY);
    return true;
}

export const inVoiceCall = () => !!SelectedChannelStore.getVoiceChannelId();
