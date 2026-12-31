/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { DATA_DIR } from "@main/utils/constants";
import { IpcMainInvokeEvent } from "electron";
import { writeFileSync } from "fs";
import { join } from "path";

/** The self-check's report, in Deltacord's folder (jukebox-check.txt). */
export function writeCheck(_e: IpcMainInvokeEvent, text: string) {
    const file = join(DATA_DIR, "jukebox-check.txt");
    writeFileSync(file, String(text).slice(0, 200_000));
    return file;
}
