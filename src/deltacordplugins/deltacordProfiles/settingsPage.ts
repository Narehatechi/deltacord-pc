/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Saved profiles inside Discord's own profile settings (User Settings > Profiles):
 * - a strip of saved-profile cards above the editor (main profiles on Main Profile, server profiles on
 *   Per-server Profiles). "Use" fills Discord's editor, with its live preview; Discord's own Save
 *   Changes keeps it.
 * - a "Saved" tab next to Discord's two, with every saved profile in full.
 *
 * Discord's page is found by its tabs ("Main Profile", "Per-server Profiles"), which screen readers rely
 * on, so this keeps working when Discord renames its styles. If they can't be found, nothing is added.
 */

import { UserProfileSettingsStore } from "@webpack/common";

import { ask, button, h, toast } from "../deltalogger/ui";
import { fillEditor, saveCurrent } from "./discord";
import { getProfile, listProfiles, onProfilesChange, putProfile, SavedProfile } from "./storage";
import { askName, card, loadProfile, openProfiles } from "./ui";

const MARK = "data-dp";
const MAIN_TAB = /^main profile$/i;
const SERVER_TAB = /^per[- ]server profiles?$/i;

let observer: MutationObserver | undefined;
let scheduled = false;
let unsubscribe: (() => void) | undefined;
let savedActive = false;

const tabText = (el: Element) => (el.textContent ?? "").trim();

function findTabs(): HTMLElement | undefined {
    for (const list of document.querySelectorAll<HTMLElement>('[role="tablist"]')) {
        const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')];
        if (tabs.some(t => MAIN_TAB.test(tabText(t))) && tabs.some(t => SERVER_TAB.test(tabText(t)))) return list;
    }
    return undefined;
}

/** Which of Discord's two tabs is showing. */
function discordTab(list: HTMLElement): "main" | "server" {
    const selected = [...list.querySelectorAll<HTMLElement>('[role="tab"]')].find(t => !t.hasAttribute(MARK) && t.getAttribute("aria-selected") === "true");
    return selected && SERVER_TAB.test(tabText(selected)) ? "server" : "main";
}

async function use(profile: SavedProfile, kind: "main" | "server") {
    try {
        const guildId = kind === "server" ? UserProfileSettingsStore.selectedGuildId : undefined;
        if (kind === "server" && !guildId) return toast("* Pick a server above first.");
        await fillEditor(profile, guildId);
        toast("* Filled in. Press Save Changes to keep it.");
    } catch (err) {
        toast(`* ${(err as Error)?.message ?? err}`);
    }
}

async function saveFromEditor(kind: "main" | "server") {
    const guildId = kind === "server" ? UserProfileSettingsStore.selectedGuildId : undefined;
    if (kind === "server" && !guildId) return toast("* Pick a server above first.");
    const label = await askName("NAME THIS PROFILE", kind === "server" ? "Server profile" : "My profile");
    if (!label) return;
    try {
        // Saves what the editor shows, unsaved changes included.
        const profile = await saveCurrent({ label, kind, guildId });
        await putProfile(profile);
        toast(`* Saved "${profile.label}".`);
    } catch (err) {
        toast(`* ${(err as Error)?.message ?? err}`);
    }
}

async function drawStrip(strip: HTMLElement, kind: "main" | "server") {
    const entries = listProfiles(kind);
    const full = (await Promise.all(entries.map(e => getProfile(e.id)))).filter((p): p is SavedProfile => !!p);
    strip.dataset.kind = kind;
    strip.replaceChildren(
        h("div", { class: "dp-strip-head" },
            h("span", { class: "dp-strip-title" }, `SAVED ${kind === "server" ? "SERVER " : ""}PROFILES`),
            button("Save what's here", () => void saveFromEditor(kind), "primary"),
            button("Open all", () => openProfiles(kind))),
        full.length
            ? h("div", { class: "dp-strip-row" }, full.map(p => h("div", { class: "dp-strip-card" },
                card(p, [button("Use", () => void use(p, kind), "primary")]))))
            : h("div", { class: "dp-hint" }, kind === "server"
                ? "No saved server profiles yet. Set one up below and press \"Save what's here\"."
                : "No saved profiles yet. Press \"Save what's here\" to save the profile below."));
}

async function drawSavedPanel(panel: HTMLElement) {
    const full = (await Promise.all(listProfiles().map(e => getProfile(e.id)))).filter((p): p is SavedProfile => !!p);
    panel.replaceChildren(
        h("div", { class: "dc-buttons" }, button("Open the profiles window", () => openProfiles(), "primary")),
        full.length
            ? h("div", { class: "dp-grid" }, full.map(p => card(p, [
                button("Load now", () => void loadProfile(p), "primary"),
                button("Fill the editor", () => void (async () => {
                    const kind = p.kind;
                    if (kind === "server" && !await ask("FILL THE EDITOR", "This goes into Per-server Profiles, for the server picked there. Go on?", "Fill it")) return;
                    await use(p, kind);
                })())
            ])))
            : h("div", { class: "dp-empty" }, "* No saved profiles yet."));
}

/** The "Saved" tab: hides Discord's editor and shows every saved profile instead. */
function setSaved(list: HTMLElement, on: boolean) {
    savedActive = on;
    list.classList.toggle("dp-saved-on", on);
    const content = list.parentElement;
    content?.classList.toggle("dp-saved-on", on);
    let panel = content?.querySelector<HTMLElement>(`:scope > [${MARK}="panel"]`);
    if (on && content) {
        if (!panel) {
            panel = h("div", { [MARK]: "panel", class: "dp-saved-panel" });
            list.after(panel);
        }
        void drawSavedPanel(panel);
    } else {
        panel?.remove();
    }
    list.querySelector<HTMLElement>(`[${MARK}="tab"]`)?.setAttribute("aria-selected", String(on));
}

function place() {
    scheduled = false;
    const list = findTabs();
    if (!list?.parentElement) return;

    // The Saved tab, a copy of Discord's last tab so it looks the same.
    if (!list.querySelector(`[${MARK}="tab"]`)) {
        const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')];
        const last = tabs[tabs.length - 1];
        const tab = last.cloneNode(true) as HTMLElement;
        tab.setAttribute(MARK, "tab");
        tab.removeAttribute("id");
        tab.removeAttribute("aria-controls");
        tab.setAttribute("aria-selected", "false");
        for (const cls of [...tab.classList]) if (/selected|active/i.test(cls)) tab.classList.remove(cls);
        // The tab's label is its deepest text.
        const walker = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT);
        let textNode: Node | null;
        let labelled = false;
        while ((textNode = walker.nextNode())) {
            if (!labelled && textNode.textContent?.trim()) {
                textNode.textContent = "Saved";
                labelled = true;
            } else if (labelled) textNode.textContent = "";
        }
        tab.addEventListener("click", e => {
            e.preventDefault();
            e.stopPropagation();
            setSaved(list, true);
        }, true);
        last.after(tab);
        // Clicking one of Discord's tabs leaves the Saved tab.
        list.addEventListener("click", e => {
            const t = (e.target as Element).closest('[role="tab"]');
            if (t && !t.hasAttribute(MARK) && savedActive) setSaved(list, false);
        }, true);
    }

    if (savedActive) return;
    const kind = discordTab(list);
    let strip = list.parentElement.querySelector<HTMLElement>(`:scope > [${MARK}="strip"]`);
    if (!strip) {
        strip = h("div", { [MARK]: "strip", class: "dp-strip" });
        list.after(strip);
        void drawStrip(strip, kind);
    } else if (strip.dataset.kind !== kind) {
        void drawStrip(strip, kind);
    }
}

const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(place, 250);
};

export function startSettingsPage() {
    observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-selected"] });
    unsubscribe = onProfilesChange(() => {
        const strip = document.querySelector<HTMLElement>(`[${MARK}="strip"]`);
        if (strip) void drawStrip(strip, (strip.dataset.kind as "main" | "server") ?? "main");
        const panel = document.querySelector<HTMLElement>(`[${MARK}="panel"]`);
        if (panel) void drawSavedPanel(panel);
    });
    schedule();
}

export function stopSettingsPage() {
    observer?.disconnect();
    observer = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
    savedActive = false;
    document.querySelectorAll(`[${MARK}]`).forEach(n => n.remove());
    document.querySelectorAll(".dp-saved-on").forEach(n => n.classList.remove("dp-saved-on"));
}
