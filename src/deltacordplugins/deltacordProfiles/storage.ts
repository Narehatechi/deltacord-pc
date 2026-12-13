/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Saved profiles, kept in Deltacord's own storage: the list (small), each profile's full contents with its
 * pictures (one entry each), and the safety copies taken before each load (the last 5, for Undo).
 */

import * as DataStore from "@api/DataStore";
import { ProfilePreset } from "@vencord/discord-types";

export type OnlineStatus = "online" | "idle" | "dnd" | "invisible";

/** Everything a profile holds. Pictures are data URLs, ready to upload again. */
export type ProfileData = Omit<ProfilePreset, "name" | "timestamp"> & {
    /** Online, idle, do not disturb or invisible (main profiles only). */
    status?: OnlineStatus | null;
};

export interface SavedProfile {
    id: string;
    label: string;
    kind: "main" | "server";
    /** Server profiles: the server it was saved from. */
    guildId?: string;
    guildName?: string;
    userId: string;
    savedAt: number;
    data: ProfileData;
}

/** A safety copy of your profile, taken just before a load changed it. */
export interface HistoryEntry {
    id: string;
    at: number;
    /** What was loaded over it (for the list). */
    replacedBy: string;
    profile: SavedProfile;
}

const LIST_KEY = "DeltacordProfiles_list";
const PROFILE_KEY = (id: string) => `DeltacordProfiles_profile_${id}`;
const HISTORY_KEY = "DeltacordProfiles_history";
const MAX_HISTORY = 5;

/** The list holds everything but the pictures, so it loads fast. */
type ListEntry = Omit<SavedProfile, "data"> & { data: Omit<ProfileData, "avatarDataUrl" | "bannerDataUrl">; hasAvatar: boolean; hasBanner: boolean; };

let list: ListEntry[] = [];
let loaded = false;
const listeners = new Set<() => void>();

export function onProfilesChange(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
}

const changed = () => listeners.forEach(fn => {
    try {
        fn();
    } catch { /* a closed window */ }
});

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

function toEntry(p: SavedProfile): ListEntry {
    const { avatarDataUrl, bannerDataUrl, ...rest } = p.data;
    return { ...p, data: rest, hasAvatar: !!avatarDataUrl, hasBanner: !!bannerDataUrl };
}

export async function loadProfiles() {
    const saved = await DataStore.get<ListEntry[]>(LIST_KEY);
    list = Array.isArray(saved) ? saved : [];
    loaded = true;
    changed();
}

export const isLoaded = () => loaded;

/** The saved profiles, without their pictures (see getProfile for the full one). */
export const listProfiles = (kind?: "main" | "server") => kind ? list.filter(p => p.kind === kind) : list;

export async function getProfile(id: string): Promise<SavedProfile | undefined> {
    return DataStore.get<SavedProfile>(PROFILE_KEY(id));
}

/** Adds a profile, or replaces the one with the same id (keeping its place in the list). */
export async function putProfile(profile: SavedProfile) {
    await DataStore.set(PROFILE_KEY(profile.id), profile);
    const entry = toEntry(profile);
    const i = list.findIndex(p => p.id === profile.id);
    list = i >= 0 ? list.map((p, j) => j === i ? entry : p) : [...list, entry];
    await DataStore.set(LIST_KEY, list);
    changed();
}

export async function renameProfile(id: string, label: string) {
    const full = await getProfile(id);
    if (!full) return;
    await putProfile({ ...full, label: label.trim() || full.label });
}

export async function deleteProfile(id: string) {
    list = list.filter(p => p.id !== id);
    await DataStore.set(LIST_KEY, list);
    await DataStore.del(PROFILE_KEY(id));
    changed();
}

export async function moveProfile(id: string, by: number) {
    const i = list.findIndex(p => p.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    list = next;
    await DataStore.set(LIST_KEY, list);
    changed();
}

// ---------------------------------------------------------------- safety copies (Undo)

export async function getHistory(): Promise<HistoryEntry[]> {
    return (await DataStore.get<HistoryEntry[]>(HISTORY_KEY)) ?? [];
}

export async function addHistory(entry: HistoryEntry) {
    const history = [entry, ...await getHistory()].slice(0, MAX_HISTORY);
    await DataStore.set(HISTORY_KEY, history);
    changed();
}

export async function dropHistory(id: string) {
    await DataStore.set(HISTORY_KEY, (await getHistory()).filter(h => h.id !== id));
    changed();
}

// ---------------------------------------------------------------- export and import

export interface ExportFile {
    format: "deltacord-profiles";
    version: 1;
    exportedAt: number;
    profiles: SavedProfile[];
}

export async function exportAll(): Promise<ExportFile> {
    const profiles = (await Promise.all(list.map(p => getProfile(p.id)))).filter((p): p is SavedProfile => !!p);
    return { format: "deltacord-profiles", version: 1, exportedAt: Date.now(), profiles };
}

/**
 * Reads a profiles file: Deltacord's own (from PC or phone), or the list file from Deltacord for
 * Android's profiles folder (profiles.json), which has no pictures in it.
 */
export function parseImport(text: string): SavedProfile[] {
    const json = JSON.parse(text);
    if (json?.format === "deltacord-profiles" && Array.isArray(json.profiles)) {
        return json.profiles.filter((p: any) => p && typeof p.label === "string" && p.data && (p.kind === "main" || p.kind === "server"));
    }
    // Deltacord for Android: { version: 1, profiles: [{ name, avatarHash, pronouns, bio, themeColors, accentColor, ... }] }
    if (json?.version === 1 && Array.isArray(json.profiles)) {
        return json.profiles.filter((p: any) => p && typeof p.label === "string").map((p: any): SavedProfile => ({
            id: newId(),
            label: p.label,
            kind: p.kind === "server" ? "server" : "main",
            guildId: p.guildId,
            guildName: p.guildName,
            userId: p.userId ?? "",
            savedAt: p.savedAt ?? Date.now(),
            data: {
                globalName: p.name ?? null,
                bio: p.bio ?? "",
                pronouns: p.pronouns ?? "",
                themeColors: p.themeColors ?? null,
                accentColor: p.accentColor ?? null,
                avatarDataUrl: p.avatarHash && p.userId
                    ? `https://cdn.discordapp.com/${p.kind === "server" && p.guildId ? `guilds/${p.guildId}/users/${p.userId}/avatars` : `avatars/${p.userId}`}/${p.avatarHash}.${String(p.avatarHash).startsWith("a_") ? "gif" : "png"}?size=1024`
                    : null
            }
        }));
    }
    throw new Error("That isn't a Deltacord profiles file.");
}

/** Adds imported profiles (as new ones, so nothing is overwritten). */
export async function importProfiles(profiles: SavedProfile[]) {
    for (const p of profiles) await putProfile({ ...p, id: newId() });
    return profiles.length;
}
