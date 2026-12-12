/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The Jukebox's songs and sound effects: the list in Deltacord's settings, the files themselves in
 * Deltacord's own storage, so they stay after a restart.
 */

import * as DataStore from "@api/DataStore";

export interface Track {
    id: string;
    name: string;
    size: number;
}

export type Shelf = "songs" | "effects";

export const LIMITS: Record<Shelf, number> = { songs: 60 * 1024 * 1024, effects: 5 * 1024 * 1024 };

const LIST_KEY = (shelf: Shelf) => `Jukebox_${shelf}`;
const FILE_KEY = (id: string) => `Jukebox_file_${id}`;

const lists: Record<Shelf, Track[]> = { songs: [], effects: [] };
const listeners = new Set<() => void>();

export const tracks = (shelf: Shelf) => lists[shelf];

export function onLibraryChange(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
}

async function saveList(shelf: Shelf) {
    await DataStore.set(LIST_KEY(shelf), lists[shelf]);
    listeners.forEach(fn => fn());
}

export async function loadLibrary() {
    for (const shelf of ["songs", "effects"] as Shelf[]) {
        const saved = await DataStore.get<Track[]>(LIST_KEY(shelf));
        lists[shelf] = Array.isArray(saved) ? saved : [];
    }
    listeners.forEach(fn => fn());
}

export const prettyName = (name: string) => name.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/_/g, " ").trim() || "Untitled";

/** Adds files; returns the names of any that were too big. */
export async function addFiles(shelf: Shelf, files: File[]) {
    const tooBig: string[] = [];
    for (const file of files) {
        if (file.size > LIMITS[shelf]) {
            tooBig.push(file.name);
            continue;
        }
        const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
        await DataStore.set(FILE_KEY(id), await file.arrayBuffer());
        lists[shelf] = [...lists[shelf], { id, name: prettyName(file.name), size: file.size }];
    }
    await saveList(shelf);
    return tooBig;
}

export async function removeTrack(shelf: Shelf, id: string) {
    lists[shelf] = lists[shelf].filter(t => t.id !== id);
    await DataStore.del(FILE_KEY(id));
    await saveList(shelf);
}

export async function moveTrack(shelf: Shelf, id: string, by: number) {
    const list = [...lists[shelf]];
    const i = list.findIndex(t => t.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    lists[shelf] = list;
    await saveList(shelf);
}

export const readTrack = (id: string) => DataStore.get<ArrayBuffer>(FILE_KEY(id));
