/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

export const settings = definePluginSettings({
    people: {
        type: OptionType.STRING,
        description: "The people let through (right-click someone and pick \"Let through Do Not Disturb\" to add or remove them).",
        default: "",
        hidden: true
    },
    peopleEverywhere: {
        type: OptionType.BOOLEAN,
        description: "Let through everything the people on your list say in servers too, not only their DMs and the messages where they @ you.",
        default: false
    },
    allDms: {
        type: OptionType.BOOLEAN,
        description: "Let through every DM and group DM, from anyone.",
        default: false
    },
    allMentions: {
        type: OptionType.BOOLEAN,
        description: "Let through every message that @mentions you by name (not @everyone or roles), from anyone.",
        default: false
    },
    notOnlyDnd: {
        type: OptionType.BOOLEAN,
        description: "Show these the Deltacord way even when you're not on Do Not Disturb.",
        default: false
    },
    windows: {
        type: OptionType.BOOLEAN,
        description: "Also show a system notification (in the corner of your screen, over games that aren't fullscreen-exclusive).",
        default: true
    },
    sound: {
        type: OptionType.BOOLEAN,
        description: "Play a sound with them.",
        default: true
    }
});
