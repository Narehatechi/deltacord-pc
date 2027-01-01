/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

export const settings = definePluginSettings({
    showDeletedInChat: {
        type: OptionType.BOOLEAN,
        description: "Keep deleted messages in the chat where they were, in a Deltarune text box (\"* This message was erased.\"), for as long as they're in the log. Their pictures open like normal when clicked.",
        default: true,
        onChange: () => (window as any).__dcDeltaloggerRefresh?.()
    },
    ownInChat: {
        type: OptionType.BOOLEAN,
        description: "Show your own deleted and edited messages in the chat too (they're still in the log either way, unless \"Don't log your own messages\" is on).",
        default: false,
        onChange: () => (window as any).__dcDeltaloggerRefresh?.()
    },
    animations: {
        type: OptionType.BOOLEAN,
        description: "Animations: an erased message's box pops in and types out \"* This message was erased.\", notes slide open, removed things shrink away, and the log's cards slide in.",
        default: true,
        onChange: () => (window as any).__dcDeltaloggerRefresh?.()
    },
    deletedLook: {
        type: OptionType.SELECT,
        description: "How deleted messages look in the chat.",
        options: [
            { label: "Deltarune text box", value: "box", default: true },
            { label: "Red, like the mobile app", value: "red" }
        ],
        onChange: () => (window as any).__dcDeltaloggerRefresh?.()
    },
    showReactionsInChat: {
        type: OptionType.BOOLEAN,
        description: "Show reactions people took back under the message (\"* TULIP took back 😂\").",
        default: true,
        onChange: () => (window as any).__dcDeltaloggerRefresh?.()
    },
    showEditsInChat: {
        type: OptionType.BOOLEAN,
        description: "Show the earlier text of edited messages under them, for as long as the edits are in the log.",
        default: true,
        onChange: () => (window as any).__dcDeltaloggerRefresh?.()
    },
    keepImages: {
        type: OptionType.SELECT,
        description: "Save pictures. Discord removes a picture soon after its message is deleted, so Deltalogger copies them ahead of time.",
        options: [
            { label: "In DMs and the channel I'm looking at", value: "viewed", default: true },
            { label: "Only in DMs", value: "dms" },
            { label: "Everywhere (uses more data)", value: "everywhere" },
            { label: "Don't save pictures", value: "off" }
        ]
    },
    logDeletes: {
        type: OptionType.BOOLEAN,
        description: "Keep messages that get deleted.",
        default: true
    },
    logEdits: {
        type: OptionType.BOOLEAN,
        description: "Keep the old text of messages that get edited.",
        default: true
    },
    logReactions: {
        type: OptionType.BOOLEAN,
        description: "Keep reactions people take back.",
        default: true
    },
    logProfiles: {
        type: OptionType.SELECT,
        description: "Keep people's old usernames, display names, server nicknames and avatars when they change them.",
        options: [
            { label: "Friends", value: "friends", default: true },
            { label: "Friends and people in my servers", value: "everyone" },
            { label: "Don't", value: "off" }
        ]
    },
    logLeaves: {
        type: OptionType.SELECT,
        description: "Keep who left: servers you're in, group DMs, your friends list, and servers you're no longer in.",
        options: [
            { label: "Everything", value: "everyone", default: true },
            { label: "Only friends, group DMs and my servers", value: "friends" },
            { label: "Don't", value: "off" }
        ]
    },
    logBulkDeletes: {
        type: OptionType.BOOLEAN,
        description: "Keep messages removed in bulk, for example by moderators or bots.",
        default: true
    },
    scope: {
        type: OptionType.SELECT,
        description: "Where to log messages.",
        options: [
            { label: "Everywhere", value: "everywhere", default: true },
            { label: "Only DMs and group DMs", value: "dms" },
            { label: "Only servers", value: "servers" }
        ]
    },
    ignoreBots: {
        type: OptionType.BOOLEAN,
        description: "Don't log messages from bots.",
        default: true
    },
    ignoreSelf: {
        type: OptionType.BOOLEAN,
        description: "Don't log your own messages.",
        default: false
    },
    ignoreUsers: {
        type: OptionType.STRING,
        description: "User IDs to ignore, separated by commas. You can also right click someone and pick Ignore in Deltalogger.",
        default: ""
    },
    ignoreChannels: {
        type: OptionType.STRING,
        description: "Channel IDs to ignore, separated by commas.",
        default: ""
    },
    ignoreGuilds: {
        type: OptionType.STRING,
        description: "Server IDs to ignore, separated by commas.",
        default: ""
    },
    ghostPings: {
        type: OptionType.BOOLEAN,
        description: "Tell me when someone pings me and then deletes the message.",
        default: true
    },
    ghostPingMinutes: {
        type: OptionType.SLIDER,
        description: "Count it as a ghost ping if the message is deleted within this many minutes.",
        markers: [1, 5, 10, 30, 60],
        default: 10
    },
    notifyDeletes: {
        type: OptionType.SELECT,
        description: "Get a notification when a message is deleted.",
        options: [
            { label: "Never", value: "never", default: true },
            { label: "In DMs", value: "dms" },
            { label: "Everywhere", value: "everywhere" }
        ]
    },
    notifyEdits: {
        type: OptionType.BOOLEAN,
        description: "Get a notification when a message in a DM is edited.",
        default: false
    },
    maxEntries: {
        type: OptionType.SLIDER,
        description: "How many log entries to keep. The oldest go first.",
        markers: [500, 1000, 2500, 5000, 10000],
        default: 2500
    },
    keepDays: {
        type: OptionType.SLIDER,
        description: "How many days to keep log entries.",
        markers: [1, 7, 30, 90, 365],
        default: 30
    },
    cacheSize: {
        type: OptionType.SLIDER,
        description: "How many recent messages to remember, so deleted ones can be recovered. Higher uses more memory.",
        markers: [1000, 5000, 10000, 20000],
        default: 5000
    }
});
