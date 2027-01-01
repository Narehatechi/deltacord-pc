/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The Deltalogger log: one big searchable window, with filters down the side (what happened, who,
 * where, when) and the results beside them, day by day. A message's own history (every edit, when
 * it was deleted, reactions taken back) opens from its right-click menu.
 */

import { openImageModal } from "@utils/discord";
import { saveFile } from "@utils/web";
import { ChannelStore, MessageStore, NavigationRouter, UserStore } from "@webpack/common";

import { keptImage } from "./media";
import { settings } from "./settings";
import { clearLog, Entry, getLog, removeEntry, sentAt, subscribe } from "./store";
import { ask, button, h, openModal, select, toast } from "./ui";

type Kind = "all" | "deleted" | "edited" | "ghost" | "reaction" | "profile" | "left" | "images";
const KINDS: { id: Kind; label: string; }[] = [
    { id: "all", label: "Everything" },
    { id: "deleted", label: "Deleted" },
    { id: "edited", label: "Edited" },
    { id: "ghost", label: "Ghost pings" },
    { id: "reaction", label: "Reactions taken back" },
    { id: "profile", label: "Names and avatars" },
    { id: "left", label: "Left" },
    { id: "images", label: "With pictures" }
];
type When = "any" | "today" | "week" | "month";
const PAGE = 50;

export interface Focus {
    query?: string;
    messageId?: string;
    userId?: string;
    channelId?: string;
    guildId?: string;
}

const jump = (guildId: string | undefined, channelId: string, messageId?: string) =>
    NavigationRouter.transitionTo(`/channels/${guildId ?? "@me"}/${channelId}${messageId ? `/${messageId}` : ""}`);

/** Who an entry is about: the person who deleted, edited, reacted, changed or left. */
export function whoOf(e: Entry) {
    if (e.reaction) return { id: e.reaction.userId, name: e.reaction.userName };
    if (e.change) return { id: e.change.userId, name: e.change.userName };
    if (e.left) return { id: e.left.userId ?? "", name: e.left.userName };
    return { id: e.message.authorId, name: e.message.authorName };
}

const matchesKind = (e: Entry, kind: Kind) =>
    kind === "all" ||
    (kind === "ghost" ? e.ghostPing
        : kind === "images" ? e.message.attachments.some(a => a.image) || !!e.change?.key
            : e.kind === kind);

function searchText(e: Entry) {
    const m = e.message;
    return [m.content, e.before ?? "", whoOf(e).name, m.authorName, e.channelName, e.guildName, m.stickers.join(" "), m.embed ?? "",
        m.attachments.map(a => a.name).join(" "), e.change?.before ?? "", e.change?.after ?? "", e.left?.where ?? "", e.reaction?.emoji ?? ""]
        .join("\n").toLowerCase();
}

function dayLabel(at: number) {
    const d = new Date(at);
    if (d.toDateString() === new Date().toDateString()) return "Today";
    if (d.toDateString() === new Date(Date.now() - 86_400_000).toDateString()) return "Yesterday";
    return d.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
}

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const full = (at: number) => new Date(at).toLocaleString();

/** Opens a picture in Discord's own viewer. */
export function viewImage(url: string) {
    openImageModal({ url, original: url });
}

/** A saved picture, shown small; click for Discord's viewer. */
function savedPicture(key: string, name: string, fallbackUrl?: string) {
    const box = h("div", { class: "dl-thumb", title: name }, h("span", { class: "dl-thumb-wait" }, name));
    void keptImage(key).then(src => {
        const url = src || fallbackUrl;
        if (url) {
            const img = h("img", { src: url, alt: name, loading: "lazy" });
            img.addEventListener("error", () => box.replaceChildren(h("span", { class: "dl-thumb-wait" }, `${name} (gone)`)));
            box.replaceChildren(img);
            box.addEventListener("click", () => viewImage(url));
        } else {
            box.replaceChildren(h("span", { class: "dl-thumb-wait" }, `${name} (not saved)`));
            box.title = "Deltacord couldn't save this one before it was deleted.";
        }
    });
    return box;
}

function files(e: Entry) {
    return e.message.attachments.map(a => a.image && a.key
        ? savedPicture(a.key, a.name)
        : h("a", { class: "dl-file", href: "#", onclick: (ev: Event) => { ev.preventDefault(); VencordNative.native.openExternal(a.url); } }, `📎 ${a.name}`));
}

function avatarOf(id: string) {
    const url = id ? UserStore.getUser(id)?.getAvatarURL?.(undefined, 64, false) : undefined;
    return url ? h("img", { class: "dl-avatar", src: url, alt: "" }) : h("div", { class: "dl-avatar" });
}

/** One version of an edited message, with the edits in order. */
export interface Item {
    newest: Entry;
    versions?: { text: string; at?: number; }[];
    entries: Entry[];
}

export function group(entries: Entry[]): Item[] {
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
        // Each edit holds the text before it and the text after it.
        const ordered = [...item.entries].sort((a, b) => a.at - b.at);
        item.versions = [
            { text: ordered[0].before ?? "", at: sentAt(ordered[0].message) },
            ...ordered.map(e => ({ text: e.message.content, at: e.at }))
        ];
    }
    return items;
}

function tagOf(item: Item) {
    const e = item.newest;
    if (e.ghostPing) return ["Ghost ping", "ghost"];
    switch (e.kind) {
        case "edited": return [`Edited ${item.entries.length}×`, "edited"];
        case "reaction": return ["Reaction taken back", "reaction"];
        case "profile": return ["Changed", "profile"];
        case "left": return ["Left", "left"];
        default: return [e.bulk ? "Swept away" : "Deleted", "deleted"];
    }
}

function where(e: Entry) {
    return [e.channelName, e.guildName].filter(Boolean).join(" · ");
}

/** The body of one card, by kind. */
function bodyOf(item: Item) {
    const e = item.newest;
    const m = e.message;
    if (e.kind === "profile" && e.change) {
        const c = e.change;
        if (c.what === "avatar" || c.what === "server avatar") {
            return h("div", { class: "dl-change" },
                h("span", null, `* Changed their ${c.what}:`),
                h("div", { class: "dl-files" },
                    c.key ? savedPicture(c.key, "Before", c.before || undefined) : c.before ? savedPicture("", "Before", c.before) : h("span", { class: "dl-thumb-wait" }, "(none)"),
                    h("span", { class: "dl-arrow" }, "→"),
                    c.after ? savedPicture("", "After", c.after) : h("span", { class: "dl-thumb-wait" }, "(none)")));
        }
        return h("div", { class: "dl-change" }, `* Changed their ${c.what}: `, h("s", null, c.before), " → ", h("b", null, c.after));
    }
    if (e.kind === "left" && e.left) {
        const l = e.left;
        const text = l.how === "left-server" ? `* ${l.userName} left ${l.where} (or was removed).`
            : l.how === "left-group" ? `* ${l.userName} left ${l.where} (or was removed).`
                : l.how === "unfriended" ? `* You and ${l.userName} are no longer friends.`
                    : `* You're no longer in ${l.where}.`;
        return h("div", { class: "dl-change" }, text);
    }
    if (e.kind === "reaction" && e.reaction) {
        const r = e.reaction;
        return h("div", null,
            h("div", { class: "dl-change" }, `* ${r.userName} took back `, r.emojiUrl ? h("img", { class: "dl-emoji", src: r.emojiUrl, alt: r.emoji }) : r.emoji),
            m.content && h("div", { class: "dl-reply" }, `on ${m.authorName}: ${m.content}`));
    }
    return h("div", null,
        m.replyTo && h("div", { class: "dl-reply" }, `↪ replying to ${m.replyTo.author}: ${m.replyTo.content || "(no text)"}`),
        item.versions
            ? h("ol", { class: "dl-versions" }, item.versions.map((v, i) =>
                h("li", { class: i === item.versions!.length - 1 ? "dl-now" : "dl-was", title: v.at ? full(v.at) : "" }, v.text || "(no text)")))
            : h("div", { class: "dl-content" }, m.content || (m.attachments.length || m.stickers.length ? "" : "(no text)")),
        m.stickers.length > 0 && h("div", { class: "dl-extra" }, `Sticker: ${m.stickers.join(", ")}`),
        m.embed && h("div", { class: "dl-extra" }, `Embed: ${m.embed}`),
        m.attachments.length > 0 && h("div", { class: "dl-files" }, files(e)));
}

/** One card in the log. */
export function card(item: Item, close: () => void) {
    const e = item.newest;
    const m = e.message;
    const who = whoOf(e);
    const [tag, cls] = tagOf(item);
    const isMessage = e.kind === "deleted" || e.kind === "edited" || e.kind === "reaction";
    const canJump = isMessage && !!m.channelId && !!ChannelStore.getChannel(m.channelId);
    return h("div", { class: `dl-entry dl-${cls}`, "data-key": e.key },
        avatarOf(who.id),
        h("div", { class: "dl-main" },
            h("div", { class: "dl-head" },
                h("span", { class: "dl-tag" }, tag),
                h("span", { class: "dl-author" }, who.name),
                where(e) && h("span", { class: "dl-meta" }, where(e)),
                h("span", { class: "dl-meta dl-time", title: isMessage ? `Sent ${full(sentAt(m))}, logged ${full(e.at)}` : full(e.at) }, time(e.at))
            ),
            bodyOf(item),
            h("div", { class: "dl-actions" },
                canJump && button("Jump", () => { jump(m.guildId, m.channelId, e.kind === "deleted" ? undefined : m.id); close(); }),
                isMessage && button("History", () => openHistory(m.id)),
                isMessage && button("Copy", () => {
                    void navigator.clipboard.writeText(item.versions ? item.versions.map(v => v.text).join("\n→ ") : m.content);
                    toast("* Copied.");
                }),
                button("Remove", () => {
                    const gone = () => item.entries.forEach(x => removeEntry(x.key));
                    const cardEl = document.querySelector(`.dl-entry[data-key="${CSS.escape(e.key)}"]`);
                    if (settings.store.animations === false || !(cardEl instanceof HTMLElement)) return gone();
                    // Shrinks away, then goes.
                    cardEl.style.height = `${cardEl.offsetHeight}px`;
                    cardEl.classList.add("dl-removing");
                    setTimeout(gone, 220);
                }, "danger")
            )
        )
    );
}

function download(name: string, text: string, type: string) {
    saveFile(new File([text], name, { type }));
}

const stamp = () => new Date().toISOString().slice(0, 10);

function asText(log: Entry[]) {
    return log.map(e => {
        const m = e.message;
        const who = whoOf(e);
        const lines = [`[${full(e.at)}] ${e.ghostPing ? "GHOST PING" : e.kind.toUpperCase()} · ${who.name}${where(e) ? ` · ${where(e)}` : ""}`];
        if (e.change) lines.push(`  ${e.change.what}: ${e.change.before} -> ${e.change.after}`);
        else if (e.left) lines.push(`  ${e.left.how} ${e.left.where}`);
        else if (e.reaction) lines.push(`  took back ${e.reaction.emoji} on ${m.authorName}: ${m.content}`);
        else {
            if (m.replyTo) lines.push(`  replying to ${m.replyTo.author}: ${m.replyTo.content}`);
            if (e.kind === "edited") lines.push(`  before: ${e.before ?? ""}`, `  after:  ${m.content}`);
            else lines.push(`  ${m.content}`);
            for (const a of m.attachments) lines.push(`  file: ${a.name} ${a.url}`);
        }
        return lines.join("\n");
    }).join("\n\n");
}

let closeLog: (() => void) | undefined;

export function openLog(focus: Focus = {}) {
    closeLog?.();
    let kind: Kind = "all";
    let query = focus.query ?? "";
    let person = focus.userId ?? "";
    let guild = focus.guildId ?? "";
    let channel = focus.channelId ?? "";
    let when: When = "any";
    let oldestFirst = false;
    let shown = PAGE;
    const messageId = focus.messageId ?? "";
    if (channel && !guild) guild = ChannelStore.getChannel(channel)?.guild_id ?? "dm";

    const kindList = h("div", { class: "dl-kinds" });
    const pickers = h("div", { class: "dl-pickers" });
    const list = h("div", { class: "dl-list" });
    const count = h("div", { class: "dl-count" });
    const search = h("input", { class: "dc-input dl-search", type: "search", placeholder: "Search text, names, places, files", value: query });
    search.addEventListener("input", () => { query = search.value; shown = PAGE; list.scrollTop = 0; draw(); });

    function filtered(log: Entry[], ignoreKind = false) {
        const q = query.toLowerCase();
        const since = when === "today" ? new Date(new Date().toDateString()).getTime()
            : when === "week" ? Date.now() - 7 * 86_400_000
                : when === "month" ? Date.now() - 30 * 86_400_000 : 0;
        return log.filter(e =>
            (!messageId || e.message.id === messageId) &&
            (ignoreKind || matchesKind(e, kind)) &&
            (!person || whoOf(e).id === person || e.message.authorId === person) &&
            (!guild || (e.message.guildId ?? "dm") === guild) &&
            (!channel || e.message.channelId === channel) &&
            e.at >= since &&
            (!q || searchText(e).includes(q)));
    }

    function drawSide(log: Entry[]) {
        const base = filtered(log, true);
        kindList.replaceChildren(...KINDS.map(k => {
            const n = base.filter(e => matchesKind(e, k.id)).length;
            return h("button", {
                class: `dl-kind${k.id === kind ? " dl-kind-on" : ""}`, type: "button",
                onclick: () => { kind = k.id; shown = PAGE; list.scrollTop = 0; draw(); }
            }, h("span", null, k.label), h("span", { class: "dl-kind-n" }, String(n)));
        }));

        const people = new Map<string, string>();
        const guilds = new Map<string, string>();
        const channels = new Map<string, string>();
        for (const e of log) {
            const w = whoOf(e);
            if (w.id) people.set(w.id, w.name);
            guilds.set(e.message.guildId ?? "dm", e.message.guildId ? e.guildName : "Direct Messages");
            if ((!guild || (e.message.guildId ?? "dm") === guild) && e.message.channelId && e.channelName) channels.set(e.message.channelId, e.channelName);
        }
        const sorted = (m: Map<string, string>) => [...m].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }));
        pickers.replaceChildren(
            h("label", { class: "dl-pick" }, "Who", select(person, [{ value: "", label: "Everyone" }, ...sorted(people)], v => { person = v; shown = PAGE; list.scrollTop = 0; draw(); })),
            h("label", { class: "dl-pick" }, "Server", select(guild, [{ value: "", label: "Everywhere" }, ...sorted(guilds)], v => { guild = v; channel = ""; shown = PAGE; list.scrollTop = 0; draw(); })),
            h("label", { class: "dl-pick" }, "Channel", select(channel, [{ value: "", label: "Every channel" }, ...sorted(channels)], v => { channel = v; shown = PAGE; list.scrollTop = 0; draw(); })),
            h("label", { class: "dl-pick" }, "When", select(when, [
                { value: "any", label: "Any time" }, { value: "today", label: "Today" }, { value: "week", label: "Last 7 days" }, { value: "month", label: "Last 30 days" }
            ], v => { when = v as When; shown = PAGE; list.scrollTop = 0; draw(); })),
            h("label", { class: "dl-pick" }, "Order", select(oldestFirst ? "old" : "new", [
                { value: "new", label: "Newest first" }, { value: "old", label: "Oldest first" }
            ], v => { oldestFirst = v === "old"; draw(); })),
            (person || guild || channel || when !== "any" || query) && button("Clear filters", () => {
                person = guild = channel = query = "";
                search.value = "";
                when = "any";
                kind = "all";
                draw();
            })
        );
    }

    /** Cards already shown: only new ones slide in, and redrawing doesn't jump back to the top. */
    let seenKeys: Set<string> | undefined;
    let drawTimer: ReturnType<typeof setTimeout> | undefined;
    const drawSoon = () => {
        clearTimeout(drawTimer);
        drawTimer = setTimeout(draw, 120);
    };

    function draw() {
        const log = getLog();
        const scroll = list.scrollTop;
        document.body.classList.toggle("dc-dl-anim", settings.store.animations !== false);
        drawSide(log);
        let items = group(filtered(log));
        if (oldestFirst) items = items.reverse();
        count.textContent = `${items.length} ${items.length === 1 ? "thing" : "things"}`;

        const nodes: Node[] = [];
        let day = "";
        for (const item of items.slice(0, shown)) {
            const label = dayLabel(item.newest.at);
            if (label !== day) {
                day = label;
                nodes.push(h("div", { class: "dl-day" }, `* ${label}`));
            }
            const c = card(item, () => closeLog?.());
            const first = !seenKeys;
            if (first || !seenKeys!.has(item.newest.key)) {
                c.classList.add("dl-new");
                // The first time, they come in one after another (the first screenful only).
                if (first && nodes.length < 24) c.style.animationDelay = `${nodes.length * 18}ms`;
            }
            nodes.push(c);
        }
        seenKeys = new Set(items.slice(0, shown).map(i => i.newest.key));
        if (!items.length) nodes.push(h("div", { class: "dc-empty" }, log.length ? "* Nothing matches." : "* Nothing here yet. Things show up as they happen."));
        if (items.length > shown) nodes.push(h("div", { class: "dc-buttons" }, button(`Show ${Math.min(PAGE, items.length - shown)} more`, () => { shown += PAGE; draw(); })));
        list.replaceChildren(...nodes);
        list.scrollTop = scroll;
    }

    const body = h("div", { class: "dl-window" },
        h("div", { class: "dl-side" },
            search,
            kindList,
            pickers,
            h("div", { class: "dl-side-foot" },
                button("Export as JSON", () => download(`deltalogger-${stamp()}.json`, JSON.stringify(getLog(), null, 4), "application/json")),
                button("Export as text", () => download(`deltalogger-${stamp()}.txt`, asText(getLog()), "text/plain")),
                button("Clear the log", async () => {
                    if (await ask("CLEAR THE LOG", "Clear the whole Deltalogger log and its saved pictures? This can't be undone.", "Clear it")) clearLog();
                }, "danger"))
        ),
        h("div", { class: "dl-results" }, count, list)
    );
    draw();
    const unsubscribe = subscribe(drawSoon);
    closeLog = openModal("DELTALOGGER", body, { wide: true, onClose: () => { unsubscribe(); closeLog = undefined; } });
    search.focus();
}

/** One message's whole story: what it said, every edit, when it was deleted, reactions taken back. */
export function openHistory(messageId: string, channelId?: string) {
    const entries = getLog().filter(e => e.message.id === messageId).sort((a, b) => a.at - b.at);
    const current = channelId ? MessageStore.getMessage(channelId, messageId) : undefined;
    const first = entries[0]?.message;
    const nodes: Node[] = [];

    if (!entries.length) {
        nodes.push(h("div", { class: "dc-empty" }, "* Nothing has happened to this message yet. Edits, deleting and reactions taken back show up here."));
    } else {
        const m = first!;
        nodes.push(h("div", { class: "dl-head" },
            avatarOf(m.authorId),
            h("span", { class: "dl-author" }, m.authorName),
            h("span", { class: "dl-meta" }, `Sent ${full(sentAt(m))}`)));
        if (m.replyTo) nodes.push(h("div", { class: "dl-reply" }, `↪ replying to ${m.replyTo.author}: ${m.replyTo.content || "(no text)"}`));

        const steps: Node[] = [];
        const edits = entries.filter(e => e.kind === "edited");
        steps.push(h("li", null, h("span", { class: "dl-step" }, "Sent"), edits[0]?.before ?? m.content ?? ""));
        for (const e of edits) steps.push(h("li", null, h("span", { class: "dl-step" }, `Edited ${full(e.at)}`), e.message.content || "(no text)"));
        for (const e of entries) {
            if (e.kind === "reaction" && e.reaction) {
                steps.push(h("li", null, h("span", { class: "dl-step" }, full(e.at)),
                    `${e.reaction.userName} took back `, e.reaction.emojiUrl ? h("img", { class: "dl-emoji", src: e.reaction.emojiUrl, alt: e.reaction.emoji }) : e.reaction.emoji));
            }
            if (e.kind === "deleted") steps.push(h("li", { class: "dl-step-gone" }, h("span", { class: "dl-step" }, `${e.ghostPing ? "Ghost ping, deleted" : "Deleted"} ${full(e.at)}`)));
        }
        if (current && !entries.some(e => e.kind === "deleted")) steps.push(h("li", null, h("span", { class: "dl-step" }, "Now"), current.content || "(no text)"));
        nodes.push(h("ol", { class: "dl-story" }, steps));
        const withFiles = entries.find(e => e.message.attachments.length);
        if (withFiles) nodes.push(h("div", { class: "dl-files" }, files(withFiles)));
    }

    const close = openModal("MESSAGE HISTORY", h("div", { class: "dl-history" },
        ...nodes,
        h("div", { class: "dc-buttons" }, button("Open in the log", () => { close(); openLog({ messageId }); }))));
}
