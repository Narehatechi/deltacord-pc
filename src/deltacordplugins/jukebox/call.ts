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
    if (!name || discordId === "default") return "default";
    const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "audioinput");
    // Discord and Chromium name devices slightly differently; match on the shared part.
    const match = inputs.find(d => d.label === name)
        ?? inputs.find(d => d.label && (d.label.includes(name) || name.includes(d.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, ""))));
    return match?.deviceId ?? "default";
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

const setInput = (id: string) => FluxDispatcher.dispatch({ type: "AUDIO_SET_INPUT_DEVICE", id });

/** Points Discord's microphone at the cable, and turns off noise suppression (it would cut the music out). */
export async function takeOverMic(cable: Cable) {
    if (!await DataStore.get<Restore>(RESTORE_KEY)) {
        const restore: Restore = {
            inputDeviceId: MediaEngineStore.getInputDeviceId(),
            noiseSuppression: MediaEngineStore.getNoiseSuppression(),
            noiseCancellation: MediaEngineStore.getNoiseCancellation()
        };
        if (CABLE_OUT.test(discordInputs().find(d => d.id === restore.inputDeviceId)?.name ?? "")) restore.inputDeviceId = "default";
        await DataStore.set(RESTORE_KEY, restore);
    }
    setInput(cable.discordInputId);
    setNoise(false, false);
}

/** Puts back the mic and noise suppression Discord had before the Jukebox. */
export async function giveBackMic() {
    const restore = await DataStore.get<Restore>(RESTORE_KEY);
    if (!restore) return false;
    const exists = discordInputs().some(d => d.id === restore.inputDeviceId);
    setInput(exists ? restore.inputDeviceId : "default");
    setNoise(restore.noiseSuppression, restore.noiseCancellation);
    await DataStore.del(RESTORE_KEY);
    return true;
}

export const inVoiceCall = () => !!SelectedChannelStore.getVoiceChannelId();
