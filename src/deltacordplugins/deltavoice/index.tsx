/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ApplicationCommandInputType, ApplicationCommandOptionType, findOption, sendBotMessage } from "@api/Commands";
import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { HeaderBarButton } from "@api/HeaderBar";
import { Button } from "@components/Button";
import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";
import { Message, User } from "@vencord/discord-types";
import { Menu, SelectedChannelStore, UserStore } from "@webpack/common";

import { openSounds, openVoiceEditor } from "./editor";
import { applyLook, removeLook } from "./look";
import { closeAudio, describeVoice, getLibrary, loadLibrary, playVoice, preload, removeVoice, setVoice } from "./sounds";
import { settings } from "./settings";
import style from "./style.css?managed";
import { finishAll, finishOne, hurry, IncomingMessage, isTyping, moveTyping, startTyping, stopTyping, typingChannels } from "./typing";

/** A speech bubble with sound waves: Deltavoice's button in the top bar. */
function VoiceIcon({ height = 20, width = 20, className }: { height?: number; width?: number; className?: string; }) {
    return (
        <svg viewBox="0 0 24 24" height={height} width={width} className={className} fill="currentColor">
            <path d="M3 4h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-4 4v-4H3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 4v3h2V8Zm3-1v5h2V7Zm3 1v3h2V8Z" />
            <path d="M19 7.5a5 5 0 0 1 0 5.5l1.5 1a6.8 6.8 0 0 0 0-7.5ZM21.6 5.5a8.4 8.4 0 0 1 0 9.5l1.5 1a10.2 10.2 0 0 0 0-11.5Z" />
        </svg>
    );
}

const displayName = (u?: { globalName?: string | null; global_name?: string | null; username?: string; } | null) =>
    u?.globalName || u?.global_name || u?.username || "them";

function voiceItem(user: User | undefined) {
    if (!user) return null;
    const mine = user.id === UserStore.getCurrentUser()?.id;
    return (
        <Menu.MenuItem
            id="vc-deltavoice-voice"
            label={mine ? "Your Deltavoice voice" : `Deltavoice voice for ${displayName(user)}`}
            action={() => openVoiceEditor(user.id, displayName(user))}
        />
    );
}

const userMenu: NavContextMenuPatchCallback = (children, { user }: { user?: User; }) => {
    const item = voiceItem(user);
    if (item) children.push(<Menu.MenuGroup>{item}</Menu.MenuGroup>);
};

const messageMenu: NavContextMenuPatchCallback = (children, { message }: { message?: Message; }) => {
    const item = voiceItem(message?.author as User | undefined);
    if (item) children.push(<Menu.MenuGroup>{item}</Menu.MenuGroup>);
};

function onKeyDown(e: KeyboardEvent) {
    if (!settings.store.whileTyping) return;
    if (e.key.length !== 1 || e.key === " " || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!(e.target instanceof HTMLElement) || !e.target.closest('[role="textbox"]')) return;
    playVoice(UserStore.getCurrentUser()?.id);
}

function onVisibility() {
    // Leaving Discord (another window, minimized): finish everything silently.
    if (document.visibilityState !== "visible") finishAll();
}

export default definePlugin({
    name: "Deltavoice",
    description: "New messages type themselves out letter by letter like Deltarune's dialogue, with a text sound for each letter, \"* \" before each message and a voice of their own for anyone you like. The same as on Deltacord for Android.",
    authors: [Devs.Narehatechi],
    settings,
    managedStyle: style,
    headerBarButton: {
        icon: VoiceIcon,
        render: () => <HeaderBarButton icon={VoiceIcon} tooltip="Deltavoice" onClick={() => openSounds()} />
    },
    toolboxActions: {
        "Deltavoice sounds and voices": openSounds
    },
    settingsAboutComponent: () => (
        <Button onClick={openSounds}>Open sounds and voices (import your own sounds)</Button>
    ),
    contextMenus: {
        "user-context": userMenu,
        "user-profile-actions": userMenu,
        "message": messageMenu
    },
    commands: [
        {
            name: "deltavoice",
            description: "Open Deltavoice's sounds and voices (import your own sounds)",
            inputType: ApplicationCommandInputType.BUILT_IN,
            execute() {
                openSounds();
            }
        },
        {
            name: "voice",
            description: "Give someone their own Deltavoice voice (only you hear it)",
            inputType: ApplicationCommandInputType.BUILT_IN,
            options: [
                { name: "user", description: "Who", type: ApplicationCommandOptionType.USER, required: true },
                { name: "pitch", description: "0.5 (low) to 2 (high), 1 is normal (optional)", type: ApplicationCommandOptionType.NUMBER, required: false }
            ],
            async execute(args, ctx) {
                const userId = String(findOption(args, "user") ?? "");
                const pitch = findOption<number>(args, "pitch");
                const user = UserStore.getUser(userId);
                const name = displayName(user);
                if (pitch != null) {
                    const voice = await setVoice(userId, name, { pitch: Number(pitch) });
                    sendBotMessage(ctx.channel.id, { content: `🔊 ${name} now sounds like: ${describeVoice(voice)}.` });
                    playVoice(userId, true);
                }
                // The rest (picking a sound file) happens in their voice window.
                openVoiceEditor(userId, name);
            }
        },
        {
            name: "voice-remove",
            description: "Take someone's Deltavoice voice away",
            inputType: ApplicationCommandInputType.BUILT_IN,
            options: [{ name: "user", description: "Who", type: ApplicationCommandOptionType.USER, required: true }],
            async execute(args, ctx) {
                const removed = await removeVoice(String(findOption(args, "user") ?? ""));
                sendBotMessage(ctx.channel.id, { content: removed ? "Their voice is gone." : "They didn't have a voice." });
            }
        },
        {
            name: "voices",
            description: "List everyone's Deltavoice voices",
            inputType: ApplicationCommandInputType.BUILT_IN,
            execute(_args, ctx) {
                const entries = Object.entries(getLibrary().voices);
                sendBotMessage(ctx.channel.id, {
                    content: entries.length
                        ? `**Deltavoice voices (${entries.length})**\n${entries.map(([id, v]) => `• ${displayName(UserStore.getUser(id)) === "them" ? v.name : displayName(UserStore.getUser(id))}: ${describeVoice(v)}`).join("\n")}`
                        : "Nobody has their own voice yet. Add one with /voice."
                });
            }
        }
    ],
    flux: {
        MESSAGE_CREATE({ message, optimistic }: { message: IncomingMessage & { state?: string; }; optimistic?: boolean; }) {
            try {
                if (!message || message.channel_id !== SelectedChannelStore.getChannelId()) return;
                const mine = message.author?.id === UserStore.getCurrentUser()?.id;
                // Your own message going out: what's still typing hurries, and yours types out in your voice.
                if (optimistic || (mine && message.state === "SENDING")) {
                    hurry();
                    if (settings.store.own !== false) startTyping(message, true);
                    return;
                }
                // The server's copy of a message already typing: carry on where it was.
                if (message.nonce && moveTyping(message.nonce, message.id)) return;
                if (mine && settings.store.own === false) return;
                startTyping(message, mine);
            } catch {
                // Never in Discord's way.
            }
        },
        MESSAGE_UPDATE({ message }: { message?: { id?: string; content?: string; }; }) {
            // Edited while typing: just show the new text.
            if (message?.id && message.content !== undefined && isTyping(message.id)) finishOne(message.id);
        },
        CHANNEL_SELECT({ channelId }: { channelId?: string; }) {
            // A real switch to another chat skips to the end.
            if (channelId && [...typingChannels()].some(c => c !== channelId)) finishAll();
        }
    },
    async start() {
        await loadLibrary();
        preload();
        applyLook();
        document.addEventListener("keydown", onKeyDown, true);
        document.addEventListener("visibilitychange", onVisibility);
    },
    stop() {
        document.removeEventListener("keydown", onKeyDown, true);
        document.removeEventListener("visibilitychange", onVisibility);
        stopTyping();
        removeLook();
        void closeAudio();
    }
});
