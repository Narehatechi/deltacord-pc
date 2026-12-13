/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Deltavoice's windows, like the mobile ones: your text sounds (the main sound and the mix), and a
 * person's own voice (a sound and/or a pitch).
 */

import { UserStore } from "@webpack/common";

import { button, h, openModal, toast } from "../deltalogger/ui";
import {
    addExtraSound, addToVoiceMix, describeVoice, getLibrary, MAX_EXTRAS, onLibraryChange, pickSoundFile, PITCH_STEP, playSound,
    playVoice, removeExtraSound, removeFromVoiceMix, removeVoice, resetMainSound, setMainSound, setVoice
} from "./sounds";

const nameOf = (userId: string, fallback: string) => {
    const u = UserStore.getUser(userId);
    return u?.globalName || u?.username || fallback;
};

async function attempt(run: () => Promise<unknown>) {
    try {
        await run();
    } catch (err) {
        toast(`* ${(err as Error)?.message ?? err}`);
    }
}

/** A person's voice, in one place: hear it, pick a sound file, make it higher or lower, or reset it. */
export function openVoiceEditor(userId: string, fallbackName: string) {
    const name = nameOf(userId, fallbackName);
    const mine = userId === UserStore.getCurrentUser()?.id;
    const body = h("div");
    let stop = () => { };
    const draw = () => {
        const voice = getLibrary().voices[userId];
        const pitch = voice?.pitch ?? 1;
        const change = (by: number) => attempt(async () => {
            await setVoice(userId, name, { pitch: pitch + by });
            playVoice(userId, true);
        });
        body.replaceChildren(
            h("p", { class: "dv-hint", style: "margin:0 0 14px;font-size:14px;color:#ddd" },
                voice ? `* ${describeVoice(voice)}.` : "* No voice yet (silent, unless you chose to use your text sound for everyone). Pick a sound or change the pitch to give them one."),
            h("div", { class: "dc-buttons" },
                button("Play", () => playVoice(userId, true), "primary"),
                button("Pick a sound file", () => void attempt(async () => {
                    const file = await pickSoundFile();
                    if (!file) return;
                    await setVoice(userId, name, { file });
                    playVoice(userId, true);
                    toast(`* ${name}: ${file.name}`);
                }))
            ),
            h("div", { class: "dc-buttons" },
                button(`Higher (now ${pitch})`, () => void change(PITCH_STEP)),
                button(`Lower (now ${pitch})`, () => void change(-PITCH_STEP))
            ),
            h("div", { class: "dv-section", style: "margin-top:14px" },
                h("div", { class: "dv-heading" }, `${mine ? "MY" : "THEIR"} OWN MIX (${voice?.mix?.length ?? 0})`),
                h("div", { class: "dv-hint" }, `More sounds just for ${mine ? "you" : name}: each letter plays one of them or ${mine ? "your" : "their"} main sound, at random. Nobody else uses them.`),
                (voice?.mix ?? []).map(e => h("div", { class: "dv-row" },
                    h("span", { class: "dv-row-name" }, e.name),
                    button("Play", () => playSound(e.id)),
                    button("Remove", () => void attempt(() => removeFromVoiceMix(userId, e.id)), "danger"))),
                h("div", { class: "dc-buttons" },
                    button("Add a sound to the mix", () => void attempt(async () => {
                        const file = await pickSoundFile();
                        if (!file) return;
                        await addToVoiceMix(userId, name, file);
                        toast(`* Added to ${mine ? "your" : `${name}'s`} mix: ${file.name}`);
                    })))
            ),
            voice && h("div", { class: "dc-buttons" },
                button("Take their voice away", () => void attempt(async () => {
                    await removeVoice(userId);
                    toast(`* ${name} has no voice now.`);
                }), "danger"))
        );
    };
    draw();
    stop = onLibraryChange(draw);
    playVoice(userId, true);
    openModal(mine ? "YOUR VOICE" : `${name.toUpperCase()}'S VOICE`, body, { onClose: () => stop() });
}

/** Your text sounds: the main one, the mix, and everyone's own voices. */
export function openSounds() {
    const body = h("div");
    const draw = () => {
        const lib = getLibrary();
        const voices = Object.entries(lib.voices);
        body.replaceChildren(
            h("div", { class: "dv-section" },
                h("div", { class: "dv-heading" }, "TEXT SOUND"),
                h("div", { class: "dv-hint" }, "Used for people you give a voice without picking a sound, and for everyone else if Deltavoice's \"People you haven't given a voice\" setting is on \"My text sound and mix\" (it starts silent)."),
                h("div", { class: "dv-row" },
                    h("span", { class: "dv-row-name" }, lib.main?.name ?? "Deltacord's blip"),
                    button("Play", () => playVoice(undefined, true))),
                h("div", { class: "dc-buttons" },
                    button("Pick a sound file", () => void attempt(async () => {
                        const file = await pickSoundFile();
                        if (!file) return;
                        await setMainSound(file);
                        playVoice(undefined, true);
                        toast(`* Text sound: ${file.name}`);
                    }), "primary"),
                    (lib.main || lib.extras.length > 0) && button("Back to Deltacord's blip", () => void attempt(resetMainSound), "danger"))
            ),
            h("div", { class: "dv-section" },
                h("div", { class: "dv-heading" }, `SOUND MIX (${lib.extras.length ? lib.extras.length + 1 : 0})`),
                h("div", { class: "dv-hint" }, "Add a few sounds and each letter plays one of them at random, along with the main one."),
                lib.extras.map(e => h("div", { class: "dv-row" },
                    h("span", { class: "dv-row-name" }, e.name),
                    button("Play", () => playSound(e.id)),
                    button("Remove", () => void attempt(() => removeExtraSound(e.id)), "danger"))),
                h("div", { class: "dc-buttons" },
                    Object.assign(button("Add another sound", () => void attempt(async () => {
                        const file = await pickSoundFile();
                        if (!file) return;
                        await addExtraSound(file);
                        toast(`* Added to the mix: ${file.name}`);
                    })), { disabled: lib.extras.length >= MAX_EXTRAS }))
            ),
            h("div", { class: "dv-section" },
                h("div", { class: "dv-heading" }, `VOICES FOR PEOPLE (${voices.length})`),
                voices.length
                    ? voices.map(([id, v]) => h("div", { class: "dv-row" },
                        h("span", { class: "dv-row-name" }, nameOf(id, v.name)),
                        h("span", { class: "dv-row-detail" }, describeVoice(v)),
                        button("Edit", () => openVoiceEditor(id, v.name))))
                    : h("div", { class: "dv-hint" }, "Nobody yet. Right-click someone (or their message) and choose \"Deltavoice voice\", or type /voice."),
            ),
            h("div", { class: "dv-hint" },
                "Only new messages in the chat you're looking at type out, one at a time like dialogue. Switching chats skips to the end, like pressing the button in the game. Sounds are kept in Deltacord, up to 2 MB each.")
        );
    };
    draw();
    const stop = onLibraryChange(draw);
    openModal("DELTAVOICE", body, { wide: true, onClose: stop });
}
