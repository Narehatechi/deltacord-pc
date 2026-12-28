/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

import { discordOverlayChoiceChanged } from "./ownOverlay";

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
    replaceDiscordOverlay: {
        type: OptionType.BOOLEAN,
        description: "While Deltacord's own overlay is on, switch Discord's in-game overlay off (it's switched back on after), so there aren't two. Turn this off to keep Discord's overlay for cameras and streams.",
        default: true,
        onChange: (v: boolean) => discordOverlayChoiceChanged(v)
    },
    streamView: {
        type: OptionType.BOOLEAN,
        description: "Show the stream (or camera) you're watching in Discord in the bottom-right corner of Deltacord's overlay.",
        default: true
    },
    cameraView: {
        type: OptionType.BOOLEAN,
        description: "Show everyone's cameras in small boxes above the stream corner of Deltacord's overlay.",
        default: true
    },
    showMine: {
        type: OptionType.BOOLEAN,
        description: "Also show your own stream and camera in Deltacord's overlay.",
        default: false
    },
    streamSize: {
        type: OptionType.SELECT,
        description: "How big the stream corner is.",
        options: [
            { label: "Small (256px)", value: "small" },
            { label: "Medium (320px)", value: "medium", default: true },
            { label: "Large (480px)", value: "large" }
        ]
    },
    overlayNotifications: {
        type: OptionType.BOOLEAN,
        description: "Show DMs and mentions in Deltacord's overlay, and always everything said in your call's chat (even on Do Not Disturb).",
        default: true
    },
    overlayHotkey: {
        type: OptionType.STRING,
        description: "The key that opens the call menu over games: mute, deafen, the Jukebox, chat, leave the call (like Shift+` or Ctrl+Shift+M). Leave empty for none.",
        default: "Shift+`",
        onChange: (v: string) => void VencordNative.pluginHelpers.PartyHUD?.setOverlayHotkey(v)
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
    overlayOpacity: {
        type: OptionType.STRING,
        description: "How see-through each part of Deltacord's overlay is (EDIT > SEE-THROUGH in the call menu).",
        default: "",
        hidden: true
    },
    overlayLayout: {
        type: OptionType.STRING,
        description: "Where things in Deltacord's overlay were dragged to (MOVE THINGS in the call menu).",
        default: "",
        hidden: true
    },
    look: {
        type: OptionType.STRING,
        description: "How the party looks (change it in the PartyHUD editor).",
        default: "",
        hidden: true
    }
});
