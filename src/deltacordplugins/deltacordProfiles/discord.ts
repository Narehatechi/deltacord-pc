/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Reading your profile and putting a saved one on your account, two ways:
 *
 * - Into Discord's own profile editor (User Settings > Profiles): the saved profile becomes the editor's
 *   unsaved changes, with Discord's live preview, and Discord's own "Save Changes" button finishes it.
 *   This reuses Equicord's ProfileSets code, which does exactly that.
 * - Right away (the quick switcher): through the same endpoints Discord's editor saves to. Only what
 *   differs is sent. Anything that needs Nitro is tried separately, so the rest still loads.
 */

import { getCurrentProfile, imageUrlToBase64, loadPresetAsPending } from "@equicordplugins/profileSets/utils/profile";
import { getUserSettingLazy } from "@api/UserSettings";
import { FluxDispatcher, GuildStore, RestAPI, UserStore } from "@webpack/common";

import { addHistory, newId, OnlineStatus, ProfileData, SavedProfile } from "./storage";

const StatusSetting = getUserSettingLazy<string>("status", "status");
const CustomStatusSetting = getUserSettingLazy("status", "customStatus");

const me = () => {
    const user = UserStore.getCurrentUser();
    if (!user?.id) throw new Error("Discord hasn't finished loading yet.");
    return user;
};

export const guildName = (guildId?: string) => (guildId && GuildStore.getGuild(guildId)?.name) || "a server";

/** Your profile as it is right now (main, or in one server), with its pictures. */
export async function readCurrent(guildId?: string): Promise<ProfileData> {
    const data: ProfileData = await getCurrentProfile(guildId, { isGuildProfile: !!guildId });
    if (!guildId) {
        try {
            data.status = (StatusSetting?.getSetting() as OnlineStatus) ?? null;
        } catch {
            data.status = null;
        }
    }
    return data;
}

/** Saves your current profile: as a new one, or over an existing one (by id). */
export async function saveCurrent(options: { label: string; kind: "main" | "server"; guildId?: string; replaceId?: string; }): Promise<SavedProfile> {
    const user = me();
    if (options.kind === "server" && !options.guildId) throw new Error("Pick a server first.");
    const data = await readCurrent(options.kind === "server" ? options.guildId : undefined);
    return {
        id: options.replaceId ?? newId(),
        label: options.label.trim() || "My profile",
        kind: options.kind,
        guildId: options.kind === "server" ? options.guildId : undefined,
        guildName: options.kind === "server" ? guildName(options.guildId) : undefined,
        userId: user.id,
        savedAt: Date.now(),
        data
    };
}

// ---------------------------------------------------------------- into Discord's editor

/** Fills Discord's profile editor with a saved profile (main, or the server the editor shows). */
export async function fillEditor(profile: SavedProfile, guildId?: string) {
    const data = await withDataUrls(profile.data);
    await loadPresetAsPending({ name: profile.label, timestamp: profile.savedAt, ...data }, guildId, { isGuildProfile: !!guildId });
    if (!guildId && data.status) setOnlineStatus(data.status);
}

// ---------------------------------------------------------------- right away

export interface ApplyResult {
    changed: string[];
    skipped: { what: string; why: string; }[];
    /** Parts only Discord's editor can save (it's opened with them filled in). */
    viaEditor: string[];
}

function describeError(error: any): string {
    const body = error?.body;
    if (body && typeof body === "object") {
        if (typeof body.message === "string" && !body.errors) return body.message;
        // Field errors look like { errors: { bio: { _errors: [{ message }] } } } or { bio: ["Too long"] }.
        const walk = (v: any): string | undefined => {
            if (!v || typeof v !== "object") return undefined;
            if (Array.isArray(v) && typeof v[0] === "string") return v[0];
            if (Array.isArray(v._errors) && v._errors[0]?.message) return v._errors[0].message;
            for (const x of Object.values(v)) {
                const found = walk(x);
                if (found) return found;
            }
            return undefined;
        };
        const found = walk(body.errors ?? body);
        if (found) return found;
        if (typeof body.message === "string") return body.message;
    }
    if (error?.status === 429) return "Discord says to slow down; try again in a minute.";
    if (typeof error?.message === "string") return error.message;
    return error?.status ? `Discord said no (${error.status}).` : "Something went wrong.";
}

async function patch(url: string, body: Record<string, unknown>) {
    const res: any = await RestAPI.patch({ url, body });
    return res?.body;
}

/**
 * Sends one group of changes. If Discord refuses, each part is tried on its own, so one part that
 * needs Nitro (or anything else Discord says no to) doesn't stop the rest.
 */
async function send(url: string, parts: { label: string; body: Record<string, unknown>; }[], result: ApplyResult, after?: (body: any) => void) {
    const wanted = parts.filter(p => Object.keys(p.body).length);
    if (!wanted.length) return;
    try {
        after?.(await patch(url, Object.assign({}, ...wanted.map(p => p.body))));
        result.changed.push(...wanted.map(p => p.label));
        return;
    } catch (e) {
        if (wanted.length === 1) {
            result.skipped.push({ what: wanted[0].label, why: describeError(e) });
            return;
        }
    }
    for (const part of wanted) {
        try {
            after?.(await patch(url, part.body));
            result.changed.push(part.label);
        } catch (e) {
            result.skipped.push({ what: part.label, why: describeError(e) });
        }
    }
}

/** Pictures saved as links (from a phone's profiles file) are downloaded, the form Discord takes. */
async function withDataUrls(data: ProfileData): Promise<ProfileData> {
    const out = { ...data };
    for (const key of ["avatarDataUrl", "bannerDataUrl"] as const) {
        const v = out[key];
        if (typeof v === "string" && /^https?:/.test(v)) out[key] = await imageUrlToBase64(v);
    }
    return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const text = (s: string | null | undefined) => (s ?? "").trim();

function setOnlineStatus(status: OnlineStatus) {
    try {
        StatusSetting?.updateSetting(status);
    } catch { /* not available */ }
}

/** Puts a saved profile on your account right away, keeping a safety copy of what it replaces. */
export async function applyNow(profile: SavedProfile, guildIds?: string[]): Promise<ApplyResult> {
    const user = me();
    if (profile.userId && profile.userId !== user.id) throw new Error("This profile was saved on a different account.");
    const result: ApplyResult = { changed: [], skipped: [], viaEditor: [] };
    const saved = await withDataUrls(profile.data);

    if (profile.kind === "server") {
        const targets = guildIds?.length ? guildIds : profile.guildId ? [profile.guildId] : [];
        if (!targets.length) throw new Error("Pick at least one server.");
        for (const guildId of targets) {
            const where = targets.length > 1 ? ` (${guildName(guildId)})` : "";
            const current = await readCurrent(guildId);
            await addHistory({ id: newId(), at: Date.now(), replacedBy: profile.label, profile: { id: newId(), label: `Before "${profile.label}"`, kind: "server", guildId, guildName: guildName(guildId), userId: user.id, savedAt: Date.now(), data: current } });
            await send(`/guilds/${guildId}/members/@me`, [
                { label: `nickname${where}`, body: text(saved.globalName) !== text(current.globalName) ? { nick: text(saved.globalName) || null } : {} },
                { label: `server avatar${where}`, body: saved.avatarDataUrl !== current.avatarDataUrl ? { avatar: saved.avatarDataUrl ?? null } : {} },
                { label: `server banner${where}`, body: saved.bannerDataUrl !== current.bannerDataUrl ? { banner: saved.bannerDataUrl ?? null } : {} }
            ], result);
            await send(`/guilds/${guildId}/profile/@me`, [
                { label: `server bio${where}`, body: text(saved.bio) !== text(current.bio) ? { bio: saved.bio ?? "" } : {} },
                { label: `server pronouns${where}`, body: text(saved.pronouns) !== text(current.pronouns) ? { pronouns: saved.pronouns ?? "" } : {} },
                { label: `server theme colours${where}`, body: !same(saved.themeColors, current.themeColors) ? { theme_colors: saved.themeColors ?? null } : {} }
            ], result);
            if (saved.avatarDecoration !== undefined && !same(saved.avatarDecoration?.skuId, current.avatarDecoration?.skuId)) result.viaEditor.push(`server avatar decoration${where}`);
        }
        return result;
    }

    const current = await readCurrent();
    await addHistory({ id: newId(), at: Date.now(), replacedBy: profile.label, profile: { id: newId(), label: `Before "${profile.label}"`, kind: "main", userId: user.id, savedAt: Date.now(), data: current } });

    await send("/users/@me", [
        { label: "display name", body: text(saved.globalName) !== text(current.globalName) ? { global_name: text(saved.globalName) || null } : {} },
        { label: "avatar", body: saved.avatarDataUrl !== current.avatarDataUrl ? { avatar: saved.avatarDataUrl ?? null } : {} },
        { label: "banner", body: saved.bannerDataUrl !== current.bannerDataUrl ? { banner: saved.bannerDataUrl ?? null } : {} },
        {
            label: "avatar decoration", body: saved.avatarDecoration !== undefined && !same(saved.avatarDecoration?.skuId, current.avatarDecoration?.skuId)
                ? saved.avatarDecoration
                    ? { avatar_decoration_id: saved.avatarDecoration.skuId, avatar_decoration_sku_id: saved.avatarDecoration.skuId }
                    : { avatar_decoration_id: null, avatar_decoration_sku_id: null }
                : {}
        }
    ], result, body => { if (body?.id) FluxDispatcher.dispatch({ type: "CURRENT_USER_UPDATE", user: body }); });

    await send("/users/@me/profile", [
        { label: "bio", body: text(saved.bio) !== text(current.bio) ? { bio: saved.bio ?? "" } : {} },
        { label: "pronouns", body: text(saved.pronouns) !== text(current.pronouns) ? { pronouns: saved.pronouns ?? "" } : {} },
        { label: "banner colour", body: saved.accentColor !== undefined && saved.accentColor !== current.accentColor ? { accent_color: saved.accentColor ?? null } : {} },
        { label: "theme colours", body: saved.themeColors !== undefined && !same(saved.themeColors, current.themeColors) ? { theme_colors: saved.themeColors ?? null } : {} },
        {
            label: "profile effect", body: saved.profileEffect !== undefined && !same(saved.profileEffect?.skuId, current.profileEffect?.skuId)
                ? { profile_effect_id: saved.profileEffect?.skuId ?? null }
                : {}
        }
    ], result);

    if (saved.primaryGuildId !== undefined && saved.primaryGuildId !== current.primaryGuildId) {
        try {
            await RestAPI.put({
                url: "/users/@me/clan",
                body: saved.primaryGuildId ? { identity_guild_id: saved.primaryGuildId, identity_enabled: true } : { identity_guild_id: null, identity_enabled: false }
            });
            result.changed.push("server tag");
        } catch (e) {
            result.skipped.push({ what: "server tag", why: describeError(e) });
        }
    }

    if (saved.customStatus !== undefined && !same(saved.customStatus, current.customStatus)) {
        try {
            const expires = Number(saved.customStatus?.expiresAtMs ?? 0);
            CustomStatusSetting?.updateSetting({
                text: saved.customStatus?.text ?? "",
                expiresAtMs: expires > Date.now() ? String(expires) : "0",
                emojiId: saved.customStatus?.emojiId ?? "0",
                emojiName: saved.customStatus?.emojiName ?? "",
                createdAtMs: String(Date.now())
            } as any);
            result.changed.push("custom status");
        } catch (e) {
            result.skipped.push({ what: "custom status", why: describeError(e) });
        }
    }
    if (saved.status && saved.status !== current.status) {
        setOnlineStatus(saved.status);
        result.changed.push("online status");
    }

    // Nameplates and name styles are only saved through Discord's own editor.
    if (saved.nameplate !== undefined && !same(saved.nameplate?.skuId, current.nameplate?.skuId)) result.viaEditor.push("nameplate");
    if (saved.displayNameStyles !== undefined && !same(saved.displayNameStyles, current.displayNameStyles)) result.viaEditor.push("name style");
    return result;
}
