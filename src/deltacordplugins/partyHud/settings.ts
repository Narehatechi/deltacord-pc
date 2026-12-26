/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

export const settings = definePluginSettings({
    hud: {
        type: OptionType.BOOLEAN,
        description: "Show everyone in your call as a Deltarune party, with HP bars that fill as they talk.",
        default: true
    },
    lines: {
        type: OptionType.BOOLEAN,
        description: "\"* Tulip joins the party!\" when someone joins your call, and \"* Tulip fled.\" when they leave.",
        default: true
    },
    inDiscord: {
        type: OptionType.BOOLEAN,
        description: "Also show them in Discord's own window, not only over games (/partyhud turns this on and off).",
        default: false
    },
    place: {
        type: OptionType.SELECT,
        description: "Where the party sits on the screen.",
        options: [
            { label: "Bottom (like a Deltarune battle)", value: "bottom", default: true },
            { label: "Top", value: "top" },
            { label: "Left side", value: "left" },
            { label: "Right side", value: "right" }
        ]
    },
    maxShown: {
        type: OptionType.SLIDER,
        description: "The most people shown; the rest show as +N.",
        markers: [2, 3, 4, 5, 6, 8, 10],
        default: 6,
        stickToMarkers: true
    },
    capitals: {
        type: OptionType.BOOLEAN,
        description: "Names in CAPITALS, like the party in Deltarune.",
        default: true
    }
});
