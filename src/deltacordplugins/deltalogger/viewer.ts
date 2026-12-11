/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { saveFile } from "@utils/web";
import { NavigationRouter } from "@webpack/common";

import { keptImage } from "./media";
import { clearLog, Entry, getLog, removeEntry, subscribe } from "./store";
import { ask, button, h, openModal, select, toast } from "./ui";

type Tab = "all" | "deleted" | "edited" | "ghost" | "images";
const TABS: { id: Tab; label: string; }[] = [
    { id: "all", label: "All" },
    { id: "deleted", label: "Deleted" },
    { id: "edited", label: "Edited" },
    { id: "ghost", label: "Ghost pings" },
    { id: "images", label: "With images" }
];
const PAGE = 60;

export interface Focus {
    query?: string;
    messageId?: string;
    /** Start showing only one person, channel or server (from their right-click menu). */
    userId?: string;
    channelId?: string;
    guildId?: string;
}

const jump = (guildId: string | undefined, channelId: string, messageId?: string) =>
    NavigationRouter.transitionTo(`/channels/${guildId ?? "@me"}/${channelId}${messageId ? `/${messageId}` : ""}`);

function download(name: string, text: string, type: string) {
    saveFile(new File([text], name, { type }));
}

/** What one card shows: a deleted message, or a message with all of its edits. */
interface Item {
    newest: Entry;
    /** For edited messages: every version, oldest first. */
    versions?: string[];
    entries: Entry[];
}

function group(entries: Entry[]): Item[] {
    const items: Item[] = [];
    const edits = new Map<string, Item>();
    for (const e of entries) {
        if (e.kind !== "edited") {
            items.push({ newest: e, entries: [e] });
            continue;
        }
        const existing = edits.get(e.message.id);
        if (existing) {
            existing.entries.push(e);
            continue;
        }
        const item: Item = { newest: e, entries: [e] };
        edits.set(e.message.id, item);
        items.push(item);
    }
    for (const item of edits.values()) {
        // entries are newest first: each holds the text before it, and the newest holds the current text.
        const ordered = [...item.entries].reverse();
        item.versions = [...ordered.map(e => e.before ?? ""), item.newest.message.content];
    }
    return items;
}

function text(e: Entry) {
    const m = e.message;
    return [m.content, e.before ?? "", m.authorName, e.channelName, e.guildName, m.stickers.join(" "), m.embed ?? "", m.attachments.map(a => a.name).join(" ")]
        .join("\n").toLowerCase();
}

function dayLabel(at: number) {
    const d = new Date(at);
    const today = new Date();
    const yesterday = new Date(Date.now() - 86_400_000);
    if (d.toDateString() === today.toDateString()) return "Today";
    if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
    return d.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
}

function showImage(src: string, name: string) {
    openModal(name, h("img", { src, alt: name, class: "dl-full" }), { wide: true });
}

function attachments(e: Entry) {
    return e.message.attachments.map(a => {
        if (!a.image || !a.key) {
            return h("a", { class: "dl-file", href: "#", onclick: (ev: Event) => { ev.preventDefault(); VencordNative.native.openExternal(a.url); } }, `📎 ${a.name}`);
        }
        const box = h("div", { class: "dl-thumb", title: a.name }, h("span", { class: "dl-thumb-wait" }, a.name));
        void keptImage(a.key).then(src => {
            if (src) {
                box.replaceChildren(h("img", { src, alt: a.name, loading: "lazy" }));
                box.addEventListener("click", () => showImage(src, a.name));
            } else {
                box.replaceChildren(h("span", { class: "dl-thumb-wait" }, `${a.name} (not saved)`));
                box.title = "Deltacord couldn't save this one before it was deleted.";
            }
        });
        return box;
    });
}

export function openLog(focus: Focus = {}) {
    let tab: Tab = "all";
    let query = focus.query ?? "";
    let person = focus.userId ?? "";
    let place = focus.guildId ?? "";
    let channel = focus.channelId ?? "";
    let shown = PAGE;
    let messageId = focus.messageId ?? "";

    const summary = h("div", { class: "dl-stats" });
    const list = h("div", { class: "dl-list" });
    const tabButtons = TABS.map(t => h("button", { class: "dc-button", type: "button", onclick: () => { tab = t.id; shown = PAGE; draw(); } }, t.label));
    const search = h("input", { class: "dc-input", type: "search", placeholder: "Search messages, people, channels, servers, file names", value: query, style: "flex:1;min-width:260px" });
    search.addEventListener("input", () => { query = search.value; messageId = ""; shown = PAGE; draw(); });
    const filters = h("div", { class: "dc-buttons", style: "margin:0 0 12px" });

    function drawFilters(log: Entry[]) {
        const people = new Map<string, string>();
        const places = new Map<string, string>();
        for (const e of log) {
            people.set(e.message.authorId, e.message.authorName);
            places.set(e.message.guildId ?? "dm", e.guildName);
        }
        const sorted = (m: Map<string, string>) => [...m].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }));
        filters.replaceChildren(
            select(person, [{ value: "", label: "Everyone" }, ...sorted(people)], v => { person = v; shown = PAGE; draw(); }),
            select(place, [{ value: "", label: "Everywhere" }, ...sorted(places)], v => { place = v; shown = PAGE; draw(); }),
            (messageId || channel) && button("Show everything", () => { messageId = ""; channel = ""; draw(); })
        );
    }

    function card(item: Item) {
        const e = item.newest;
        const m = e.message;
        const tag = e.ghostPing ? "Ghost ping" : e.kind === "edited" ? `Edited ${item.entries.length}×` : e.bulk ? "Bulk deleted" : "Deleted";
        const sent = new Date(Number((BigInt(m.id) >> 22n) + 1420070400000n));
        return h("div", { class: `dl-entry dl-${e.ghostPing ? "ghost" : e.kind}` },
            h("div", { class: "dl-head" },
                h("span", { class: "dl-tag" }, tag),
                h("span", { class: "dl-author" }, m.authorName),
                h("span", { class: "dl-meta" }, `${e.channelName} · ${e.guildName}`),
                h("span", { class: "dl-meta dl-time", title: `Sent ${sent.toLocaleString()}` }, new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))
            ),
            m.replyTo && h("div", { class: "dl-reply" }, `↪ replying to ${m.replyTo.author}: ${m.replyTo.content || "(no text)"}`),
            item.versions
                ? h("ol", { class: "dl-versions" }, item.versions.map((v, i) =>
                    h("li", { class: i === item.versions!.length - 1 ? "dl-now" : "dl-was" }, v || "(no text)")))
                : h("div", { class: "dl-content" }, m.content || (m.attachments.length || m.stickers.length ? "" : "(no text)")),
            m.stickers.length > 0 && h("div", { class: "dl-extra" }, `Sticker: ${m.stickers.join(", ")}`),
            m.embed && h("div", { class: "dl-extra" }, `Embed: ${m.embed}`),
            m.attachments.length > 0 && h("div", { class: "dl-files" }, attachments(e)),
            h("div", { class: "dc-buttons" },
                button("Jump", () => { jump(m.guildId, m.channelId, m.id); close(); }),
                button("Copy", () => {
                    void navigator.clipboard.writeText(item.versions ? item.versions.join("\n→ ") : m.content);
                    toast("* Copied.");
                }),
                button("Remove", () => item.entries.forEach(x => removeEntry(x.key)), "danger")
            )
        );
    }

    function draw() {
        const log = getLog();
        const deleted = log.filter(e => e.kind === "deleted").length;
        const edited = log.filter(e => e.kind === "edited").length;
        const ghosts = log.filter(e => e.ghostPing).length;
        const images = log.reduce((n, e) => n + (e.keptImages ?? 0), 0);
        summary.replaceChildren(...[["deleted", deleted], ["edits", edited], ["ghost pings", ghosts], ["images saved", images]]
            .map(([label, n]) => h("div", { class: "dl-stat" }, h("b", null, String(n)), h("span", null, String(label)))));
        tabButtons.forEach((b, i) => b.classList.toggle("dc-primary", TABS[i].id === tab));
        drawFilters(log);

        const q = query.toLowerCase();
        const matching = log.filter(e =>
            (!messageId || e.message.id === messageId) &&
            (tab === "all" || (tab === "ghost" ? e.ghostPing : tab === "images" ? e.message.attachments.some(a => a.image) : e.kind === tab)) &&
            (!person || e.message.authorId === person) &&
            (!place || (e.message.guildId ?? "dm") === place) &&
            (!channel || e.message.channelId === channel) &&
            (!q || text(e).includes(q)));
        const items = group(matching);

        const nodes: Node[] = [];
        let day = "";
        for (const item of items.slice(0, shown)) {
            const label = dayLabel(item.newest.at);
            if (label !== day) {
                day = label;
                nodes.push(h("div", { class: "dl-day" }, `* ${label}`));
            }
            nodes.push(card(item));
        }
        if (!items.length) nodes.push(h("div", { class: "dc-empty" }, log.length ? "* Nothing matches." : "* Nothing here yet. Deleted and edited messages show up as they happen."));
        if (items.length > shown) nodes.push(button(`Show ${Math.min(PAGE, items.length - shown)} more`, () => { shown += PAGE; draw(); }));
        list.replaceChildren(...nodes);
    }

    const body = h("div", null,
        summary,
        h("div", { class: "dc-buttons", style: "margin:12px 0" }, search),
        h("div", { class: "dc-buttons", style: "margin:0 0 8px" }, tabButtons),
        filters,
        list,
        h("div", { class: "dc-buttons dl-footer" },
            button("Export as JSON", () => download(`deltalogger-${stamp()}.json`, JSON.stringify(getLog(), null, 4), "application/json")),
            button("Export as text", () => download(`deltalogger-${stamp()}.txt`, asText(getLog()), "text/plain")),
            button("Clear the log", async () => {
                if (await ask("CLEAR THE LOG", "Clear the whole Deltalogger log and its saved pictures? This can't be undone.", "Clear it")) clearLog();
            }, "danger")
        )
    );
    draw();
    const unsubscribe = subscribe(draw);
    const close = openModal("DELTALOGGER", body, { wide: true, onClose: unsubscribe });
}

const stamp = () => new Date().toISOString().slice(0, 10);

/** A plain text version of the log, easy to read or share. */
function asText(log: Entry[]) {
    return log.map(e => {
        const m = e.message;
        const head = `[${new Date(e.at).toLocaleString()}] ${e.ghostPing ? "GHOST PING" : e.kind.toUpperCase()} · ${m.authorName} in ${e.channelName} (${e.guildName})`;
        const lines = [head];
        if (m.replyTo) lines.push(`  replying to ${m.replyTo.author}: ${m.replyTo.content}`);
        if (e.kind === "edited") lines.push(`  before: ${e.before ?? ""}`, `  after:  ${m.content}`);
        else lines.push(`  ${m.content}`);
        for (const a of m.attachments) lines.push(`  file: ${a.name} ${a.url}`);
        if (m.stickers.length) lines.push(`  sticker: ${m.stickers.join(", ")}`);
        return lines.join("\n");
    }).join("\n\n");
}
