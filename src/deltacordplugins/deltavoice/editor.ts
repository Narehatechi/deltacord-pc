/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The Deltavoice manager: everything about Deltavoice in one window. On the left: you, everyone with a
 * voice, adding someone, everyone else, and the settings. On the right: whatever's picked, to hear and
 * change (main sound, own mix of sounds, pitch).
 */

import { ChannelStore, RelationshipStore, UserStore } from "@webpack/common";

import { button, h, openModal, toast } from "../deltalogger/ui";
import { settings } from "./settings";
import {
    addExtraSound, addToVoiceMix, describeVoice, getLibrary, MAX_EXTRAS, onLibraryChange, pickSoundFile, PITCH_STEP, playSound,
    playVoice, removeExtraSound, removeFromVoiceMix, removeVoice, resetMainSound, setMainSound, setVoice
} from "./sounds";

type Page = { kind: "person"; userId: string; } | { kind: "add"; } | { kind: "everyone"; } | { kind: "settings"; };

const me = () => UserStore.getCurrentUser()?.id ?? "";

const nameOf = (userId: string, fallback = "Someone") => {
    const u = UserStore.getUser(userId);
    return u?.globalName || u?.username || getLibrary().voices[userId]?.name || fallback;
};

const avatarOf = (userId: string) => {
    try {
        return UserStore.getUser(userId)?.getAvatarURL?.(undefined, 64, false) ?? "";
    } catch {
        return "";
    }
};

async function attempt(run: () => Promise<unknown>) {
    try {
        await run();
    } catch (err) {
        toast(`* ${(err as Error)?.message ?? err}`);
    }
}

/** Only real elements: DOM functions print "undefined" for missing ones. */
const parts = (...nodes: (Node | string | null | undefined | false)[]) => nodes.filter((n): n is Node | string => !!n);

function avatar(userId: string) {
    const src = avatarOf(userId);
    return src ? h("img", { class: "dv-avatar", src, alt: "" }) : h("div", { class: "dv-avatar" });
}

function check(label: string, on: boolean, change: (on: boolean) => void, hint?: string) {
    const input = h("input", { type: "checkbox", checked: on });
    input.addEventListener("change", () => change(input.checked));
    return h("label", { class: "dv-check" }, input, h("span", null, h("span", { class: "dv-check-label" }, label), hint && h("span", { class: "dv-hint dv-block" }, hint)));
}

function choice(label: string, value: string, options: [string, string][], change: (v: string) => void) {
    const sel = h("select", { class: "dc-select" }, options.map(([v, l]) => h("option", { value: v, selected: v === value }, l)));
    sel.addEventListener("change", () => change(sel.value));
    return h("label", { class: "dv-field" }, h("span", { class: "dv-check-label" }, label), sel);
}

function range(label: string, value: number, min: number, max: number, step: number, show: (v: number) => string, change: (v: number) => void) {
    const out = h("span", { class: "dv-value" }, show(value));
    const input = h("input", { class: "dv-range", type: "range", min: String(min), max: String(max), step: String(step), value: String(value) });
    input.addEventListener("input", () => { out.textContent = show(Number(input.value)); });
    input.addEventListener("change", () => change(Number(input.value)));
    return h("label", { class: "dv-field" }, h("span", { class: "dv-check-label" }, label), input, out);
}

/** One person's voice (or yours): main sound, own mix, pitch. */
function personPage(userId: string) {
    const mine = userId === me();
    const name = mine ? "You" : nameOf(userId);
    const voice = getLibrary().voices[userId];
    const pitch = voice?.pitch ?? 1;
    const setPitch = (p: number) => attempt(async () => {
        await setVoice(userId, nameOf(userId), { pitch: p });
        playVoice(userId, true);
    });

    return h("div", null,
        h("div", { class: "dv-person-head" },
            avatar(userId),
            h("div", { class: "dv-grow" },
                h("div", { class: "dv-title" }, mine ? "YOUR VOICE" : name),
                h("div", { class: "dv-hint" }, voice
                    ? `* ${describeVoice(voice)}.`
                    : settings.store.everyone === "sound"
                        ? "* No voice of their own yet: uses your text sound, like everyone else."
                        : `* No voice yet, so ${mine ? "your" : "their"} messages type out silently.`)),
            button("▶ Play", () => playVoice(userId, true), "primary")
        ),

        h("div", { class: "dv-section" },
            h("div", { class: "dv-heading" }, "MAIN SOUND"),
            h("div", { class: "dv-row" },
                h("span", { class: "dv-row-name" }, voice?.sound?.name ?? (voice ? "Your text sound" : "None")),
                voice?.sound && button("Play", () => playSound(voice.sound!.id)),
                button(voice?.sound ? "Replace" : "Pick a sound file", () => void attempt(async () => {
                    const file = await pickSoundFile();
                    if (!file) return;
                    await setVoice(userId, nameOf(userId), { file });
                    playVoice(userId, true);
                    toast(`* ${name}: ${file.name}`);
                }), voice?.sound ? "secondary" : "primary"),
                voice?.sound && button("Clear", () => void attempt(() => setVoice(userId, nameOf(userId), { clearSound: true })), "danger")
            )
        ),

        h("div", { class: "dv-section" },
            h("div", { class: "dv-heading" }, `${mine ? "MY" : "THEIR"} OWN MIX (${voice?.mix?.length ?? 0} of ${MAX_EXTRAS})`),
            h("div", { class: "dv-hint" }, `Each letter plays one of these or the main sound, at random. Only ${mine ? "you use" : `${name} uses`} them.`),
            (voice?.mix ?? []).map(e => h("div", { class: "dv-row" },
                h("span", { class: "dv-row-name" }, e.name),
                button("Play", () => playSound(e.id)),
                button("Remove", () => void attempt(() => removeFromVoiceMix(userId, e.id)), "danger"))),
            h("div", { class: "dc-buttons" },
                Object.assign(button("+ Add a sound", () => void attempt(async () => {
                    const file = await pickSoundFile();
                    if (!file) return;
                    await addToVoiceMix(userId, nameOf(userId), file);
                    toast(`* Added to ${mine ? "your" : `${name}'s`} mix: ${file.name}`);
                })), { disabled: (voice?.mix?.length ?? 0) >= MAX_EXTRAS }))
        ),

        h("div", { class: "dv-section" },
            h("div", { class: "dv-heading" }, "PITCH"),
            range("Pitch", pitch, 0.5, 2, 0.05, v => `${v.toFixed(2)}×`, v => void setPitch(v)),
            h("div", { class: "dc-buttons" },
                button("Lower", () => void setPitch(Math.round((pitch - PITCH_STEP) * 100) / 100)),
                button("Normal", () => void setPitch(1)),
                button("Higher", () => void setPitch(Math.round((pitch + PITCH_STEP) * 100) / 100)))
        ),

        voice && h("div", { class: "dc-buttons" },
            button(mine ? "Take my voice away" : "Take their voice away", () => void attempt(async () => {
                await removeVoice(userId);
                toast(mine ? "* You have no voice now." : `* ${name} has no voice now.`);
            }), "danger"))
    );
}

/** People you might want to give a voice: friends and DMs, searchable. */
function candidates(): string[] {
    const ids = new Set<string>();
    try {
        for (const id of ChannelStore.getDMUserIds?.() ?? []) ids.add(id);
    } catch { /* not loaded */ }
    try {
        for (const id of RelationshipStore.getFriendIDs?.() ?? []) ids.add(id);
    } catch { /* not loaded */ }
    ids.delete(me());
    return [...ids].filter(id => UserStore.getUser(id) && !getLibrary().voices[id]);
}

function addPage(go: (p: Page) => void) {
    const list = h("div", { class: "dv-people" });
    const search = h("input", { class: "dc-input dv-search", type: "search", placeholder: "Search your friends and DMs" });
    const all = candidates().map(id => ({ id, name: nameOf(id), user: UserStore.getUser(id)?.username ?? "" }))
        .sort((a, b) => a.name.localeCompare(b.name));
    const draw = () => {
        const q = search.value.trim().toLowerCase();
        const found = all.filter(p => !q || p.name.toLowerCase().includes(q) || p.user.toLowerCase().includes(q)).slice(0, 60);
        list.replaceChildren(...(found.length
            ? found.map(p => h("button", {
                class: "dv-person", type: "button", onclick: () => void attempt(async () => {
                    await setVoice(p.id, p.name, {});
                    go({ kind: "person", userId: p.id });
                })
            }, avatar(p.id), h("span", { class: "dv-row-name" }, p.name), h("span", { class: "dv-row-detail" }, "+ Give a voice")))
            : [h("div", { class: "dv-hint" }, q ? "Nobody by that name. You can also right-click anyone in a chat and choose \"Deltavoice voice for …\"." : "Everyone you know already has a voice.")]));
    };
    search.addEventListener("input", draw);
    draw();
    setTimeout(() => search.focus(), 50);
    return h("div", null,
        h("div", { class: "dv-title" }, "ADD SOMEONE"),
        h("div", { class: "dv-hint", style: "margin-bottom:10px" }, "Pick someone to give a voice. Then choose their sound, mix and pitch."),
        search, list);
}

function everyonePage(redraw: () => void) {
    const lib = getLibrary();
    const on = settings.store.everyone === "sound";
    return h("div", null,
        h("div", { class: "dv-title" }, "EVERYONE ELSE"),
        h("div", { class: "dv-section" },
            check("Give everyone else my text sound", on, v => { settings.store.everyone = v ? "sound" : "silent"; redraw(); },
                "Off: only people you give a voice make sound. On: everyone else uses the text sound and mix below.")),
        h("div", { class: "dv-section" },
            h("div", { class: "dv-heading" }, "TEXT SOUND"),
            h("div", { class: "dv-hint" }, "Also used by people you give a voice without picking a sound for them."),
            h("div", { class: "dv-row" },
                h("span", { class: "dv-row-name" }, lib.main?.name ?? "Deltacord's blip"),
                button("Play", () => playVoice(undefined, true)),
                button(lib.main ? "Replace" : "Pick a sound file", () => void attempt(async () => {
                    const file = await pickSoundFile();
                    if (!file) return;
                    await setMainSound(file);
                    playVoice(undefined, true);
                    toast(`* Text sound: ${file.name}`);
                }), "primary"))
        ),
        h("div", { class: "dv-section" },
            h("div", { class: "dv-heading" }, `TEXT SOUND MIX (${lib.extras.length} of ${MAX_EXTRAS})`),
            h("div", { class: "dv-hint" }, "Each letter plays one of these or the text sound, at random."),
            lib.extras.map(e => h("div", { class: "dv-row" },
                h("span", { class: "dv-row-name" }, e.name),
                button("Play", () => playSound(e.id)),
                button("Remove", () => void attempt(() => removeExtraSound(e.id)), "danger"))),
            h("div", { class: "dc-buttons" },
                Object.assign(button("+ Add a sound", () => void attempt(async () => {
                    const file = await pickSoundFile();
                    if (!file) return;
                    await addExtraSound(file);
                    toast(`* Added to the mix: ${file.name}`);
                })), { disabled: lib.extras.length >= MAX_EXTRAS }),
                (lib.main || lib.extras.length > 0) && button("Back to Deltacord's blip", () => void attempt(resetMainSound), "danger"))
        )
    );
}

function settingsPage(redraw: () => void) {
    const s = settings.store;
    const set = (key: "own" | "asterisk" | "flash" | "sound" | "whileTyping") => (v: boolean) => {
        s[key] = v;
        redraw();
    };
    return h("div", null,
        h("div", { class: "dv-title" }, "SETTINGS"),
        h("div", { class: "dv-section" },
            h("div", { class: "dv-heading" }, "TYPING"),
            choice("Speed", s.speed, [["slowest", "Slowest (10 a second)"], ["slow", "Slow (15 a second)"], ["normal", "Normal (20 a second)"], ["fast", "Fast (30 a second)"]], v => { s.speed = v; }),
            check("My own messages type out too", s.own, set("own")),
            check("\"* \" before every message", s.asterisk, set("asterisk")),
            check("Flash when a message starts", s.flash, set("flash"))
        ),
        h("div", { class: "dv-section" },
            h("div", { class: "dv-heading" }, "SOUND"),
            check("Play text sounds", s.sound, set("sound")),
            range("Volume", s.volume, 0, 100, 5, v => `${v}%`, v => { s.volume = v; playVoice(me(), true); }),
            choice("Pitch wobble", s.wobble, [["off", "Off"], ["subtle", "Subtle"], ["strong", "Strong"]], v => { s.wobble = v; playVoice(me(), true); }),
            check("Play my sound as I type in the message box", s.whileTyping, set("whileTyping"))
        )
    );
}

let closeOpen: (() => void) | undefined;

/** Opens the manager, on a person's voice if one is given. */
export function openManager(focus?: { userId: string; name?: string; }) {
    closeOpen?.();
    let page: Page = { kind: "person", userId: focus?.userId ?? me() };
    const side = h("nav", { class: "dv-side" });
    const main = h("div", { class: "dv-main" });
    const go = (p: Page) => {
        page = p;
        draw();
    };
    const sideItem = (label: string, p: Page, active: boolean, extra?: Node) =>
        h("button", { class: `dv-side-item${active ? " dv-active" : ""}`, type: "button", onclick: () => go(p) }, ...parts(extra, h("span", { class: "dv-row-name" }, label)));

    const draw = () => {
        const voices = Object.keys(getLibrary().voices).filter(id => id !== me());
        // Someone opened from a right-click shows in the list even before they have a voice.
        if (focus && focus.userId !== me() && !voices.includes(focus.userId)) voices.push(focus.userId);
        voices.sort((a, b) => nameOf(a, focus?.name).localeCompare(nameOf(b, focus?.name)));
        const isPerson = (id: string) => page.kind === "person" && page.userId === id;
        side.replaceChildren(
            sideItem("You", { kind: "person", userId: me() }, isPerson(me()), avatar(me())),
            h("div", { class: "dv-heading dv-side-heading" }, `VOICES (${Object.keys(getLibrary().voices).filter(id => id !== me()).length})`),
            ...voices.map(id => sideItem(nameOf(id, focus?.name), { kind: "person", userId: id }, isPerson(id), avatar(id))),
            sideItem("+ Add someone", { kind: "add" }, page.kind === "add"),
            h("div", { class: "dv-side-gap" }),
            sideItem("Everyone else", { kind: "everyone" }, page.kind === "everyone"),
            sideItem("Settings", { kind: "settings" }, page.kind === "settings")
        );
        const scroll = main.scrollTop;
        main.replaceChildren(
            page.kind === "person" ? personPage(page.userId)
                : page.kind === "add" ? addPage(go)
                    : page.kind === "everyone" ? everyonePage(draw)
                        : settingsPage(draw));
        main.scrollTop = scroll;
    };
    draw();
    const stop = onLibraryChange(() => { if (page.kind !== "add") draw(); });
    closeOpen = openModal("DELTAVOICE", h("div", { class: "dv-manager" }, side, main), {
        wide: true,
        onClose: () => {
            stop();
            closeOpen = undefined;
        }
    });
}

export const openSounds = () => openManager();
export const openVoiceEditor = (userId: string, name: string) => openManager({ userId, name });
