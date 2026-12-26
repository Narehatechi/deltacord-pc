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
    look: {
        type: OptionType.STRING,
        description: "How the party looks (change it in the PartyHUD editor).",
        default: "",
        hidden: true
    }
});
