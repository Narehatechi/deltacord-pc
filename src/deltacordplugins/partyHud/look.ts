/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Everything about how the party HUD looks, as one saved "look". The editor changes it; the HUD and
 * the join/leave lines read it many times a second, so a change shows straight away.
 *
 * Sizes stay on whole pixels, and text only comes in 16, 32 or 48px (the sizes Determination Mono is
 * sharp at), so nothing ends up blurry.
 */

import { settings } from "./settings";

export type Place = "top-left" | "top-right" | "bottom-left" | "bottom-right" | "bottom" | "top" | "left" | "right" | "free";

export interface Look {
    /** How big the whole party (and its lines) is drawn: 1 is as set, 2 twice as big. Always a size that keeps the text sharp. */
    scale: number;

    // Where
    place: Place;
    /** For "free": where the middle of the party sits, in % of the screen. */
    x: number;
    y: number;
    direction: "row" | "column";
    /** Distance from the edge of the screen. */
    edge: number;
    gap: number;
    maxShown: number;
    order: "joined" | "you-first" | "talking" | "name";
    hideSelf: boolean;

    // Panels
    /** "inline": one slim row per person (avatar, name, bar). "stacked": the name above the HP bar, like a battle panel. */
    rowStyle: "inline" | "stacked";
    /** 0: as wide as the name. */
    width: number;
    padding: number;
    border: number;
    panelColor: string;
    panelOpacity: number;
    borderColor: string;
    talkEffect: "lift" | "glow" | "both" | "none";
    /** Seconds without talking before a panel fades; 0 never. */
    idleFade: number;
    idleOpacity: number;

    // Avatars
    /** 0: no avatar. */
    avatar: number;
    avatarShape: "square" | "circle";
    avatarBorder: boolean;

    // Names
    textSize: 16 | 32 | 48;
    font: "determination" | "discord";
    capitals: boolean;
    nameColor: "person" | "white" | "role";

    // HP
    showHp: boolean;
    hpLabel: string;
    labelColor: string;
    barHeight: number;
    /** In slim rows: how wide the bar is. */
    barWidth: number;
    /** A plain bar, or blocks like ▮▮▮▯▯. */
    barStyle: "solid" | "blocks";
    barBack: string;
    barMode: "voice" | "talking";
    drain: "slow" | "normal" | "fast";

    // Muted and deafened
    mutedText: string;
    downText: string;
    mutedColor: string;
    downColor: string;
    greyMuted: boolean;

    // Colours
    palette: string[];
    /** Colours picked for particular people, by user id. */
    people: Record<string, string>;

    // Join and leave lines
    joinText: string;
    leaveText: string;
    lineSize: 16 | 32 | 48;
    linePlace: "top" | "center" | "bottom";
    lineColor: string;
    lineBg: string;
    lineBorder: string;
    lineSpeed: "slow" | "normal" | "fast" | "instant";
    lineTime: number;
}

/** The default: a small list in the top-left corner, one slim row per person, that fades when nobody talks. */
export const DELTARUNE: Look = {
    scale: 1,
    place: "top-left", x: 50, y: 90, direction: "column", edge: 24, gap: 2, maxShown: 8, order: "you-first", hideSelf: false,
    rowStyle: "inline", width: 0, padding: 4, border: 0, panelColor: "#000000", panelOpacity: 60, borderColor: "#000000", talkEffect: "glow", idleFade: 8, idleOpacity: 45,
    avatar: 16, avatarShape: "square", avatarBorder: false,
    textSize: 16, font: "determination", capitals: true, nameColor: "person",
    showHp: true, hpLabel: "", labelColor: "#ffffff", barHeight: 8, barWidth: 64, barStyle: "blocks", barBack: "#333333", barMode: "voice", drain: "normal",
    mutedText: "(muted)", downText: "(deafened)", mutedColor: "#8a8a8a", downColor: "#ff5c5c", greyMuted: true,
    palette: ["#00e8ff", "#ff7af0", "#9dff5c", "#ffff3c", "#ff9a3c", "#b48cff", "#ff5c5c", "#5c8bff"],
    people: {},
    joinText: "* {name} joins the party!", leaveText: "* {name} fled.", lineSize: 16, linePlace: "top",
    lineColor: "#ffffff", lineBg: "#000000", lineBorder: "#ffffff", lineSpeed: "fast", lineTime: 3
};

/** The big battle-screen panels (the old default). */
const BATTLE: Partial<Look> = {
    place: "bottom", direction: "row", edge: 16, gap: 8, maxShown: 6,
    rowStyle: "stacked", width: 336, padding: 8, border: 4, panelOpacity: 82, borderColor: "#3a3a3a", talkEffect: "lift", idleFade: 0,
    avatar: 64, avatarBorder: true, textSize: 32,
    hpLabel: "HP", barHeight: 16, barStyle: "solid", barBack: "#800000",
    mutedText: "MUTED", downText: "DOWN", mutedColor: "#aaaaaa", downColor: "#ff3c3c",
    lineSize: 32, lineSpeed: "normal"
};

export const PRESETS: { name: string; look: Partial<Look>; }[] = [
    { name: "Corner list", look: {} },
    { name: "Corner list, right", look: { place: "top-right" } },
    { name: "Deltarune battle", look: BATTLE },
    {
        name: "Undertale",
        look: {
            ...BATTLE, borderColor: "#ffffff", nameColor: "white", barBack: "#ff0000", palette: Array(8).fill("#ffff00"),
            talkEffect: "glow", avatarBorder: false
        }
    },
    { name: "Compact panels", look: { ...BATTLE, width: 224, avatar: 32, textSize: 16, padding: 4, border: 2, barHeight: 8, gap: 4, lineSize: 16 } },
    { name: "Just names", look: { avatar: 0, showHp: false, panelOpacity: 0, idleFade: 5, idleOpacity: 30 } }
];

/** Looks saved before the corner list became the default are replaced by it once (people's colours are kept). */
const LOOK_VERSION = 2;

/**
 * The sizes the party can be drawn at while its text stays sharp: Determination Mono is drawn on a
 * 16-pixel grid, so the names must come out at 16, 32, 48... pixels.
 */
export function sharpSizes(textSize: number) {
    return Array.from({ length: 8 }, (_, i) => ((i + 1) * 16) / textSize).filter(s => s >= 0.25 && s <= 6);
}

let cache: { raw: string; look: Look; } | undefined;

/** The saved look, with anything missing filled in from the Deltarune look. */
export function getLook(): Look {
    const raw = settings.store.look || "";
    if (cache && cache.raw === raw) return cache.look;
    let saved: Partial<Look> = {};
    try {
        saved = raw ? JSON.parse(raw) : {};
    } catch {
        // A broken look is replaced by the default one.
    }
    if ((saved as { v?: number; }).v !== LOOK_VERSION) saved = { people: saved.people };
    const look = { ...DELTARUNE, ...saved, people: { ...saved.people } };
    if (!Array.isArray(look.palette) || !look.palette.length) look.palette = [...DELTARUNE.palette];
    cache = { raw, look };
    return look;
}

export function setLook(change: Partial<Look>) {
    const look = { ...getLook(), ...change, v: LOOK_VERSION };
    settings.store.look = JSON.stringify(look);
}

export function resetLook(preset: Partial<Look> = {}) {
    // People's colours are kept: they're about who, not about the look.
    const { people } = getLook();
    settings.store.look = JSON.stringify({ ...DELTARUNE, ...preset, people, v: LOOK_VERSION });
}

/** A look as text, to keep or to give to someone. */
export const lookCode = () => JSON.stringify({ ...getLook(), people: {}, v: LOOK_VERSION });

export function useLookCode(code: string) {
    const parsed = JSON.parse(code);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("That isn't a party look.");
    const known = Object.fromEntries(Object.entries(parsed).filter(([k]) => k in DELTARUNE && k !== "people"));
    setLook(known as Partial<Look>);
}

