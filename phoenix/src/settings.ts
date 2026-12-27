/*
 * Deltacord for Phoenix
 * Copyright (c) 2026 Narehatechi and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { existsSync, readFileSync, writeFileSync } from "fs";

import type { Look } from "../../src/deltacordplugins/partyHud/lookData";

export interface Settings {
    /** Phoenix's program (or Discord's Update.exe, which starts whichever client is switched on). */
    phoenixPath: string;
    port: number;
    startWithWindows: boolean;
    launchOnStart: boolean;

    // Deltalogger
    keepDeleted: boolean;
    keepEdits: boolean;
    ignoreSelf: boolean;
    keepPictures: boolean;
    logReactions: boolean;
    logLeaves: boolean;
    logNames: boolean;

    // PartyHUD
    hud: boolean;
    hideSelf: boolean;
    lines: boolean;
    notifications: boolean;
    hotkey: string;
    look: Partial<Look>;
    /** Where things in the overlay were dragged to (MOVE THINGS). */
    layout: Record<string, unknown>;
    /** How see-through each part of the overlay is (EDIT > SEE-THROUGH). */
    opacity: Record<string, number>;
}

export const DEFAULTS: Settings = {
    phoenixPath: "",
    port: 18470,
    startWithWindows: false,
    launchOnStart: false,
    keepDeleted: true,
    keepEdits: true,
    ignoreSelf: true,
    keepPictures: true,
    logReactions: true,
    logLeaves: true,
    logNames: true,
    hud: true,
    hideSelf: false,
    lines: true,
    notifications: true,
    hotkey: "Shift+`",
    look: {},
    layout: {},
    opacity: {}
};

export function settingsStore(file: string) {
    let current: Settings = { ...DEFAULTS };
    try {
        if (existsSync(file)) current = { ...DEFAULTS, ...JSON.parse(readFileSync(file, "utf8")) };
    } catch {
        // Broken settings: back to the defaults.
    }
    return {
        get: () => current,
        set(patch: Partial<Settings>) {
            const known = Object.fromEntries(Object.entries(patch).filter(([k]) => k in DEFAULTS));
            current = { ...current, ...known };
            try {
                writeFileSync(file, JSON.stringify(current, null, 2));
            } catch {
                // Kept in memory.
            }
            return current;
        }
    };
}
