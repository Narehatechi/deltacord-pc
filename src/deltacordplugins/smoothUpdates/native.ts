/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Notices when Deltacord's file was replaced by an update (from Deltacord's own updater, the installer,
 * or by hand) while Discord was running, so it can restart at a good moment instead of mid-call.
 */

import { statSync } from "original-fs";

// Deltacord's file itself (this code is inside it).
const FILE = __dirname;
const startedWith = (() => {
    try {
        return statSync(FILE).mtimeMs;
    } catch {
        return 0;
    }
})();

/** Whether a newer Deltacord is waiting for Discord to restart. */
export function updateWaiting() {
    try {
        const now = statSync(FILE).mtimeMs;
        // Settled for a few seconds, so it isn't caught halfway through being written.
        return !!startedWith && now !== startedWith && Date.now() - now > 3000;
    } catch {
        return false;
    }
}
