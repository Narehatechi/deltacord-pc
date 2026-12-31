/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ApplicationCommandInputType, sendBotMessage } from "@api/Commands";
import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";

import { toast } from "../deltalogger/ui";
import { markPlaying, startButton, stopButton } from "./button";
import { giveBackMic } from "./call";
import { loadLibrary } from "./library";
import { closePanel, togglePanel } from "./panel";
import * as player from "./player";
import { settings } from "./settings";
import style from "./style.css?managed";

function onKey(e: KeyboardEvent) {
    if (e.ctrlKey && e.altKey && e.key.toLowerCase() === "j") {
        e.preventDefault();
        togglePanel();
    } else if (e.ctrlKey && e.altKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        void player.setMonitor(!player.isMonitoring()).then(() =>
            toast(player.isMonitoring() ? "* Hearing your mic. Ctrl+Alt+M again to stop." : "* Stopped hearing your mic."));
    }
}

let stopListening: (() => void) | undefined;

export default definePlugin({
    name: "Jukebox",
    description: "Play music and sound effects into voice calls, like Deltacord's mobile Jukebox, from a button next to the soundboard (or Ctrl+Alt+J). Songs, an effects pad, repeat and shuffle, and fun effects like 8-bit, robot and chipmunk. Your voice can go backwards, and you can hear your own mic (Ctrl+Alt+M). Needs the free VB-CABLE for others to hear it.",
    authors: [Devs.Narehatechi],
    settings,
    managedStyle: style,
    commands: [{
        name: "jukebox-check",
        description: "Plays a test tone through the Jukebox and listens to what Discord gets, to find out why it's choppy",
        inputType: ApplicationCommandInputType.BUILT_IN,
        async execute(_args, ctx) {
            sendBotMessage(ctx.channel.id, { content: "* Checking the Jukebox. A quiet beep goes into the cable for 10 seconds (people in your call may hear it)." });
            const text = await player.selfCheck(t => toast(t));
            const summary = text.split("\n").filter(l => /^(Tone|VB-CABLE|Settings Discord|Stopped)/.test(l)).join("\n");
            sendBotMessage(ctx.channel.id, { content: `* Done. Saved to jukebox-check.txt in Deltacord's folder.\n\`\`\`\n${summary}\n\`\`\`` });
        }
    }],
    toolboxActions: {
        "Open the Jukebox": togglePanel,
        "Hear my mic (on/off)": () => void player.setMonitor(!player.isMonitoring())
    },
    flux: {
        VOICE_CHANNEL_SELECT({ channelId }: { channelId: string | null; }) {
            if (!channelId) player.leftCall();
            else setTimeout(player.joinedCall, 1500);
        }
    },
    async start() {
        // If Discord closed mid-song last time, put the real mic back first.
        await giveBackMic().catch(() => { });
        void loadLibrary();
        document.addEventListener("keydown", onKey, true);
        if (settings.store.button) startButton();
        stopListening = player.onPlayerChange(() => markPlaying(player.state().playing));
    },
    async stop() {
        document.removeEventListener("keydown", onKey, true);
        stopListening?.();
        stopButton();
        closePanel();
        await player.shutDown();
    }
});
