/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

import { applyLook } from "./look";

export const settings = definePluginSettings({
    speed: {
        type: OptionType.SELECT,
        description: "How fast messages type out.",
        options: [
            { label: "Slowest (10 letters a second)", value: "slowest" },
            { label: "Slow (15 letters a second)", value: "slow" },
            { label: "Normal (20 letters a second)", value: "normal", default: true },
            { label: "Fast (30 letters a second)", value: "fast" }
        ]
    },
    own: {
        type: OptionType.BOOLEAN,
        description: "Your own messages type out too, in your voice.",
        default: true
    },
    sound: {
        type: OptionType.BOOLEAN,
        description: "Play text sounds while messages type.",
        default: true
    },
    everyone: {
        type: OptionType.SELECT,
        description: "People you haven't given a voice: silent, or your text sound (and mix).",
        options: [
            { label: "Silent (only people you give a voice make sound)", value: "silent", default: true },
            { label: "My text sound and mix", value: "sound" }
        ]
    },
    volume: {
        type: OptionType.SLIDER,
        description: "How loud the text sound is.",
        markers: [0, 25, 50, 75, 100],
        default: 60
    },
    wobble: {
        type: OptionType.SELECT,
        description: "Each letter's sound varies a little in pitch, so it sounds spoken. Works on imported sounds too.",
        options: [
            { label: "Off", value: "off" },
            { label: "Subtle", value: "subtle", default: true },
            { label: "Strong", value: "strong" }
        ]
    },
    asterisk: {
        type: OptionType.BOOLEAN,
        description: "Every message starts with \"* \", like dialogue in the game.",
        default: true,
        onChange: () => applyLook()
    },
    flash: {
        type: OptionType.BOOLEAN,
        description: "A quick white flash as each message's text box opens.",
        default: true
    },
    whileTyping: {
        type: OptionType.BOOLEAN,
        description: "Also play your text sound as you type in the message box.",
        default: false
    }
});
