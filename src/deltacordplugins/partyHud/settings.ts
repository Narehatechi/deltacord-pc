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
    overlay: {
        type: OptionType.SELECT,
        description: "What shows the party over games.",
        options: [
            { label: "Deltacord's own overlay (works over any game in windowed or borderless mode, Roblox too)", value: "deltacord", default: true },
            { label: "Discord's in-game overlay", value: "discord" }
        ]
    },
    overlayScreen: {
        type: OptionType.SELECT,
        description: "Which screen Deltacord's own overlay covers (takes effect next time it opens).",
        options: [
            { label: "The main screen", value: "primary", default: true },
            { label: "The screen Discord is on", value: "discord" }
        ]
    },
    overDiscord: {
        type: OptionType.BOOLEAN,
        description: "Keep Deltacord's own overlay showing while Discord itself is the window in front (normally it hides then, since Discord shows your call already).",
        default: false
    },
    inDiscord: {
        type: OptionType.BOOLEAN,
        description: "Also show them in Discord's own window, not only over games (/partyhud turns this on and off).",
        default: false
    },
    look: {
        type: OptionType.STRING,
        description: "How the party looks (change it in the PartyHUD editor).",
        default: "",
        hidden: true
    }
});
