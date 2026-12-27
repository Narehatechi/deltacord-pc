/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Party HUD: Deltacord's in-game overlay. Everyone in your call is shown as a Deltarune party with HP
 * bars that fill as they talk, and a text box says who joins and who flees. It draws over games
 * through Discord's overlay, and (if you want) in Discord's own window too.
 */

import { ApplicationCommandInputType, ApplicationCommandOptionType, findOption, sendBotMessage } from "@api/Commands";
import { Button } from "@components/Button";
import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";

import { openEditor } from "./editor";
import { callChannel, members, nameOf, startHud, stopHud } from "./hud";
import { getLook, setLook, sharpSizes } from "./look";
import { isOverlay, removeLayer, say } from "./overlay";
import { giveBackDiscordOverlay, openOwnOverlayPanel, ownOverlayWanted, sayOwnOverlay, startOwnOverlay, stopOwnOverlay } from "./ownOverlay";
import { settings } from "./settings";
import style from "./style.css?managed";

/** Whether this page shows the party itself: Discord's overlay (if that's the one picked), or Discord's window if asked. */
const here = () => isOverlay() ? settings.store.overlay === "discord" : settings.store.inDiscord;

let running = false;
let ownRunning = false;
let watcher: ReturnType<typeof setInterval> | undefined;

/** Starts or stops the HUD to match the settings (checked every second, so changes apply right away). */
function refresh() {
    const want = settings.store.hud && here();
    if (want !== running) {
        running = want;
        if (want) startHud();
        else stopHud();
    }
    // Deltacord's own overlay window is run from Discord's main window only.
    const own = !isOverlay() && ownOverlayWanted();
    if (own !== ownRunning) {
        ownRunning = own;
        if (own) startOwnOverlay();
        else stopOwnOverlay();
    }
}

// Who was in the call last time we looked, so joins and leaves can be told apart.
let lastChannel: string | undefined;
let lastPeople = new Set<string>();

function checkParty() {
    const channelId = callChannel();
    const people = new Set(members().map(m => m.id));
    if (channelId && channelId === lastChannel && settings.store.lines) {
        const look = getLook();
        const lines = [
            ...[...people].filter(id => !lastPeople.has(id)).map(id => look.joinText.replaceAll("{name}", nameOf(id))),
            ...[...lastPeople].filter(id => !people.has(id)).map(id => look.leaveText.replaceAll("{name}", nameOf(id)))
        ];
        for (const line of lines) {
            if (here()) say(line);
            if (ownRunning) sayOwnOverlay(line);
        }
    }
    lastChannel = channelId;
    lastPeople = people;
}

export default definePlugin({
    name: "PartyHUD",
    description: "Deltacord's in-game overlay: everyone in your call as a Deltarune party with HP bars that fill as they talk, and \"* Tulip joins the party!\" when people join. Shows over games through Discord's overlay; /partyhud also shows it in Discord's own window, and /partyhud-edit changes everything about how it looks.",
    authors: [Devs.Narehatechi],
    enabledByDefault: true,
    settings,
    managedStyle: style,

    flux: {
        // Read after Discord has updated its own lists.
        VOICE_STATE_UPDATES() {
            setTimeout(checkParty, 0);
        },
        VOICE_CHANNEL_SELECT() {
            setTimeout(checkParty, 0);
        }
    },

    settingsAboutComponent: () => <Button onClick={() => openEditor()}>Open the PartyHUD editor</Button>,

    toolboxActions: {
        "PartyHUD editor": () => openEditor()
    },

    commands: [
        {
            name: "partyhud-menu",
            description: "Open the call menu over your game (the same as its hotkey)",
            inputType: ApplicationCommandInputType.BUILT_IN,
            execute() {
                void openOwnOverlayPanel("menu");
            }
        },
        {
            name: "partyhud-chat",
            description: "Open your call's chat over your game",
            inputType: ApplicationCommandInputType.BUILT_IN,
            execute() {
                void openOwnOverlayPanel("chat");
            }
        },
        {
            name: "partyhud-layout",
            description: "Drag and resize everything in Deltacord's overlay (the party, popups, chat, stream, cameras)",
            inputType: ApplicationCommandInputType.BUILT_IN,
            execute() {
                void openOwnOverlayPanel("layout");
            }
        },
        {
            name: "partyhud-size",
            description: "Make the party HUD bigger or smaller",
            inputType: ApplicationCommandInputType.BUILT_IN,
            options: [{
                name: "size", description: "How big, in % (it snaps to the nearest size where the text stays sharp)",
                type: ApplicationCommandOptionType.INTEGER, required: true
            }],
            execute(args, ctx) {
                const wanted = Number(findOption(args, "size") ?? 100) / 100;
                const sizes = sharpSizes(getLook().textSize);
                const scale = sizes.reduce((a, b) => Math.abs(b - wanted) < Math.abs(a - wanted) ? b : a, sizes[0]);
                setLook({ scale });
                sendBotMessage(ctx.channel.id, { content: `* The party is ${Math.round(scale * 100)}% now (names ${Math.round(scale * getLook().textSize)}px).` });
            }
        },
        {
            name: "partyhud-edit",
            description: "Change how the party HUD looks: size, colours, place, text, everything",
            inputType: ApplicationCommandInputType.BUILT_IN,
            execute() {
                openEditor();
            }
        },
        {
            name: "partyhud",
            description: "Show or hide the party HUD in Discord's own window (it always shows over games)",
            inputType: ApplicationCommandInputType.BUILT_IN,
            execute(_, ctx) {
                settings.store.inDiscord = !settings.store.inDiscord;
                refresh();
                sendBotMessage(ctx.channel.id, {
                    content: settings.store.inDiscord
                        ? "* The party HUD shows in this window now. Join a call to see it. /partyhud again to hide it, /partyhud-edit to change how it looks."
                        : "* The party HUD only shows over games now (in Deltacord's own overlay, unless you picked Discord's in /partyhud-edit)."
                });
            }
        }
    ],

    start() {
        // If Discord closed while Deltacord's overlay had Discord's switched off, it's switched back on first.
        if (!ownOverlayWanted()) void giveBackDiscordOverlay();
        checkParty();
        refresh();
        watcher = setInterval(refresh, 1000);
    },

    stop() {
        clearInterval(watcher);
        running = false;
        ownRunning = false;
        stopHud();
        stopOwnOverlay();
        removeLayer();
    }
});
