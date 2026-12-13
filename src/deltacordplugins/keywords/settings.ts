/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

export const settings = definePluginSettings({
    on: {
        type: OptionType.BOOLEAN,
        description: "Box KEYWORDS in what you send (the box button by the chat box, or Ctrl+Alt+K).",
        default: true
    },
    caps: {
        type: OptionType.BOOLEAN,
        description: "Box any word you write in CAPITALS.",
        default: true
    },
    words: {
        type: OptionType.STRING,
        description: "Words that are always boxed, however you write them. Separate them with commas. Phrases work too (big shot).",
        default: "friend, sorry, forgive"
    },
    ignore: {
        type: OptionType.STRING,
        description: "Capital words that are never boxed.",
        default: "OK, LOL, LMAO, LMFAO, OMG, BRB, IDK, TBH, IMO, BTW, DM, DMS, VC, PC, GG, NGL, FR, IRL, AFK, WTF, XD"
    }
});
