/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Devs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";

/*
 * Battle Box: Discord in the style of a Deltarune battle box. Square corners everywhere, black boxes with
 * white borders, menus that light up in the accent color.
 *
 * Most of it rests on things that survive Discord updates: its corner-radius variables and the
 * accessibility roles on menus, tooltips and lists. A few parts use Discord's class names (matched by
 * their stable start, like "channelTextArea_"); if Discord renames those, only those parts fall back.
 */

const ROOT = ":root:root, .theme-dark.theme-dark, .theme-light.theme-light, .theme-darker.theme-darker, .theme-midnight.theme-midnight, .visual-refresh.visual-refresh";
const MENUS = `[role="menu"], [role="listbox"]`;
const TOOLTIPS = `[role="tooltip"], [class^="tooltip_"]`;
const DIALOGS = `[role="dialog"] > [class^="root_"], [class^="modal_"][role="dialog"], [class*="popout_"][role="dialog"]`;
const HOVERED = `[role^="menuitem"]:hover, [role^="menuitem"]:focus-visible, [role^="menuitem"][class*="focused"], [role="option"][aria-selected="true"], [role="option"]:hover`;

const settings = definePluginSettings({
    border: {
        type: OptionType.SLIDER,
        description: "Border thickness, in pixels.",
        markers: [1, 2, 3, 4],
        default: 2,
        stickToMarkers: true,
        onChange: apply
    },
    pills: {
        type: OptionType.BOOLEAN,
        description: "Make rounded pill shapes, like some buttons and badges, square as well.",
        default: true,
        onChange: apply
    },
    chatBox: {
        type: OptionType.BOOLEAN,
        description: "Put a box around the message box.",
        default: true,
        onChange: apply
    },
    tooltipsFont: {
        type: OptionType.BOOLEAN,
        description: "Use the pixel font in tooltips.",
        default: true,
        onChange: apply
    }
});

function css() {
    const { border, pills, chatBox, tooltipsFont } = settings.store;
    const w = `${border}px`;
    return `
${ROOT} {
    --radius-xs: 0px;
    --radius-sm: 0px;
    --radius-md: 0px;
    --radius-lg: 0px;
    --radius-xl: 0px;
    --radius-xxl: 0px;
    ${pills ? "--radius-round: 0px;" : ""}
}

:is(${MENUS}), :is(${TOOLTIPS}), :is(${DIALOGS}) {
    border: ${w} solid #fff !important;
    border-radius: 0 !important;
    box-shadow: 0 0 0 2px #000, 0 10px 30px rgb(0 0 0 / 0.6) !important;
}
:is(${MENUS}), :is(${TOOLTIPS}) {
    background: #000 !important;
}
:is(${TOOLTIPS}) {
    color: #fff !important;
    ${tooltipsFont ? "font-family: \"Determination Mono\", monospace !important;" : ""}
}

[role^="menuitem"], [role="option"] {
    border-radius: 0 !important;
}
:is(${HOVERED}) {
    background: var(--deltacord-accent, #b48cff) !important;
    color: #000 !important;
}
:is(${HOVERED}) * {
    color: #000 !important;
}

${chatBox ? `
form [class^="channelTextArea_"], form [class*=" channelTextArea_"] {
    border: ${w} solid #fff !important;
    border-radius: 0 !important;
}` : ""}

article[class*="embedFull_"] {
    border: 1px solid rgb(255 255 255 / 0.35) !important;
    border-left: 4px solid var(--deltacord-accent, #b48cff) !important;
    border-radius: 0 !important;
}

pre, code, .hljs {
    border-radius: 0 !important;
}
pre {
    border: 1px solid rgb(255 255 255 / 0.35) !important;
}

input:not([type="checkbox"]):not([type="radio"]):not([type="range"]), textarea, select {
    border-radius: 0 !important;
}

::-webkit-scrollbar-thumb, ::-webkit-scrollbar-track {
    border-radius: 0 !important;
}
`;
}

let style: HTMLStyleElement | undefined;

function apply() {
    if (style) style.textContent = css();
}

export default definePlugin({
    name: "BattleBox",
    description: "A theme that makes Discord look like a Deltarune battle box: square corners, black boxes with white borders, and menus that light up in your accent color. Works with any DeltacordTheme colors.",
    authors: [Devs.Narehatechi],
    settings,
    start() {
        style = document.createElement("style");
        style.id = "deltacord-battle-box";
        document.head.append(style);
        apply();
    },
    stop() {
        style?.remove();
        style = undefined;
    }
});
