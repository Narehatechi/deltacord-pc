/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Let Through: messages from the people you pick still reach you on Do Not Disturb.
 *
 * Discord stays quiet on Do Not Disturb, and that's still true for everyone else. Deltacord watches the
 * messages that arrive, and when one is from someone on your list (or a DM or a mention, if you choose
 * that), it shows it itself: a Deltarune text box in Discord and over your game (through the overlay),
 * a system notification, and a sound. Clicking it opens the conversation.
 */

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { ApplicationCommandInputType, sendBotMessage } from "@api/Commands";
import { getUserSettingLazy } from "@api/UserSettings";
import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";
import { User } from "@vencord/discord-types";
import { ChannelStore, Menu, NavigationRouter, SelectedChannelStore, UserStore } from "@webpack/common";

import { nameOf } from "../partyHud/hud";
import { notifyOwnOverlay } from "../partyHud/ownOverlay";
import { getLayer, isOverlay } from "../partyHud/overlay";
import { settings } from "./settings";
import style from "./style.css?managed";

const StatusSetting = getUserSettingLazy<string>("status", "status");

/** A message as it arrives from Discord (before it becomes one of Discord's own message objects). */
interface Message {
    id: string;
    channel_id: string;
    content?: string;
    author: { id: string; };
    mentions?: ({ id: string; } | string)[];
    attachments?: unknown[];
    embeds?: unknown[];
    sticker_items?: unknown[];
}

const list = () => settings.store.people.split(",").map(s => s.trim()).filter(Boolean);
const isListed = (id: string) => list().includes(id);

function setListed(id: string, on: boolean) {
    const ids = new Set(list());
    if (on) ids.add(id);
    else ids.delete(id);
    settings.store.people = [...ids].join(",");
}

/** Why this message gets through, or nothing if it doesn't. */
function reason(message: Message): string | undefined {
    const me = UserStore.getCurrentUser()?.id;
    const author = message.author?.id;
    if (!me || !author || author === me) return;

    const channel = ChannelStore.getChannel(message.channel_id);
    const isDm = !!channel && !channel.guild_id;
    const mentionsMe = (message.mentions ?? []).some(u => (typeof u === "string" ? u : u.id) === me);
    const s = settings.store;

    // Your call's own chat (a voice channel's chat, or the DM or group you're calling in) always gets through.
    if (message.channel_id === SelectedChannelStore.getVoiceChannelId()) return "your call's chat";
    if (isListed(author) && (isDm || mentionsMe || s.peopleEverywhere)) return "on your list";
    if (isDm && s.allDms) return "a DM";
    if (mentionsMe && s.allMentions) return "a mention";
}

function open(message: Message) {
    const channel = ChannelStore.getChannel(message.channel_id);
    NavigationRouter.transitionTo(`/channels/${channel?.guild_id ?? "@me"}/${message.channel_id}/${message.id}`);
    window.focus();
}

/** The text, with mentions turned into names and kept short. */
function preview(message: Message) {
    let text = (message.content ?? "").replace(/<@!?(\d+)>/g, (_, id) => `@${nameOf(id)}`).replace(/<a?:(\w+):\d+>/g, ":$1:");
    if (!text && message.attachments?.length) text = "(sent a file)";
    if (!text && message.embeds?.length) text = "(sent an embed)";
    if (!text && message.sticker_items?.length) text = "(sent a sticker)";
    return text.length > 160 ? text.slice(0, 157) + "..." : text;
}

function showBox(message: Message) {
    const author = UserStore.getUser(message.author.id);
    const channel = ChannelStore.getChannel(message.channel_id);
    const where = channel?.guild_id ? `#${channel.name}` : "";
    const box = document.createElement("div");
    box.className = "dc-let";
    const img = document.createElement("img");
    img.className = "dc-let-face";
    img.src = author?.getAvatarURL?.(channel?.guild_id ?? undefined, 64, false) ?? "";
    const text = document.createElement("div");
    text.className = "dc-let-text";
    const who = document.createElement("div");
    who.className = "dc-let-who";
    who.textContent = `* ${nameOf(message.author.id, channel?.guild_id)}${where ? ` in ${where}` : ""}`;
    const body = document.createElement("div");
    body.className = "dc-let-body";
    body.textContent = preview(message);
    text.append(who, body);
    box.append(img, text);
    box.addEventListener("click", () => {
        open(message);
        box.remove();
    });

    let stack = getLayer().querySelector<HTMLElement>(".dc-let-stack");
    if (!stack) {
        stack = document.createElement("div");
        stack.className = "dc-let-stack";
        getLayer().append(stack);
    }
    stack.append(box);
    while (stack.children.length > 4) stack.firstElementChild?.remove();
    setTimeout(() => {
        box.classList.add("dc-let-out");
        setTimeout(() => box.remove(), 300);
    }, 7000);
}

let audio: AudioContext | undefined;

/** Two quick rising notes, like a Deltarune menu sound. */
function chime() {
    try {
        audio ??= new AudioContext();
        const t = audio.currentTime;
        for (const [i, f] of [660, 990].entries()) {
            const osc = audio.createOscillator();
            const gain = audio.createGain();
            osc.type = "square";
            osc.frequency.value = f;
            gain.gain.setValueAtTime(0.0001, t + i * 0.08);
            gain.gain.exponentialRampToValueAtTime(0.08, t + i * 0.08 + 0.01);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.08 + 0.09);
            osc.connect(gain).connect(audio.destination);
            osc.start(t + i * 0.08);
            osc.stop(t + i * 0.08 + 0.1);
        }
    } catch {
        // No sound, then.
    }
}

async function systemNotification(message: Message) {
    if (typeof Notification === "undefined") return;
    if (Notification.permission === "default") await Notification.requestPermission().catch(() => { });
    if (Notification.permission !== "granted") return;
    const author = UserStore.getUser(message.author.id);
    const channel = ChannelStore.getChannel(message.channel_id);
    const n = new Notification(nameOf(message.author.id, channel?.guild_id), {
        body: preview(message),
        icon: author?.getAvatarURL?.(channel?.guild_id ?? undefined, 128, false),
        silent: true
    });
    n.onclick = () => open(message);
}

function onMessage(message: Message) {
    const why = reason(message);
    if (!why) return;
    const dnd = StatusSetting?.getSetting() === "dnd";
    if (!dnd && !settings.store.notOnlyDnd) return;
    // Already looking at it.
    if (!isOverlay() && document.hasFocus() && SelectedChannelStore.getChannelId() === message.channel_id) return;

    showBox(message);
    // The sound and the system notification come from Discord's own window only, so they don't play twice
    // when the overlay is open too.
    if (isOverlay()) return;
    // Deltacord's own overlay already shows your call's chat by itself; everything else let through goes there too.
    if (why !== "your call's chat") {
        const channel = ChannelStore.getChannel(message.channel_id);
        notifyOwnOverlay({
            avatar: UserStore.getUser(message.author.id)?.getAvatarURL?.(channel?.guild_id ?? undefined, 64, false),
            title: nameOf(message.author.id, channel?.guild_id),
            where: channel?.guild_id ? `in #${channel.name}` : "",
            text: preview(message),
            tag: "let through Do Not Disturb"
        });
    }
    if (settings.store.sound) chime();
    if (settings.store.windows && !document.hasFocus()) void systemNotification(message);
}

const userMenu: NavContextMenuPatchCallback = (children, { user }: { user?: User; }) => {
    if (!user || user.id === UserStore.getCurrentUser()?.id) return;
    const on = isListed(user.id);
    children.push(
        <Menu.MenuItem
            id="dc-let-through"
            label={on ? "Stop letting through Do Not Disturb" : "Let through Do Not Disturb"}
            action={() => setListed(user.id, !on)}
        />
    );
};

export default definePlugin({
    name: "LetThrough",
    description: "Messages from people you pick still reach you on Do Not Disturb: a Deltarune text box in Discord and over your game, a system notification and a sound. Right-click someone and pick \"Let through Do Not Disturb\". Can also let through every DM or mention.",
    authors: [Devs.Narehatechi],
    enabledByDefault: true,
    dependencies: ["UserSettingsAPI"],
    settings,
    managedStyle: style,

    contextMenus: {
        "user-context": userMenu,
        "user-profile-actions": userMenu
    },

    flux: {
        MESSAGE_CREATE({ message, optimistic }: { message: Message; optimistic: boolean; }) {
            if (optimistic || !message?.author) return;
            onMessage(message);
        }
    },

    commands: [
        {
            name: "letthrough",
            description: "Who gets through Do Not Disturb",
            inputType: ApplicationCommandInputType.BUILT_IN,
            execute(_, ctx) {
                const names = list().map(id => nameOf(id));
                const extra = [settings.store.allDms && "every DM", settings.store.allMentions && "every mention of you"].filter(Boolean);
                sendBotMessage(ctx.channel.id, {
                    content: (names.length
                        ? `* Getting through Do Not Disturb: ${names.join(", ")}.`
                        : "* No one is on your list yet. Right-click someone and pick \"Let through Do Not Disturb\".")
                        + (extra.length ? ` Also ${extra.join(" and ")}.` : "")
                });
            }
        }
    ]
});
