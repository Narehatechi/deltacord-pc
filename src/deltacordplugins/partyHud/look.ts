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

export type Place = "bottom" | "top" | "left" | "right" | "free";

export interface Look {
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

export const DELTARUNE: Look = {
    place: "bottom", x: 50, y: 90, direction: "row", edge: 16, gap: 8, maxShown: 6, order: "you-first", hideSelf: false,
    width: 336, padding: 8, border: 4, panelColor: "#000000", panelOpacity: 82, borderColor: "#3a3a3a", talkEffect: "lift", idleFade: 0, idleOpacity: 40,
    avatar: 64, avatarShape: "square", avatarBorder: true,
    textSize: 32, font: "determination", capitals: true, nameColor: "person",
    showHp: true, hpLabel: "HP", labelColor: "#ffffff", barHeight: 16, barBack: "#800000", barMode: "voice", drain: "normal",
    mutedText: "MUTED", downText: "DOWN", mutedColor: "#aaaaaa", downColor: "#ff3c3c", greyMuted: true,
    palette: ["#00e8ff", "#ff7af0", "#9dff5c", "#ffff3c", "#ff9a3c", "#b48cff", "#ff5c5c", "#5c8bff"],
    people: {},
    joinText: "* {name} joins the party!", leaveText: "* {name} fled.", lineSize: 32, linePlace: "top",
    lineColor: "#ffffff", lineBg: "#000000", lineBorder: "#ffffff", lineSpeed: "normal", lineTime: 3
};

export const PRESETS: { name: string; look: Partial<Look>; }[] = [
    { name: "Deltarune battle", look: {} },
    {
        name: "Undertale",
        look: {
            borderColor: "#ffffff", nameColor: "white", barBack: "#ff0000", palette: Array(8).fill("#ffff00"),
            talkEffect: "glow", avatarBorder: false
        }
    },
    { name: "Compact", look: { width: 224, avatar: 32, textSize: 16, padding: 4, border: 2, barHeight: 8, gap: 4, lineSize: 16 } },
    { name: "Big", look: { width: 480, avatar: 96, textSize: 48, padding: 12, border: 4, barHeight: 24, gap: 12, lineSize: 48 } },
    {
        name: "Side list",
        look: { place: "left", direction: "column", width: 256, avatar: 32, textSize: 16, padding: 4, border: 2, barHeight: 8, gap: 4, talkEffect: "glow" }
    },
    {
        name: "Just names",
        look: { avatar: 0, showHp: false, panelOpacity: 0, border: 0, width: 0, padding: 4, talkEffect: "glow", idleFade: 5, idleOpacity: 30 }
    }
];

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
    const look = { ...DELTARUNE, ...saved, people: { ...saved.people } };
    if (!Array.isArray(look.palette) || !look.palette.length) look.palette = [...DELTARUNE.palette];
    cache = { raw, look };
    return look;
}

export function setLook(change: Partial<Look>) {
    const look = { ...getLook(), ...change };
    settings.store.look = JSON.stringify(look);
}

export function resetLook(preset: Partial<Look> = {}) {
    // People's colours are kept: they're about who, not about the look.
    const { people } = getLook();
    settings.store.look = JSON.stringify({ ...DELTARUNE, ...preset, people });
}

/** A look as text, to keep or to give to someone. */
export const lookCode = () => JSON.stringify({ ...getLook(), people: {} });

export function useLookCode(code: string) {
    const parsed = JSON.parse(code);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("That isn't a party look.");
    const known = Object.fromEntries(Object.entries(parsed).filter(([k]) => k in DELTARUNE && k !== "people"));
    setLook(known as Partial<Look>);
}

/** A colour and how see-through it is (0 to 100), as CSS. */
export function withOpacity(hex: string, opacity: number) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return `rgb(${n >> 16} ${(n >> 8) & 255} ${n & 255} / ${Math.max(0, Math.min(100, opacity))}%)`;
}

/** How fast the bar drains each frame. */
export const DRAIN = { slow: 0.94, normal: 0.88, fast: 0.75 };

/** Milliseconds per letter in the join/leave lines. */
export const SPEED = { slow: 55, normal: 28, fast: 12, instant: 0 };
