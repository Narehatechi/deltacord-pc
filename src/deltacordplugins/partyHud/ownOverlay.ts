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
import { search, wreq } from "@webpack";
import { ChannelActions, ChannelStore, Flux, FluxDispatcher, GuildMemberStore, MediaEngineStore, MessageActions, MessageStore, UserGuildSettingsStore, UserStore, VoiceActions } from "@webpack/common";
import css from "file://style.css";

import { fontBase64 } from "../deltacordTheme/font";
import * as jukebox from "../jukebox/player";
import { partyEngine } from "./draw";
import { editPage } from "./editPage";
import { callChannel, members, nameOf } from "./hud";
import { layoutPage } from "./layoutPage";
import { getLook, Look, PRESETS, resetLook, setLook } from "./look";
import { Media, mediaOf } from "./media";
import { overlayPage } from "./overlayPage";
import { settings } from "./settings";
import { streamPage } from "./streamPage";
import { nextStream, startStreamView, stopStreamView, streamAnswer, streamMenuState, toggleCameras, toggleStream } from "./streamView";

const Native = VencordNative.pluginHelpers.PartyHUD as PluginNative<typeof import("./native")>;
const StatusSetting = getUserSettingLazy<string>("status", "status");

// ---- The overlay page ----

const setupScript = () => `(() => { const E = (${partyEngine.toString()})(); (${overlayPage.toString()})(E, ${JSON.stringify(css)}, ${JSON.stringify(fontBase64)}); (${streamPage.toString()})(); (${layoutPage.toString()})(); (${editPage.toString()})(); })();`;

// ---- Turning Discord's own overlay off, and back on ----

const RESTORE_KEY = "PartyHUD_discordOverlay";

/** Discord's overlay settings, if they can be found. Nothing is changed if they can't. */
/** Discord's OverlayRenderStore: it holds whether the overlay is on ({ oopEnabled, legacyEnabled }). */
function discordOverlayStore(): any {
    try {
        const all = (Flux.Store as any).getAll?.() ?? [];
        return all.find((s: any) => typeof s.getGlobalEnabledStatus === "function")
            ?? all.find((s: any) => /overlay/i.test(s.getName?.() ?? "") && typeof s.isEnabled === "function");
    } catch {
        return undefined;
    }
}

/** Whether Discord's overlay is on: the newer one ("oop", drawn inside the game) and the older one. */
function discordOverlayOn(store: any): { enabled: boolean; legacyEnabled: boolean; } | undefined {
    try {
        if (typeof store?.getGlobalEnabledStatus === "function") {
            const s = store.getGlobalEnabledStatus() ?? {};
            return { enabled: !!s.oopEnabled, legacyEnabled: !!s.legacyEnabled };
        }
        if (typeof store?.isEnabled === "function") return { enabled: !!store.isEnabled(), legacyEnabled: !!store.isLegacyEnabled?.() };
    } catch {
        // Unknown.
    }
    return undefined;
}

function setDiscordOverlay(enabled: boolean, legacyEnabled?: boolean) {
    // Both spellings: older Discord calls the newer overlay "enabled", newer Discord "oopEnabled".
    FluxDispatcher.dispatch({ type: "OVERLAY_SET_ENABLED", enabled, oopEnabled: enabled, legacyEnabled: legacyEnabled ?? false } as any);
}

/** The bits of Discord's own code that switch its overlay on and off, for partyhud-overlay-check.txt. */
function overlaySource() {
    const lines: string[] = [];
    try {
        for (const id of Object.keys(search("getGlobalEnabledStatus"))) {
            const code = String(wreq.m[id]);
            const actions = [...new Set(code.match(/\bOVERLAY_[A-Z_]+/g) ?? [])];
            lines.push(`Module ${id}: actions ${actions.join(", ")}`);
            let at = code.indexOf("oopEnabled");
            for (let n = 0; at >= 0 && n < 6; n++) {
                lines.push(`  ...${code.slice(Math.max(0, at - 300), at + 300).replace(/\s+/g, " ")}...`);
                at = code.indexOf("oopEnabled", at + 300);
            }
        }
    } catch (e) {
        lines.push(`Couldn't read Discord's code: ${e}`);
    }
    return lines.join("\n");
}

/** Everything Discord has about its overlay, for partyhud-overlay-check.txt. */
function overlayReport(stage: string) {
    const lines = [`Stage: ${stage}`, `Replace Discord's overlay: ${settings.store.replaceDiscordOverlay}`];
    try {
        for (const s of (Flux.Store as any).getAll?.() ?? []) {
            const name = s.getName?.() ?? s.constructor?.displayName ?? "";
            if (!/overlay/i.test(name)) continue;
            const proto = Object.getPrototypeOf(s);
            const methods = Object.getOwnPropertyNames(proto).filter(k => k !== "constructor" && typeof proto[k] === "function");
            const values = methods.filter(k => /^(is|get)/.test(k) && proto[k].length === 0).map(k => {
                try {
                    const v = s[k]();
                    return `${k}=${typeof v === "object" ? JSON.stringify(v)?.slice(0, 80) : String(v)}`;
                } catch {
                    return `${k}=?`;
                }
            });
            lines.push(`Store ${name}: ${values.join(", ")}`, `  methods: ${methods.join(", ")}`);
        }
    } catch (e) {
        lines.push(`Couldn't list stores: ${e}`);
    }
    return lines.join("\n");
}

async function takeOverDiscordOverlay() {
    if (!settings.store.replaceDiscordOverlay) return;
    // Its window, if it has one, is hidden whatever the setting does.
    void Native?.hideDiscordOverlay(true).catch(() => { });
    const store = discordOverlayStore();
    const before = overlayReport("before");
    setTimeout(() => {
        const still = discordOverlayOn(discordOverlayStore());
        const result = still && (still.enabled || still.legacyEnabled) ? "STILL ON after switching it off" : "switched off";
        void Native?.writeOverlayCheck(`Result: ${result}\n\n${before}\n\n${overlayReport("5 seconds after switching it off")}\n\nDiscord's code:\n${overlaySource()}`).catch(() => { });
    }, 5000);
    if (!store) return;
    try {
        const on = discordOverlayOn(store);
        if (!on || (!on.enabled && !on.legacyEnabled)) return;
        if (!(await DataStore.get(RESTORE_KEY))) await DataStore.set(RESTORE_KEY, on);
        setDiscordOverlay(false, false);
    } catch (e) {
        console.error("[PartyHUD] Couldn't switch Discord's overlay off", e);
    }
}

/** Puts Discord's overlay back the way it was (also when Discord starts after Deltacord's was left on). */
export async function giveBackDiscordOverlay() {
    void Native?.hideDiscordOverlay(false).catch(() => { });
    const saved = await DataStore.get<{ enabled: boolean; legacyEnabled?: boolean; }>(RESTORE_KEY);
    if (!saved) return;
    try {
        setDiscordOverlay(saved.enabled, saved.legacyEnabled);
    } finally {
        await DataStore.del(RESTORE_KEY);
    }
}

/** The "switch Discord's overlay off" setting was flipped: takes effect now, not on the next restart. */
export function discordOverlayChoiceChanged(replace: boolean) {
    if (replace && ownOverlayWanted()) void takeOverDiscordOverlay();
    else void giveBackDiscordOverlay();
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
    const { media, spoilers, onlyLink } = mediaOf(m);
    // A Tenor or GIPHY link that's shown as its GIF needs no text too.
    let text = onlyLink ? "" : plain(m.content ?? "");
    if (spoilers) text = `${text}${text ? " " : ""}(${spoilers === 1 ? "a spoiler" : `${spoilers} spoilers`})`;
    if (!text && !media.length && m.attachments?.length) text = "(sent a file)";
    if (!text && !media.length && m.embeds?.length) text = "(sent an embed)";
    if (!text && !media.length && (m.stickerItems?.length || m.sticker_items?.length)) text = "(sent a sticker)";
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
            text: describe(m),
            media: mediaOf(m).media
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
        jukebox: juke ? { playing: juke.playing && !juke.paused } : undefined,
        streams: streamMenuState()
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
            case "stream": return toggleStream();
            case "nextStream": return nextStream();
            case "cameras": return toggleCameras();
            case "look": return changeLook((action as { patch?: unknown; }).patch);
            case "preset": {
                const p = PRESETS.find(x => x.name === (action as { name?: string; }).name);
                if (p) resetLook(p.look);
                return;
            }
            case "pref": return changePref(action as { key?: string; value?: unknown; });
            case "rtc-answer":
            case "rtc-retry": return streamAnswer(action as { type: string; id?: string; sdp?: string; });
            case "layout": {
                // Kept small and plain: only numbers, in the places the overlay knows.
                const json = JSON.stringify((action as { layout?: unknown; }).layout ?? {});
                if (json.length < 4000 && /^[{}[\]":,.\-\w ]*$/.test(json)) settings.store.overlayLayout = json;
                return;
            }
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
            chat: chatState(channelId),
            layout: overlayLayout(),
            prefs: overlayPrefs(),
            presets: PRESETS.map(p => p.name)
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

// ---- Changes from the editor in the overlay (EDIT) ----

/** Only these, with these kinds of values, whatever the page sends. */
const LOOK_KEYS: Partial<Record<keyof Look, (v: unknown) => boolean>> = {
    place: v => ["top-left", "top-right", "bottom-left", "bottom-right", "top", "bottom", "left", "right", "free"].includes(v as string),
    scale: v => typeof v === "number" && v >= 0.25 && v <= 4,
    rowStyle: v => v === "inline" || v === "stacked",
    avatar: v => typeof v === "number" && v >= 0 && v <= 64,
    showHp: v => typeof v === "boolean",
    hideSelf: v => typeof v === "boolean",
    idleFade: v => typeof v === "number" && v >= 0 && v <= 60,
    panelOpacity: v => typeof v === "number" && v >= 0 && v <= 100
};

function changeLook(patch: unknown) {
    if (!patch || typeof patch !== "object") return;
    const ok: Partial<Look> = {};
    for (const [k, v] of Object.entries(patch)) if (LOOK_KEYS[k as keyof Look]?.(v)) (ok as any)[k] = v;
    if (Object.keys(ok).length) setLook(ok);
}

const OPACITY_KEYS = ["notes", "chat", "menu", "line", "stream", "cameras"];

function changePref({ key, value }: { key?: string; value?: unknown; }) {
    switch (key) {
        case "streamView":
        case "cameraView":
        case "showMine":
        case "overlayNotifications":
        case "lines":
            if (typeof value === "boolean") settings.store[key] = value;
            return;
        case "streamSize":
            if (value === "small" || value === "medium" || value === "large") settings.store.streamSize = value;
            return;
        case "opacity": {
            if (!value || typeof value !== "object") return;
            const ok: Record<string, number> = {};
            for (const [k, v] of Object.entries(value)) if (OPACITY_KEYS.includes(k) && typeof v === "number" && v >= 0.2 && v <= 1) ok[k] = Math.round(v * 100) / 100;
            settings.store.overlayOpacity = JSON.stringify(ok);
        }
    }
}

function overlayPrefs() {
    let opacity = {};
    try {
        opacity = JSON.parse(settings.store.overlayOpacity || "{}");
    } catch {
        // Defaults.
    }
    return {
        videos: true,
        streamView: settings.store.streamView,
        cameraView: settings.store.cameraView,
        showMine: settings.store.showMine,
        streamSize: settings.store.streamSize,
        overlayNotifications: settings.store.overlayNotifications,
        lines: settings.store.lines,
        opacity
    };
}

/** Where things in the overlay were dragged to. */
export function overlayLayout(): Record<string, any> {
    try {
        const l = JSON.parse(settings.store.overlayLayout || "{}");
        return l && typeof l === "object" ? l : {};
    } catch {
        return {};
    }
}

// ---- Messages popping up ----

/** Shows a message in Deltacord's overlay (used by LetThrough too). */
export function notifyOwnOverlay(note: { avatar?: string; title: string; where?: string; text: string; tag?: string; call?: boolean; media?: Media[]; }) {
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
        media: mediaOf(message).media,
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
    startStreamView();
    FluxDispatcher.subscribe("MESSAGE_CREATE", onMessage as any);
    void takeOverDiscordOverlay();
}

export function stopOwnOverlay() {
    clearInterval(timer);
    timer = undefined;
    stopStreamView();
    FluxDispatcher.unsubscribe("MESSAGE_CREATE", onMessage as any);
    void Native?.closeOverlay().catch(() => { });
    void giveBackDiscordOverlay();
}

export function sayOwnOverlay(text: string) {
    if (timer) void Native?.sayOverlay(text, getLook()).catch(() => { });
}

/** Opens the call menu or the chat over the game from Discord's side (the command). */
export const openOwnOverlayPanel = (panel: "menu" | "chat" | "layout") => Native?.toggleOverlayPanel(panel);
