/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Devs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import soulBase64 from "file://soul.png?base64";

/*
 * Every right-click menu as a Deltarune menu: a black box with a white border, the pixel font, and the
 * SOUL beside the entry you're on, which turns yellow. Only CSS, on the accessibility roles Discord
 * gives its menus, so it covers all of them (messages, people, channels, servers, the message box,
 * pictures) and keeps working when Discord renames its classes.
 */

const settings = definePluginSettings({
    soul: {
        type: OptionType.BOOLEAN,
        description: "Show the SOUL beside the entry you're on.",
        default: true,
        onChange: apply
    },
    yellow: {
        type: OptionType.BOOLEAN,
        description: "Turn the entry you're on yellow, like in Deltarune.",
        default: true,
        onChange: apply
    },
    font: {
        type: OptionType.BOOLEAN,
        description: "Use the Determination Mono font in menus.",
        default: true,
        onChange: apply
    }
});

const MENU = `[role="menu"]`;
const ITEM = `${MENU} [role^="menuitem"]`;
const ON = `:is(${ITEM}:hover, ${ITEM}:focus-visible, ${ITEM}[class*="focused"])`;
const DANGER = `[class*="colorDanger"], [class*="danger"]`;

function css() {
    const { soul, yellow, font } = settings.store;
    return `
${MENU} {
    background: #000 !important;
    border: 3px solid #fff !important;
    border-radius: 0 !important;
    box-shadow: 0 0 0 2px #000, 0 10px 30px rgb(0 0 0 / 0.6) !important;
    ${font ? "font-family: \"Determination Mono\", monospace !important;" : ""}
}
${MENU} * {
    ${font ? "font-family: \"Determination Mono\", monospace !important;" : ""}
}
${MENU} [role="separator"] {
    background: #fff !important;
    opacity: 0.25;
}

${ITEM} {
    position: relative;
    border-radius: 0 !important;
    ${soul ? "padding-left: 26px !important;" : ""}
    color: #fff;
}
${ITEM}:not(${DANGER}) [class*="label"] {
    color: #fff;
}
${ITEM}[aria-disabled="true"], ${ITEM}[aria-disabled="true"] * {
    color: #555 !important;
}

${ON} {
    background: transparent !important;
    color: ${yellow ? "#ffff00" : "#fff"} !important;
}
${ON}:not(${DANGER}) :is([class*="label"], [class*="subtext"], svg) {
    color: ${yellow ? "#ffff00" : "#fff"} !important;
}
${ON}:is(${DANGER}), ${ON}:is(${DANGER}) * {
    color: #ff4d4d !important;
}

${soul ? `
${ITEM}::before {
    content: "";
    position: absolute;
    left: 6px;
    top: 50%;
    width: 14px;
    height: 14px;
    margin-top: -7px;
    background: url(data:image/png;base64,${soulBase64}) center / contain no-repeat;
    image-rendering: pixelated;
    visibility: hidden;
}
${ON}::before {
    visibility: visible;
}` : ""}
`;
}

let style: HTMLStyleElement | undefined;

function apply() {
    if (style) style.textContent = css();
}

export default definePlugin({
    name: "DeltaruneMenus",
    description: "Every right-click menu becomes a Deltarune menu: a black box with a white border, the pixel font, and the SOUL beside the entry you're on.",
    authors: [Devs.Narehatechi],
    enabledByDefault: true,
    settings,
    start() {
        style = document.createElement("style");
        style.id = "deltacord-deltarune-menus";
        document.head.append(style);
        apply();
    },
    stop() {
        style?.remove();
        style = undefined;
    }
});
