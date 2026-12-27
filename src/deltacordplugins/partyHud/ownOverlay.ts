/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Deltacord's own overlay, from Discord's side. It takes over from Discord's in-game overlay while
 * it's on (Discord's is switched off, and back on after), and over games it shows:
 * - the party (draw.ts), and the join/leave lines;
 * - messages popping up: DMs and mentions, and always everything said in your call's chat (even on
 *   Do Not Disturb), plus what LetThrough lets through;
 * - a call menu on a hotkey (Shift+` by default): mute, deafen, the Jukebox, chat, leave the call;
 * - the call's chat, to read and to reply to.
 * The window (native.ts) only draws; everything it's asked to do comes back here and is done by
 * Discord itself, and only these few things.
 */

import * as DataStore from "@api/DataStore";
import { isPluginEnabled } from "@api/PluginManager";
import { getUserSettingLazy } from "@api/UserSettings";
import { sendMessage } from "@utils/discord";
import { PluginNative } from "@utils/types";
import { ChannelActions, ChannelStore, Flux, FluxDispatcher, GuildMemberStore, MediaEngineStore, MessageActions, MessageStore, UserGuildSettingsStore, UserStore, VoiceActions } from "@webpack/common";
import css from "file://style.css";

import { fontBase64 } from "../deltacordTheme/font";
import * as jukebox from "../jukebox/player";
import { Area, partyEngine } from "./draw";
import { callChannel, members, nameOf } from "./hud";
import { getLook, Look } from "./look";
import { settings } from "./settings";

const Native = VencordNative.pluginHelpers.PartyHUD as PluginNative<typeof import("./native")>;
const StatusSetting = getUserSettingLazy<string>("status", "status");

// ---- The overlay page ----

/** The overlay page's own script. It must not use anything from outside it: it's sent as source. */
function overlayPage(E: ReturnType<typeof partyEngine>, styles: string, font: string) {
    const style = document.createElement("style");
    style.textContent = `@font-face { font-family: "Deltacord Determination"; src: url(data:font/ttf;base64,${font}) format("truetype"); }
html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: transparent !important; }
${styles}`;
    document.head.append(style);
    const layer = document.createElement("div");
    layer.className = "dc-ov-layer";
    document.body.append(layer);
    const party = E.newParty();
    layer.append(party.box);
    const area = (): Area => ({ width: window.innerWidth, height: window.innerHeight });
    const send = (action: unknown) => console.log("dc-overlay:" + JSON.stringify(action));
    const el = (tag: string, cls?: string, text?: string) => {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text !== undefined) n.textContent = text;
        return n;
    };

    let state: any = { list: [], call: {}, chat: { messages: [] } };
    let panel: "menu" | "chat" | "" = "";

    // The party
    const w = window as unknown as Record<string, unknown>;
    w.dcParty = (next: any) => {
        state = next;
        // Fades out when the call ends instead of vanishing.
        party.box.classList.toggle("dc-party-hidden", !state.list.length);
        if (state.list.length) E.render(party, state.list, state.look, area(), state.me);
        if (panel === "menu") drawMenu();
        if (panel === "chat") drawChat();
    };

    // Join and leave lines
    const queue: { text: string; look: Look; }[] = [];
    let showing = false;
    const next = async () => {
        const line = queue.shift();
        if (!line) {
            showing = false;
            return;
        }
        showing = true;
        const box = E.lineBox(line.look);
        layer.append(box);
        await E.typeInto(box, line.text, line.look, () => E.placeLine(box, line.look, area()));
        await E.wait((line.look.lineTime * 1000) / (queue.length ? 2 : 1));
        box.classList.add("dc-ov-out");
        await E.wait(250);
        box.remove();
        void next();
    };
    w.dcSay = (text: string, look: Look) => {
        queue.push({ text, look });
        if (!showing) void next();
    };

    // Messages popping up
    const notes = el("div", "ov-notes");
    layer.append(notes);
    w.dcNotify = (n: { avatar?: string; title: string; where?: string; text: string; tag?: string; call?: boolean; }) => {
        if (panel === "chat" && n.call) return;
        const box = el("div", "ov-note");
        const face = el("img", "ov-note-face") as HTMLImageElement;
        if (n.avatar) face.src = n.avatar;
        const body = el("div", "ov-note-body");
        const head = el("div", "ov-note-head", `* ${n.title}`);
        if (n.where) head.append(el("span", "ov-note-where", ` ${n.where}`));
        body.append(head, el("div", "ov-note-text", n.text));
        if (n.tag) body.append(el("div", "ov-note-tag", n.tag));
        box.append(face, body);
        notes.append(box);
        while (notes.children.length > 4) notes.firstElementChild?.remove();
        setTimeout(() => {
            // Its height is fixed first, so it can shrink smoothly while the ones below move up.
            box.style.height = `${box.offsetHeight}px`;
            void box.offsetHeight;
            box.classList.add("ov-note-leave");
            setTimeout(() => box.remove(), 260);
        }, 6500);
    };

    // The call menu
    const menu = el("div", "ov-panel ov-menu");
    let pick = 0;
    let confirming = false;
    const items = () => {
        const c = state.call ?? {};
        const list = [
            { id: "mute", label: c.muted ? "UNMUTE" : "MUTE" },
            { id: "deafen", label: c.deaf ? "UNDEAFEN" : "DEAFEN" }
        ];
        if (c.jukebox) {
            list.push({ id: "jukebox", label: c.jukebox.playing ? "PAUSE MUSIC" : "PLAY MUSIC" });
            list.push({ id: "next", label: "NEXT SONG" });
        }
        list.push({ id: "chat", label: "CHAT" }, { id: "disconnect", label: "LEAVE CALL" });
        return list;
    };
    const soul = el("div", "ov-soul");
    let built = "";
    function drawMenu() {
        const list = confirming ? [{ id: "yes", label: "YES" }, { id: "no", label: "NO" }] : items();
        pick = Math.max(0, Math.min(pick, list.length - 1));
        const key = (confirming ? "?" : "") + list.map(it => it.label).join("|") + (state.call?.channelName ?? "");
        // Built again only when the choices change; moving the pick just glides the SOUL.
        if (key !== built) {
            built = key;
            const head = el("div", "ov-panel-head", confirming ? "* Leave the call?" : `* ${state.call?.channelName || "Call"}`);
            const rows = list.map((it, i) => {
                const row = el("div", "ov-item", it.label);
                row.addEventListener("mouseenter", () => {
                    pick = i;
                    drawMenu();
                });
                row.addEventListener("click", () => choose(it.id));
                return row;
            });
            const hint = el("div", "ov-hint", "↑↓ pick · Enter choose · Esc close");
            menu.replaceChildren(head, ...rows, hint, soul);
            // In the middle of the screen, on whole pixels.
            menu.style.left = `${Math.round((window.innerWidth - menu.offsetWidth) / 2)}px`;
            menu.style.top = `${Math.round((window.innerHeight - menu.offsetHeight) / 2)}px`;
        }
        const rows = [...menu.querySelectorAll<HTMLElement>(".ov-item")];
        rows.forEach((row, i) => row.classList.toggle("ov-item-on", i === pick));
        const on = rows[pick];
        if (on) soul.style.top = `${on.offsetTop + Math.round((on.offsetHeight - 12) / 2)}px`;
    }
    function choose(id: string) {
        if (id === "disconnect") {
            confirming = true;
            pick = 1;
            return drawMenu();
        }
        if (id === "no") {
            confirming = false;
            return drawMenu();
        }
        if (id === "chat") return openPanel("chat");
        send({ type: id === "yes" ? "disconnect" : id });
        if (id === "yes") return send({ type: "close" });
    }

    // The call's chat
    const chat = el("div", "ov-panel ov-chat");
    const chatList = el("div", "ov-chat-list");
    const input = el("input", "ov-chat-input") as HTMLInputElement;
    input.placeholder = "Say something…";
    input.maxLength = 2000;
    const chatHead = el("div", "ov-panel-head");
    chat.append(chatHead, chatList, input, el("div", "ov-hint", "Enter send · Esc close"));
    let shownIds = "";
    function drawChat() {
        const c = state.chat ?? { messages: [] };
        chatHead.textContent = `* ${c.name || "Chat"}`;
        const ids = c.messages.map((m: any) => m.id).join(",");
        if (ids === shownIds) return;
        const before = new Set(shownIds.split(","));
        const first = !shownIds;
        shownIds = ids;
        chatList.replaceChildren(...c.messages.map((m: any) => {
            // New messages rise in; the ones already there stay still.
            const row = el("div", `ov-msg${!first && !before.has(m.id) ? " ov-msg-new" : ""}`);
            const face = el("img", "ov-msg-face") as HTMLImageElement;
            if (m.avatar) face.src = m.avatar;
            const name = el("span", "ov-msg-name", m.author);
            if (m.color) name.style.color = m.color;
            row.append(face, el("div", "ov-msg-body"));
            row.lastElementChild!.append(name, el("div", "ov-msg-text", m.text));
            return row;
        }));
        chatList.scrollTop = chatList.scrollHeight;
    }
    input.addEventListener("keydown", e => {
        if (e.key === "Enter" && input.value.trim()) {
            send({ type: "send", text: input.value });
            input.value = "";
        }
    });

    /** Panels close with a short fade instead of vanishing. */
    function closeEl(n: HTMLElement) {
        if (!n.isConnected) return;
        n.classList.add("ov-closing");
        setTimeout(() => {
            if (n.classList.contains("ov-closing")) n.remove();
        }, 150);
    }
    function show(n: HTMLElement) {
        n.classList.remove("ov-closing");
        // Taken out and put back, so it eases in again.
        n.remove();
        layer.append(n);
    }

    function openPanel(which: "menu" | "chat") {
        closeEl(which === "menu" ? chat : menu);
        panel = which;
        confirming = false;
        if (which === "menu") {
            pick = 0;
            built = "";
            show(menu);
            drawMenu();
        } else {
            shownIds = "";
            show(chat);
            drawChat();
            setTimeout(() => input.focus(), 30);
        }
    }
    w.dcOpenPanel = openPanel;
    w.dcClosePanels = () => {
        closeEl(menu);
        closeEl(chat);
        panel = "";
    };

    document.addEventListener("keydown", e => {
        if (e.key === "Escape") {
            e.preventDefault();
            if (confirming) {
                confirming = false;
                return drawMenu();
            }
            return send({ type: "close" });
        }
        if (panel !== "menu") return;
        const count = confirming ? 2 : items().length;
        if (e.key === "ArrowDown" || e.key === "s") pick = (pick + 1) % count;
        else if (e.key === "ArrowUp" || e.key === "w") pick = (pick + count - 1) % count;
        else if (e.key === "Enter" || e.key === "z" || e.key === " ") {
            e.preventDefault();
            const list = confirming ? [{ id: "yes" }, { id: "no" }] : items();
            return choose(list[pick].id);
        } else return;
        e.preventDefault();
        drawMenu();
    });
}

const setupScript = () => `(() => { const E = (${partyEngine.toString()})(); (${overlayPage.toString()})(E, ${JSON.stringify(css)}, ${JSON.stringify(fontBase64)}); })();`;

// ---- Turning Discord's own overlay off, and back on ----

const RESTORE_KEY = "PartyHUD_discordOverlay";

/** Discord's overlay settings, if they can be found. Nothing is changed if they can't. */
function discordOverlayStore(): any {
    try {
        return (Flux.Store as any).getAll?.().find((s: any) => /overlay/i.test(s.getName?.() ?? "") && typeof s.isEnabled === "function");
    } catch {
        return undefined;
    }
}

function setDiscordOverlay(enabled: boolean, legacyEnabled?: boolean) {
    FluxDispatcher.dispatch({ type: "OVERLAY_SET_ENABLED", enabled, legacyEnabled: legacyEnabled ?? false } as any);
}

async function takeOverDiscordOverlay() {
    if (!settings.store.replaceDiscordOverlay) return;
    const store = discordOverlayStore();
    if (!store) return;
    try {
        const enabled = !!store.isEnabled();
        const legacyEnabled = typeof store.isLegacyEnabled === "function" ? !!store.isLegacyEnabled() : undefined;
        if (!enabled && !legacyEnabled) return;
        if (!(await DataStore.get(RESTORE_KEY))) await DataStore.set(RESTORE_KEY, { enabled, legacyEnabled });
        setDiscordOverlay(false, false);
    } catch (e) {
        console.error("[PartyHUD] Couldn't switch Discord's overlay off", e);
    }
}

/** Puts Discord's overlay back the way it was (also when Discord starts after Deltacord's was left on). */
export async function giveBackDiscordOverlay() {
    const saved = await DataStore.get<{ enabled: boolean; legacyEnabled?: boolean; }>(RESTORE_KEY);
    if (!saved) return;
    try {
        setDiscordOverlay(saved.enabled, saved.legacyEnabled);
    } finally {
        await DataStore.del(RESTORE_KEY);
    }
}

// ---- What the overlay shows, and what it's asked to do ----

const avatarOf = (userId: string, guildId?: string | null, size = 32) =>
    UserStore.getUser(userId)?.getAvatarURL?.(guildId ?? undefined, size, false) ?? "";

function plain(text: string) {
    return (text ?? "")
        .replace(/<@!?(\d+)>/g, (_, id) => `@${nameOf(id)}`)
        .replace(/<#(\d+)>/g, (_, id) => `#${ChannelStore.getChannel(id)?.name ?? "channel"}`)
        .replace(/<a?:(\w+):\d+>/g, ":$1:");
}

function describe(m: any) {
    let text = plain(m.content ?? "");
    if (!text && m.attachments?.length) text = "(sent a file)";
    if (!text && (m.embeds?.length)) text = "(sent an embed)";
    if (!text && (m.stickerItems?.length || m.sticker_items?.length)) text = "(sent a sticker)";
    return text.length > 300 ? text.slice(0, 297) + "..." : text;
}

let fetchedFor = "";

function chatState(channelId: string | undefined) {
    if (!channelId) return { name: "", messages: [] };
    const channel = ChannelStore.getChannel(channelId);
    if (fetchedFor !== channelId) {
        fetchedFor = channelId;
        try {
            if (!MessageStore.getMessages(channelId)?.hasFetched) (MessageActions as any).fetchMessages({ channelId, limit: 30 });
        } catch {
            // Shown as it arrives instead.
        }
    }
    const all = MessageStore.getMessages(channelId)?._array ?? [];
    const guildId = channel?.guild_id;
    return {
        name: channel?.name ? (guildId ? `#${channel.name}` : channel.name) : "Call chat",
        messages: all.slice(-30).map((m: any) => ({
            id: m.id,
            author: (guildId && GuildMemberStore.getNick(guildId, m.author.id)) || m.author.globalName || m.author.username,
            color: guildId ? GuildMemberStore.getMember(guildId, m.author.id)?.colorString ?? undefined : undefined,
            avatar: avatarOf(m.author.id, guildId),
            text: describe(m)
        }))
    };
}

function callState() {
    const channelId = callChannel();
    const juke = isPluginEnabled("Jukebox") ? jukebox.state() : undefined;
    return {
        channelName: channelId ? (ChannelStore.getChannel(channelId)?.name || "Call") : "",
        muted: MediaEngineStore.isSelfMute(),
        deaf: MediaEngineStore.isSelfDeaf(),
        jukebox: juke ? { playing: juke.playing && !juke.paused } : undefined
    };
}

function carryOut(action: { type?: string; text?: string; }) {
    try {
        switch (action?.type) {
            case "mute": return VoiceActions.toggleSelfMute();
            case "deafen": return VoiceActions.toggleSelfDeaf();
            case "disconnect": return (ChannelActions as any).selectVoiceChannel(null);
            case "jukebox": {
                if (!isPluginEnabled("Jukebox")) return;
                const s = jukebox.state();
                if (s.playing && !s.paused) jukebox.pause(true);
                else if (s.paused) jukebox.pause(false);
                else jukebox.playAll();
                return;
            }
            case "next":
                if (isPluginEnabled("Jukebox")) void jukebox.next();
                return;
            case "send": {
                // Only ever to your own call's chat, whatever the page says.
                const channelId = callChannel();
                const text = String(action.text ?? "").slice(0, 2000).trim();
                if (channelId && text) void sendMessage(channelId, { content: text });
                return;
            }
        }
    } catch (e) {
        console.error("[PartyHUD] Overlay action failed", action?.type, e);
    }
}

let timer: ReturnType<typeof setInterval> | undefined;
let last = "";
let busy = false;

async function feed() {
    if (busy) return;
    busy = true;
    try {
        const channelId = callChannel();
        const state = {
            list: members(),
            look: getLook(),
            me: UserStore.getCurrentUser()?.id,
            call: callState(),
            chat: chatState(channelId)
        };
        const json = JSON.stringify(state);
        const changed = json !== last;
        last = json;
        // Sent when something changed, and polled for what was picked in the overlay either way.
        const picked = await Native.drawOverlay(changed ? state : { ...state, unchanged: true }).catch(() => []) as unknown[];
        for (const a of picked ?? []) carryOut(a as { type?: string; });
    } finally {
        busy = false;
    }
}

// ---- Messages popping up ----

/** Shows a message in Deltacord's overlay (used by LetThrough too). */
export function notifyOwnOverlay(note: { avatar?: string; title: string; where?: string; text: string; tag?: string; call?: boolean; }) {
    if (timer) void Native.notifyOverlay(note).catch(() => { });
}

function onMessage({ message, optimistic }: { message: any; optimistic?: boolean; }) {
    if (optimistic || !message?.author || !timer || !settings.store.overlayNotifications) return;
    const me = UserStore.getCurrentUser()?.id;
    if (message.author.id === me) return;
    const channel = ChannelStore.getChannel(message.channel_id);
    if (!channel) return;
    const inCall = message.channel_id === callChannel();
    const guildId = channel.guild_id;
    const where = guildId ? `in #${channel.name}` : channel.name ? `in ${channel.name}` : "";

    if (!inCall) {
        // Do Not Disturb keeps everything else quiet (LetThrough sends what it lets through itself).
        if (StatusSetting?.getSetting() === "dnd") return;
        const mentioned = (message.mentions ?? []).some((u: any) => (u?.id ?? u) === me) || message.referenced_message?.author?.id === me;
        if (guildId) {
            if (!mentioned || UserGuildSettingsStore.isGuildOrCategoryOrChannelMuted(guildId, channel.id)) return;
        } else if (UserGuildSettingsStore.isChannelMuted(null, channel.id)) return;
    }

    notifyOwnOverlay({
        avatar: avatarOf(message.author.id, guildId, 64),
        title: (guildId && GuildMemberStore.getNick(guildId, message.author.id)) || message.author.global_name || message.author.username,
        where,
        text: describe(message),
        tag: inCall ? "call chat" : undefined,
        call: inCall
    });
}

// ---- Starting and stopping ----

export const ownOverlayWanted = () => settings.store.hud && settings.store.overlay === "deltacord" && !!Native;

export function startOwnOverlay() {
    if (timer || !Native) return;
    void Native.openOverlay(setupScript(), { screen: settings.store.overlayScreen, overDiscord: settings.store.overDiscord }).catch(() => { });
    void Native.setOverlayHotkey(settings.store.overlayHotkey || "").catch(() => { });
    last = "";
    fetchedFor = "";
    timer = setInterval(() => void feed(), 80);
    FluxDispatcher.subscribe("MESSAGE_CREATE", onMessage as any);
    void takeOverDiscordOverlay();
}

export function stopOwnOverlay() {
    clearInterval(timer);
    timer = undefined;
    FluxDispatcher.unsubscribe("MESSAGE_CREATE", onMessage as any);
    void Native?.closeOverlay().catch(() => { });
    void giveBackDiscordOverlay();
}

export function sayOwnOverlay(text: string) {
    if (timer) void Native?.sayOverlay(text, getLook()).catch(() => { });
}

/** Opens the call menu or the chat over the game from Discord's side (the command). */
export const openOwnOverlayPanel = (panel: "menu" | "chat") => Native?.toggleOverlayPanel(panel);
