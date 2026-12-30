/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

export const settings = definePluginSettings({
    button: {
        type: OptionType.BOOLEAN,
        description: "Show the Jukebox button next to the soundboard button in calls.",
        default: true,
        restartNeeded: true
    },
    volume: { type: OptionType.NUMBER, description: "Music loudness (0 to 2).", default: 1, hidden: true },
    voice: { type: OptionType.NUMBER, description: "Your voice while music plays (0 to 1).", default: 1, hidden: true },
    effectsVolume: { type: OptionType.NUMBER, description: "Sound effects loudness (0 to 2).", default: 1, hidden: true },
    hear: { type: OptionType.BOOLEAN, description: "Hear the music yourself too.", default: true, hidden: true },
    hearVolume: { type: OptionType.NUMBER, description: "How loud you hear it (0 to 1.5).", default: 0.6, hidden: true },
    monitorVolume: { type: OptionType.NUMBER, description: "How loud you hear your own mic (0 to 1.5).", default: 1, hidden: true },
    duck: { type: OptionType.BOOLEAN, description: "Lower the music while you talk.", default: false, hidden: true },
    fade: { type: OptionType.BOOLEAN, description: "Fade songs in, and out when stopped.", default: true, hidden: true },
    micCleanup: { type: OptionType.BOOLEAN, description: "Clean up my mic (noise suppression) while the Jukebox is on.", default: true, hidden: true },
    micEcho: { type: OptionType.BOOLEAN, description: "Echo cancellation on my mic (for speakers; leave off with headphones).", default: false, hidden: true },
    repeat: { type: OptionType.STRING, description: "off, all or one.", default: "off", hidden: true },
    shuffle: { type: OptionType.BOOLEAN, description: "Shuffle.", default: false, hidden: true },
    fun: { type: OptionType.STRING, description: "The fun effects, saved.", default: "{}", hidden: true }
});
