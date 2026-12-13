/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Settings } from "@api/Settings";

/*
 * The "* " before messages: only CSS, on the element Discord puts each message's text in, so Discord's
 * own drawing is never touched. Replies and quoted messages above a message don't get one.
 */

const CSS = `
li[id^="chat-messages-"] [id^="message-content-"]:not([class*="repliedTextContent"]):not(:empty)::before,
.dv-typing::before {
    content: "* ";
}
`;

let style: HTMLStyleElement | undefined;

export function applyLook() {
    const on = Settings.plugins.Deltavoice?.enabled && Settings.plugins.Deltavoice?.asterisk !== false;
    if (!on) {
        style?.remove();
        style = undefined;
        return;
    }
    if (!style) {
        style = document.createElement("style");
        style.id = "deltavoice-look";
        style.textContent = CSS;
        document.head.append(style);
    }
}

export function removeLook() {
    style?.remove();
    style = undefined;
}
