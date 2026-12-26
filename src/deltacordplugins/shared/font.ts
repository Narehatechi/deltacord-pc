/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The Determination Mono font, kept in one place for every Deltacord plugin. Its letters are drawn on a
 * grid of 16 pixels to the line, so it's sharp at 16px, 32px and 48px and blurry in between: Deltacord
 * only uses those sizes.
 */

import fontBase64 from "file://../../splash/DeterminationMono.ttf?base64";

export { fontBase64 };

/** A name of its own, so the font is there even when DeltacordTheme's font setting is off. */
export const DETERMINATION = "\"Deltacord Determination\", \"Determination Mono\", monospace";

let added = false;

/** Makes the font available on this page (Discord's window or the in-game overlay). */
export function addDeterminationFont() {
    if (added && document.getElementById("dc-determination-font")) return;
    added = true;
    const style = document.createElement("style");
    style.id = "dc-determination-font";
    style.textContent = `@font-face { font-family: "Deltacord Determination"; src: url(data:font/ttf;base64,${fontBase64}) format("truetype"); }`;
    document.head.append(style);
}
