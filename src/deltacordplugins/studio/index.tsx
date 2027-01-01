/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Deltacord Studio: change Discord to look however you like. Ctrl+Alt+E (or the toolbox, or
 * /studio) opens edit mode: click anything, move it, resize it, recolor it, change its font and
 * corners, make it see-through, or hide it. Keep several layouts and switch between them. It all
 * goes on top of the Deltacord theme, and Ctrl+Alt+Shift+E switches every change off at once
 * (for when something important got hidden).
 */

import { ApplicationCommandInputType, sendBotMessage } from "@api/Commands";
import { definePluginSettings } from "@api/Settings";
import { Devs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";

import { addDeterminationFont } from "../deltacordTheme/font";
import { isEditing, setEditing, setModeListener } from "./editor";
import * as model from "./model";
import style from "./style.css?managed";

const settings = definePluginSettings({
    paused: {
        type: OptionType.BOOLEAN,
        description: "Switch every Studio change off for now (Ctrl+Alt+Shift+E), without losing them.",
        default: false,
        onChange: () => apply()
    }
});

let sheet: HTMLStyleElement | undefined;
let unsubscribe: (() => void) | undefined;

function apply() {
    if (!sheet) return;
    const css = settings.store.paused && !isEditing() ? "" : model.toCss(model.current(), isEditing());
    sheet.textContent = css;
    if (!isEditing()) model.rememberCss(css);
}

function toggleEditing() {
    if (settings.store.paused && !isEditing()) settings.store.paused = false;
    setEditing(!isEditing());
}

function onKey(e: KeyboardEvent) {
    if (!(e.ctrlKey && e.altKey && e.key.toLowerCase() === "e")) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.shiftKey) {
        if (isEditing()) setEditing(false);
        settings.store.paused = !settings.store.paused;
        apply();
        return;
    }
    toggleEditing();
}

export default definePlugin({
    name: "Studio",
    description: "Deltacord Studio: change Discord however you like. Ctrl+Alt+E, then click anything to move it, resize it, recolor it, change its font, corners and see-through, or hide it; keep several layouts. Ctrl+Alt+Shift+E switches every change off.",
    authors: [Devs.Narehatechi],
    enabledByDefault: true,
    settings,
    managedStyle: style,

    toolboxActions: {
        "Open Deltacord Studio (Ctrl+Alt+E)": toggleEditing,
        "Switch Studio changes on or off (Ctrl+Alt+Shift+E)": () => {
            settings.store.paused = !settings.store.paused;
            apply();
        }
    },

    commands: [{
        name: "studio",
        description: "Change how Discord looks: move, resize, recolor or hide anything (Ctrl+Alt+E)",
        inputType: ApplicationCommandInputType.BUILT_IN,
        execute(_args, ctx) {
            toggleEditing();
            if (isEditing()) sendBotMessage(ctx.channel.id, { content: "* Deltacord Studio is open. Click anything to change it; Esc when you're done." });
        }
    }],

    start() {
        addDeterminationFont();
        sheet = document.createElement("style");
        sheet.id = "deltacord-studio";
        // Last time's look straight away, so Discord doesn't flash back to normal while it loads.
        sheet.textContent = settings.store.paused ? "" : model.quickCss();
        document.head.append(sheet);
        unsubscribe = model.onChange(apply);
        setModeListener(() => apply());
        void model.load().then(apply);
        document.addEventListener("keydown", onKey, true);
    },

    stop() {
        setEditing(false);
        document.removeEventListener("keydown", onKey, true);
        unsubscribe?.();
        sheet?.remove();
        sheet = undefined;
    }
});
