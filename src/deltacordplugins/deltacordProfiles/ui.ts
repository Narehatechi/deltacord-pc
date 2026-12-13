/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The profiles window (top-bar button, your account menu, /profile, Ctrl+Alt+P): every saved profile as
 * a preview card, saving your current one with a SAVE box, loading right away (onto any servers you
 * tick, for server profiles), Undo, and moving profiles between PC and phone with a file.
 */

import { GuildStore, SettingsRouter, UserStore } from "@webpack/common";

import { ask, button, h, openModal, toast } from "../deltalogger/ui";
import { applyNow, ApplyResult, fillEditor, guildName, saveCurrent } from "./discord";
import {
    deleteProfile, dropHistory, exportAll, getHistory, getProfile, HistoryEntry, importProfiles, listProfiles, moveProfile,
    onProfilesChange, parseImport, putProfile, renameProfile, SavedProfile
} from "./storage";

const STATUS_COLORS: Record<string, string> = { online: "#23a55a", idle: "#f0b232", dnd: "#f23f43", invisible: "#80848e" };
const SAVE_LINES = [
    "* The thought of your new look fills you with DETERMINATION.",
    "* Seeing your profile in its folder... It fills you with DETERMINATION.",
    "* The power of a fresh profile shines within you.",
    "* Your profile is safe in the Dark World. You're filled with DETERMINATION."
];

type Tab = "main" | "server" | "history";

const hex = (n: number | null | undefined) => n == null ? undefined : `#${n.toString(16).padStart(6, "0")}`;

async function attempt<T>(run: () => Promise<T>): Promise<T | undefined> {
    try {
        return await run();
    } catch (err) {
        toast(`* ${(err as Error)?.message ?? err}`);
        return undefined;
    }
}

/** Asks for a name. Resolves to undefined if cancelled. */
export function askName(title: string, initial: string): Promise<string | undefined> {
    return new Promise(resolve => {
        let done = false;
        const input = h("input", { class: "dc-input dp-name-input", value: initial, maxlength: "60" });
        const finish = (value?: string) => {
            if (done) return;
            done = true;
            close();
            resolve(value);
        };
        input.addEventListener("keydown", e => { if (e.key === "Enter") finish(input.value.trim() || initial); });
        const close = openModal(title, h("div", null, input,
            h("div", { class: "dc-buttons" }, button("OK", () => finish(input.value.trim() || initial), "primary"), button("Cancel", () => finish()))),
        { onClose: () => finish() });
        setTimeout(() => { input.focus(); input.select(); }, 30);
    });
}

/** A Deltarune save box: no sound, just the box and a line. */
function saveBox(profile: SavedProfile) {
    const line = SAVE_LINES[Math.floor(Math.random() * SAVE_LINES.length)];
    const name = UserStore.getCurrentUser()?.globalName || UserStore.getCurrentUser()?.username || "You";
    const box = h("div", { class: "dp-savebox", role: "status" },
        h("div", { class: "dp-savebox-line" }, line),
        h("div", { class: "dp-savebox-file" },
            h("div", { class: "dp-savebox-row" }, h("span", null, name), h("span", null, profile.kind === "server" ? `SERVER: ${profile.guildName}` : "MAIN PROFILE")),
            h("div", { class: "dp-savebox-row dp-savebox-place" }, h("span", null, profile.label), h("span", null, new Date(profile.savedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })))),
        h("div", { class: "dp-savebox-saved" }, "File saved."));
    document.body.append(box);
    box.addEventListener("click", () => box.remove());
    setTimeout(() => box.classList.add("dp-savebox-out"), 2600);
    setTimeout(() => box.remove(), 3000);
}

/** Says what a load did, with Undo. */
function report(label: string, result: ApplyResult, undo?: HistoryEntry) {
    const lines = [
        result.changed.length ? `* Loaded "${label}": ${result.changed.join(", ")}.` : `* "${label}" is already your profile.`,
        ...result.skipped.map(s => `* Skipped ${s.what}: ${s.why}`),
        ...result.viaEditor.length ? [`* ${result.viaEditor.join(" and ")} can only be saved in Discord's profile settings.`] : []
    ];
    const close = openModal("PROFILE LOADED", h("div", null,
        lines.map(l => h("p", { class: "dp-report-line" }, l)),
        h("div", { class: "dc-buttons" },
            result.viaEditor.length > 0 && button("Finish in profile settings", () => {
                close();
                SettingsRouter.openUserSettings("profile_panel");
            }, "primary"),
            undo && result.changed.length > 0 && button("Undo", () => void attempt(async () => {
                close();
                const r = await applyNow(undo.profile);
                await dropHistory(undo.id);
                toast(r.skipped.length ? `* Put back, except: ${r.skipped.map(s => s.what).join(", ")}.` : "* Put back the way it was.");
            })),
            button("OK", () => close()))));
}

/** Loads a profile right away (a server profile asks which servers first). */
async function load(profile: SavedProfile) {
    let guilds: string[] | undefined;
    if (profile.kind === "server") {
        guilds = await pickServers(profile);
        if (!guilds?.length) return;
    }
    const result = await attempt(() => applyNow(profile, guilds));
    if (!result) return;
    const undo = (await getHistory())[0];
    report(profile.label, result, guilds && guilds.length > 1 ? undefined : undo);
}

/** Which servers to put a server profile on (the one it was saved from is ticked). */
function pickServers(profile: SavedProfile, opts: { title?: string; action?: string; single?: boolean; hint?: string; } = {}): Promise<string[] | undefined> {
    return new Promise(resolve => {
        let done = false;
        const picked = new Set(profile.guildId ? [profile.guildId] : []);
        const guilds = GuildStore.getGuildsArray().sort((a, b) => a.name.localeCompare(b.name));
        const search = h("input", { class: "dc-input dp-search", type: "search", placeholder: "Search your servers" });
        const list = h("div", { class: "dp-server-list" });
        const draw = () => {
            const q = search.value.trim().toLowerCase();
            list.replaceChildren(...guilds.filter(g => !q || g.name.toLowerCase().includes(q)).map(g => {
                const box = h("input", { type: opts.single ? "radio" : "checkbox", name: "dp-server", checked: picked.has(g.id) });
                box.addEventListener("change", () => {
                    if (opts.single) picked.clear();
                    if (box.checked) picked.add(g.id); else picked.delete(g.id);
                    count.textContent = `${picked.size} picked`;
                });
                return h("label", { class: "dp-server" }, box, h("span", null, g.name));
            }));
        };
        const count = h("span", { class: "dp-hint" }, `${picked.size} picked`);
        const finish = (value?: string[]) => {
            if (done) return;
            done = true;
            close();
            resolve(value);
        };
        search.addEventListener("input", draw);
        draw();
        const close = openModal(opts.title ?? `LOAD "${profile.label.toUpperCase()}" ON...`, h("div", null,
            h("p", { class: "dp-hint" }, opts.hint ?? "Tick every server this profile should go on."), search, list,
            h("div", { class: "dc-buttons" }, count, button(opts.action ?? "Load it", () => finish([...picked]), "primary"), button("Cancel", () => finish()))),
        { onClose: () => finish() });
    });
}

// ---------------------------------------------------------------- the cards

/** A preview of a profile, like a small Discord profile. */
export function card(profile: SavedProfile, actions: Node[]) {
    const d = profile.data;
    const [top, bottom] = d.themeColors?.length ? d.themeColors.map(hex) : [hex(d.accentColor), undefined];
    const banner = h("div", {
        class: "dp-banner",
        style: d.bannerDataUrl
            ? `background-image:url("${d.bannerDataUrl}")`
            : `background:${top ?? "#2b2d31"}`
    });
    const avatar = h("div", { class: "dp-avatar-wrap" },
        d.avatarDataUrl ? h("img", { class: "dp-avatar", src: d.avatarDataUrl, alt: "" }) : h("div", { class: "dp-avatar dp-avatar-none" }),
        d.avatarDecoration?.asset && h("img", { class: "dp-decoration", src: `https://cdn.discordapp.com/avatar-decoration-presets/${d.avatarDecoration.asset}.png?size=160&passthrough=true`, alt: "" }),
        !!d.status && h("span", { class: "dp-status", style: `background:${STATUS_COLORS[d.status] ?? "#80848e"}`, title: d.status }));
    const name = d.globalName || UserStore.getCurrentUser()?.globalName || UserStore.getCurrentUser()?.username || "";
    const extras = [
        d.profileEffect && "effect",
        d.nameplate && "nameplate",
        d.primaryGuildId && `tag: ${GuildStore.getGuild(d.primaryGuildId)?.name ?? "a server"}`,
        d.displayNameStyles && "name style"
    ].filter(Boolean) as string[];
    return h("div", { class: "dp-card", style: bottom ? `--dp-theme:linear-gradient(${top}, ${bottom})` : "" },
        h("div", { class: "dp-card-label" },
            h("span", { class: "dp-card-title" }, profile.label),
            h("span", { class: "dp-kind" }, profile.kind === "server" ? profile.guildName ?? "Server" : "Main")),
        h("div", { class: "dp-preview" },
            banner,
            avatar,
            h("div", { class: "dp-body" },
                h("div", { class: "dp-name" }, name),
                d.pronouns && h("div", { class: "dp-pronouns" }, d.pronouns),
                d.customStatus?.text && h("div", { class: "dp-custom-status" }, `💬 ${d.customStatus.text}`),
                d.bio && h("div", { class: "dp-bio" }, d.bio),
                extras.length > 0 && h("div", { class: "dp-extras" }, extras.map(e => h("span", { class: "dp-chip" }, e))))),
        h("div", { class: "dp-actions" }, actions));
}

function savedCard(profile: SavedProfile) {
    return card(profile, [
        button("Load", () => void load(profile), "primary"),
        button("In settings", () => void attempt(async () => {
            if (profile.kind === "server" && profile.guildId) {
                await fillEditor(profile, profile.guildId);
                SettingsRouter.openUserSettings("profile_panel");
                toast("* Filled in. Pick the server in Per-server Profiles if needed, then press Save Changes.");
            } else {
                await fillEditor(profile);
                SettingsRouter.openUserSettings("profile_panel");
                toast("* Filled in. Press Save Changes to keep it.");
            }
        })),
        button("Save over", () => void attempt(async () => {
            if (!await ask("SAVE OVER", `Replace "${profile.label}" with your profile as it is now?`, "Save over it")) return;
            const fresh = await saveCurrent({ label: profile.label, kind: profile.kind, guildId: profile.guildId, replaceId: profile.id });
            await putProfile(fresh);
            saveBox(fresh);
        })),
        button("Rename", () => void attempt(async () => {
            const label = await askName("RENAME", profile.label);
            if (label) await renameProfile(profile.id, label);
        })),
        button("↑", () => void moveProfile(profile.id, -1)),
        button("↓", () => void moveProfile(profile.id, 1)),
        button("Delete", () => void attempt(async () => {
            if (await ask("DELETE", `Delete "${profile.label}"? This can't be undone.`, "Delete")) await deleteProfile(profile.id);
        }), "danger")
    ]);
}

async function saveNew(kind: "main" | "server") {
    let guildId: string | undefined;
    if (kind === "server") {
        const picked = await pickServers({ id: "", label: "server profile", kind: "server", userId: "", savedAt: 0, data: {} },
            { title: "SAVE A SERVER PROFILE", action: "Save from this server", single: true, hint: "Which server's profile should be saved?" });
        if (!picked?.length) return;
        guildId = picked[0];
    }
    const label = await askName("NAME THIS PROFILE", kind === "server" ? `${guildName(guildId)} profile` : "My profile");
    if (!label) return;
    const profile = await attempt(() => saveCurrent({ label, kind, guildId }));
    if (!profile) return;
    await putProfile(profile);
    saveBox(profile);
}

function download(name: string, text: string) {
    const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "application/json" })), download: name });
    document.body.append(a);
    a.click();
    a.remove();
}

function pickFile(): Promise<string | undefined> {
    return new Promise(resolve => {
        const input = h("input", { type: "file", accept: ".deltaprofiles,.json,application/json", style: "display:none" });
        input.addEventListener("change", async () => {
            const file = input.files?.[0];
            input.remove();
            resolve(file ? await file.text() : undefined);
        });
        document.body.append(input);
        input.click();
    });
}

// ---------------------------------------------------------------- the window

let closeOpen: (() => void) | undefined;

export function openProfiles(tab: Tab = "main") {
    closeOpen?.();
    let current: Tab = tab;
    const body = h("div", { class: "dp-window" });
    let drawing = 0;

    const draw = async () => {
        const mine = ++drawing;
        const tabs = h("div", { class: "dp-tabs" },
            (["main", "server", "history"] as Tab[]).map(t => h("button", {
                class: `dp-tab${t === current ? " dp-active" : ""}`, type: "button", onclick: () => { current = t; void draw(); }
            }, t === "main" ? `MAIN (${listProfiles("main").length})` : t === "server" ? `SERVERS (${listProfiles("server").length})` : "UNDO")));
        const tools = h("div", { class: "dc-buttons" },
            current === "main" && button("+ Save my current profile", () => void saveNew("main"), "primary"),
            current === "server" && button("+ Save a server profile", () => void saveNew("server"), "primary"),
            current !== "history" && button("Export all", () => void attempt(async () => {
                download(`deltacord-profiles-${new Date().toISOString().slice(0, 10)}.deltaprofiles`, JSON.stringify(await exportAll()));
                toast("* Exported. Import this file in Deltacord on your phone or another PC.");
            })),
            current !== "history" && button("Import", () => void attempt(async () => {
                const textIn = await pickFile();
                if (!textIn) return;
                const n = await importProfiles(parseImport(textIn));
                toast(`* Imported ${n} profile${n === 1 ? "" : "s"}.`);
            })));

        let content: Node;
        if (current === "history") {
            const history = await getHistory();
            if (mine !== drawing) return;
            content = h("div", null,
                h("p", { class: "dp-hint" }, "Before every load, Deltacord keeps a copy of the profile it replaces. The last 5 are here."),
                history.length
                    ? h("div", { class: "dp-grid" }, history.map(entry => card(entry.profile, [
                        h("span", { class: "dp-hint" }, `${new Date(entry.at).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}, before "${entry.replacedBy}"`),
                        button("Put back", () => void attempt(async () => {
                            const r = await applyNow(entry.profile);
                            await dropHistory(entry.id);
                            report(entry.profile.label, r);
                        }), "primary"),
                        button("Keep as a profile", () => void attempt(async () => {
                            const label = await askName("NAME THIS PROFILE", entry.profile.label);
                            if (label) await putProfile({ ...entry.profile, label });
                        }))
                    ])))
                    : h("div", { class: "dp-empty" }, "* Nothing to undo yet."));
        } else {
            const entries = listProfiles(current);
            const full = (await Promise.all(entries.map(e => getProfile(e.id)))).filter((p): p is SavedProfile => !!p);
            if (mine !== drawing) return;
            content = full.length
                ? h("div", { class: "dp-grid" }, full.map(p => savedCard(p)))
                : h("div", { class: "dp-empty" }, current === "main"
                    ? "* No saved profiles yet. Save your current one to start."
                    : "* No server profiles yet. Save one from a server where you've set a server profile.");
        }
        body.replaceChildren(tabs, tools, content);
    };

    void draw();
    const stop = onProfilesChange(() => void draw());
    closeOpen = openModal("PROFILES", body, {
        wide: true,
        onClose: () => {
            stop();
            closeOpen = undefined;
        }
    });
}

/** Loads a profile by name (for /profile load). */
export async function loadByName(name: string) {
    const entry = listProfiles().find(p => p.label.toLowerCase() === name.trim().toLowerCase())
        ?? listProfiles().find(p => p.label.toLowerCase().includes(name.trim().toLowerCase()));
    if (!entry) throw new Error(`No saved profile called "${name}".`);
    const full = await getProfile(entry.id);
    if (!full) throw new Error("That profile's data is missing.");
    await load(full);
    return full;
}

export async function saveNamed(label: string) {
    const profile = await saveCurrent({ label, kind: "main" });
    await putProfile(profile);
    saveBox(profile);
    return profile;
}

export { load as loadProfile };
