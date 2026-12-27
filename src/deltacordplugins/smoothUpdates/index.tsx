/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Smooth updates. A Discord call lives inside the part of Discord that has to restart for an update to
 * load, so no update can keep a call going. Instead:
 * - an update that arrives while you're in a call waits until you leave it, then Discord restarts by
 *   itself (only when you aren't typing, and never in a call);
 * - or you restart right away and you're put back in the same call as soon as Discord is back,
 *   muted or deafened the way you were;
 * - Deltacord's own Restart buttons (the updater's too) also put you back in your call.
 */

import { showNotification } from "@api/Notifications";
import { definePluginSettings } from "@api/Settings";
import { Devs } from "@utils/constants";
import { relaunch } from "@utils/native";
import definePlugin, { OptionType, PluginNative } from "@utils/types";
import { ChannelActions, ChannelStore, FluxDispatcher, MediaEngineStore, SelectedChannelStore, UserStore, VoiceActions } from "@webpack/common";

const Native = VencordNative.pluginHelpers.SmoothUpdates as PluginNative<typeof import("./native")>;
const KEY = "DeltacordSmoothUpdates_rejoin";

const settings = definePluginSettings({
    when: {
        type: OptionType.SELECT,
        description: "When Deltacord was updated and Discord needs to restart",
        options: [
            { label: "Wait until I leave the call, then restart by itself", value: "leave", default: true },
            { label: "Restart right away and put me back in the call", value: "now" },
            { label: "Just tell me", value: "ask" }
        ]
    },
    rejoin: {
        type: OptionType.BOOLEAN,
        description: "Put me back in my call after Discord restarts for an update (or any Restart button)",
        default: true
    }
});

const inCall = () => !!SelectedChannelStore.getVoiceChannelId();

/** Remembers the call, so it's joined again when Discord is back. */
function rememberCall() {
    const channelId = SelectedChannelStore.getVoiceChannelId();
    if (!channelId || !settings.store.rejoin) return localStorage.removeItem(KEY);
    localStorage.setItem(KEY, JSON.stringify({
        channelId,
        muted: MediaEngineStore.isSelfMute(),
        deaf: MediaEngineStore.isSelfDeaf(),
        at: Date.now()
    }));
}

export function restartAndRejoin() {
    rememberCall();
    relaunch();
}

let lastTyped = 0;
const typed = () => {
    lastTyped = Date.now();
};

let poll: ReturnType<typeof setInterval> | undefined;
let told = false;
let restarting = false;

function check() {
    if (restarting) return;
    void Native.updateWaiting().then(waiting => {
        if (!waiting || restarting) return;
        const call = inCall();
        const mode = settings.store.when;
        if (!told) {
            told = true;
            if (mode === "now" && call) return restartAndRejoin();
            showNotification({
                title: "* Deltacord was updated.",
                body: call
                    ? mode === "leave"
                        ? "It restarts by itself when you leave the call. Click to restart now: you'll be put back in the call."
                        : "Click to restart now: you'll be put back in the call."
                    : mode === "ask" ? "Click to restart Discord and load it." : "Discord restarts in a moment to load it (click to restart now).",
                permanent: call || mode === "ask",
                onClick: restartAndRejoin
            });
        }
        if (mode === "ask") return;
        // Out of a call (or just left it), and not typing: a good moment.
        if (!call && Date.now() - lastTyped > 20_000) {
            restarting = true;
            setTimeout(() => {
                restarting = false;
                if (!inCall() && Date.now() - lastTyped > 20_000) relaunch();
            }, 5000);
        }
    }).catch(() => { });
}

/** Back after a restart: joins the call again. */
function rejoin() {
    let saved: { channelId?: string; muted?: boolean; deaf?: boolean; at?: number; } | null = null;
    try {
        saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    } catch {
        // Nothing saved.
    }
    localStorage.removeItem(KEY);
    if (!saved?.channelId || !saved.at || Date.now() - saved.at > 3 * 60_000) return;
    const { channelId } = saved;
    let tries = 0;
    const go = () => {
        tries++;
        // Once Discord knows who you are and the channel is loaded.
        if (!UserStore.getCurrentUser() || !ChannelStore.getChannel(channelId)) {
            if (tries < 60) setTimeout(go, 500);
            return;
        }
        if (SelectedChannelStore.getVoiceChannelId() === channelId) return;
        try {
            if (saved!.muted !== undefined && saved!.muted !== MediaEngineStore.isSelfMute()) VoiceActions.toggleSelfMute();
            if (saved!.deaf !== undefined && saved!.deaf !== MediaEngineStore.isSelfDeaf()) VoiceActions.toggleSelfDeaf();
            (ChannelActions as any).selectVoiceChannel(channelId);
            showNotification({ title: "* You're back in the call.", body: "Deltacord was updated while you were in it.", noPersist: true });
        } catch (e) {
            console.error("[SmoothUpdates] Couldn't join the call again", e);
        }
    };
    setTimeout(go, 1000);
}

export default definePlugin({
    name: "SmoothUpdates",
    description: "Deltacord updates without dropping your call: it waits until you leave the call to restart Discord, or restarts and puts you straight back in the same call.",
    authors: [Devs.Narehatechi],
    enabledByDefault: true,
    settings,

    start() {
        rejoin();
        (window as any).__dcBeforeRelaunch = rememberCall;
        document.addEventListener("keydown", typed, true);
        FluxDispatcher.subscribe("VOICE_CHANNEL_SELECT", check);
        poll = setInterval(check, 15_000);
    },

    stop() {
        delete (window as any).__dcBeforeRelaunch;
        document.removeEventListener("keydown", typed, true);
        FluxDispatcher.unsubscribe("VOICE_CHANNEL_SELECT", check);
        clearInterval(poll);
        poll = undefined;
    }
});
