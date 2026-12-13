/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

export const settings = definePluginSettings({
    writing: {
        type: OptionType.BOOLEAN,
        description: "Gaster mode: everything you send is written in Gaster's hand symbols (the hand button by the chat box, or Ctrl+Alt+G).",
        default: false
    },
    autoTranslate: {
        type: OptionType.BOOLEAN,
        description: "Show the translation under every message written in Gaster's symbols. Off: hover a message and press the hand button to see it.",
        default: true
    },
    punctuation: {
        type: OptionType.BOOLEAN,
        description: "Turn punctuation (. , ! ?) into symbols too, like the real Wingdings font. Off keeps it readable.",
        default: false
    }
});
