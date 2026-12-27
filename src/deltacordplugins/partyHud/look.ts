/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { DELTARUNE, Look, LOOK_VERSION } from "./lookData";
import { settings } from "./settings";

export * from "./lookData";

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

