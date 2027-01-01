/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Deleted messages, edits and taken-back reactions, shown right in the chat, and kept there.
 *
 * Discord rebuilds a channel's messages whenever you open it, so anything added to the chat disappears
 * when you leave. Deltalogger puts them back every time the channel is shown, from its log:
 * - a deleted message reappears where it was, in a Deltarune text box ("* This message was erased."),
 *   always drawn the same way: avatar, name, time, its text formatted like Discord's (mentions, emoji,
 *   links, markdown), its pictures (which open in Discord's viewer, from the saved copy once Discord's
 *   is gone). Right-click it to copy it, see its history or remove it from the log;
 * - edited messages get their earlier text under them, and taken-back reactions a line of their own;
 * - anything removed from the log leaves the chat straight away.
 * Deltalogger only adds its own elements next to Discord's and never changes Discord's.
 */

import { openImageModal } from "@utils/discord";
import { SelectedChannelStore, UserStore } from "@webpack/common";

import { formatMessage } from "./format";
import { keptImage } from "./media";
import { openErasedMenu, openNotesMenu } from "./menu";
import { settings } from "./settings";
import { Entry, getLog, sentAt, subscribe } from "./store";
import { h } from "./ui";

const MESSAGE_ID = /^chat-messages-(\d+)-(\d+)$/;

let observer: MutationObserver | undefined;
let unsubscribe: (() => void) | undefined;
let scheduled = false;

interface ChannelData {
    deleted: Entry[];
    edits: Map<string, { before: string; at: number; }[]>;
    reactions: Map<string, Entry[]>;
}

/** Per channel: deleted entries (oldest first), earlier versions of edited messages, taken-back reactions. */
let byChannel: Map<string, ChannelData> | undefined;
/** Erased while you were looking: these pop in (with animations on) the first time they're drawn. */
const fresh = new Set<string>();

const mine = (e: Entry) => e.message.authorId === UserStore.getCurrentUser()?.id;

function index() {
    if (byChannel) return byChannel;
    byChannel = new Map();
    const ownToo = settings.store.ownInChat;
    // The log is newest first; walk it oldest first so edits read in order.
    const log = getLog();
    for (let i = log.length - 1; i >= 0; i--) {
        const e = log[i];
        if (e.kind !== "deleted" && e.kind !== "edited" && e.kind !== "reaction") continue;
        if (!ownToo && e.kind !== "reaction" && mine(e)) continue;
        let channel = byChannel.get(e.message.channelId);
        if (!channel) byChannel.set(e.message.channelId, channel = { deleted: [], edits: new Map(), reactions: new Map() });
        if (e.kind === "deleted") {
            // One box per message, even if it was somehow logged twice.
            if (!channel.deleted.some(x => x.message.id === e.message.id)) channel.deleted.push(e);
        } else if (e.kind === "edited") {
            const list = channel.edits.get(e.message.id) ?? [];
            list.push({ before: e.before ?? "", at: e.at });
            channel.edits.set(e.message.id, list);
        } else {
            const list = channel.reactions.get(e.message.id) ?? [];
            list.push(e);
            channel.reactions.set(e.message.id, list);
        }
    }
    return byChannel;
}

const isAfter = (a: string, b: string) => a.length !== b.length ? a.length > b.length : a > b;
const clock = (at: number) => new Date(at).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
const animated = () => settings.store.animations !== false;

function erasedText(e: Entry) {
    return e.ghostPing ? "* A ghost ping was erased." : e.bulk ? "* This message was swept away." : "* This message was erased.";
}

/** Types the line out letter by letter, like Deltarune's text boxes. */
function typeOut(line: HTMLElement, text: string) {
    line.textContent = "";
    let i = 0;
    const step = () => {
        if (!line.isConnected && i > 0) return;
        line.textContent = text.slice(0, ++i);
        if (i < text.length) setTimeout(step, text[i - 1] === "." || text[i - 1] === "," ? 90 : 28);
    };
    step();
}

/** A deleted message, drawn from the log. */
function box(e: Entry) {
    const m = e.message;
    const user = UserStore.getUser(m.authorId) as any;
    const avatar = user?.getAvatarURL?.(undefined, 80, false);

    const files = h("div", { class: "dc-ghost-files" });
    for (const a of m.attachments) {
        if (a.image) {
            const img = h("img", { class: "dc-ghost-image", alt: a.name, loading: "lazy", "data-dl-image": "", ...(a.key ? { "data-dl-key": a.key } : {}) });
            files.append(img);
            const fallback = () => {
                if (a.url && !img.dataset.dlTriedUrl) {
                    img.dataset.dlTriedUrl = "";
                    img.src = a.url;
                } else img.replaceWith(h("span", { class: "dc-ghost-file" }, `🖼 ${a.name} (not saved)`));
            };
            img.addEventListener("error", fallback);
            if (a.key) void keptImage(a.key).then(url => url ? (img.src = url) : fallback());
            else fallback();
        } else {
            files.append(h("span", { class: "dc-ghost-file" }, `📎 ${a.name}`));
        }
    }

    const line = h("div", { class: "dc-erased-line" }, erasedText(e));
    const content = m.content ? h("div", { class: "dc-ghost-content" }, ...formatMessage(m.content, m.guildId)) : null;
    const el = h("li", {
        id: `dc-deleted-${m.id}`, class: `dc-deleted${e.ghostPing ? " dc-deleted-ghost" : ""}`,
        title: `${e.ghostPing ? "Ghost ping, deleted" : e.bulk ? "Swept away" : "Deleted"} ${clock(e.at)} · right-click for more`,
        "data-dl-key": e.key
    },
        line,
        h("div", { class: "dc-ghost-row" },
            avatar ? h("img", { class: "dc-ghost-avatar", src: avatar, alt: "" }) : h("div", { class: "dc-ghost-avatar" }),
            h("div", { class: "dc-ghost-body" },
                h("div", { class: "dc-ghost-head" },
                    h("span", { class: "dc-ghost-name" }, m.authorName),
                    h("span", { class: "dc-ghost-time" }, clock(sentAt(m)))
                ),
                m.replyTo && h("div", { class: "dc-ghost-reply" }, `↱ ${m.replyTo.author}: ${m.replyTo.content}`),
                content,
                m.stickers.length > 0 && h("div", { class: "dc-ghost-file" }, `Sticker: ${m.stickers.join(", ")}`),
                m.embed && h("div", { class: "dc-ghost-file" }, m.embed),
                files.childElementCount > 0 && files
            )
        )
    );
    el.addEventListener("contextmenu", ev => openErasedMenu(ev, e));
    if (fresh.delete(m.id) && animated()) {
        el.classList.add("dc-new");
        typeOut(line, erasedText(e));
    }
    return el;
}

function emojiNode(e: Entry) {
    const r = e.reaction!;
    return r.emojiUrl ? h("img", { class: "dc-note-emoji", src: r.emojiUrl, alt: r.emoji, title: r.emoji }) : r.emoji;
}

function notes(id: string, edits: { before: string; at: number; }[], reactions: Entry[], guildId?: string) {
    const showEdits = settings.store.showEditsInChat;
    const showReactions = settings.store.showReactionsInChat;
    const lines: Node[] = [];
    if (showEdits) for (const v of edits) lines.push(h("div", { class: "dc-notes-edit", title: `Changed ${clock(v.at)}` }, h("span", { class: "dc-notes-star" }, "* Before: "), ...(v.before ? formatMessage(v.before, guildId) : ["(no text)"])));
    if (showReactions) for (const r of reactions) lines.push(h("div", { class: "dc-notes-reaction", title: clock(r.at) }, `* ${r.reaction!.userName} took back `, emojiNode(r)));
    if (!lines.length) return undefined;
    const el = h("li", { id: `dc-notes-${id}`, class: "dc-notes", "data-count": String(lines.length), "aria-label": "Deltalogger" }, lines);
    el.addEventListener("contextmenu", ev => openNotesMenu(ev, id));
    return el;
}

/** Shrinks away (with animations on), then goes. */
function leave(el: Element) {
    if (!animated() || !(el instanceof HTMLElement) || el.classList.contains("dc-leaving")) return el.remove();
    el.style.height = `${el.offsetHeight}px`;
    el.classList.add("dc-leaving");
    setTimeout(() => el.remove(), 260);
}

/** Puts this channel's deleted messages and notes back where they belong, and takes away what's gone. */
function render() {
    scheduled = false;
    const channelId = SelectedChannelStore.getChannelId();
    if (!channelId) return;
    const { showDeletedInChat, showEditsInChat, showReactionsInChat } = settings.store;
    document.body.classList.toggle("dc-look-red", settings.store.deletedLook === "red");
    document.body.classList.toggle("dc-dl-anim", animated());

    // Discord's messages in this channel, oldest first.
    const shown: { id: string; el: HTMLElement; }[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(`li[id^="chat-messages-${channelId}-"]`)) {
        const match = MESSAGE_ID.exec(el.id);
        if (match) shown.push({ id: match[2], el });
    }
    if (!shown.length) return;
    const list = shown[0].el.parentElement;
    if (!list) return;

    const data = index().get(channelId);
    // Removed from the log (or hidden by a setting): out of the chat now, not on the next visit.
    const keepDeleted = new Set(showDeletedInChat ? data?.deleted.map(e => e.message.id) ?? [] : []);
    for (const el of list.querySelectorAll<HTMLElement>(":scope > .dc-deleted:not(.dc-leaving)")) {
        if (!keepDeleted.has(el.id.slice("dc-deleted-".length))) leave(el);
    }
    for (const el of list.querySelectorAll<HTMLElement>(":scope > .dc-notes:not(.dc-leaving)")) {
        const id = el.id.slice("dc-notes-".length);
        const has = (showEditsInChat && data?.edits.has(id)) || (showReactionsInChat && data?.reactions.has(id));
        if (!has) leave(el);
    }
    if (!data || (!showDeletedInChat && !showEditsInChat && !showReactionsInChat)) return;

    if (showDeletedInChat) {
        const first = shown[0].id;
        const last = shown[shown.length - 1];
        let i = 0;
        for (const e of data.deleted) {
            const id = e.message.id;
            // Older than anything loaded: it belongs further up, so wait until Discord loads that part.
            if (isAfter(first, id)) continue;
            while (i < shown.length && !isAfter(shown[i].id, id)) i++;
            const existing = document.getElementById(`dc-deleted-${id}`);
            if (existing?.parentElement === list && !existing.classList.contains("dc-leaving")) continue;
            existing?.remove();
            // Just before the next real message, but after any older deleted ones already there.
            let anchor: ChildNode | null = i < shown.length ? shown[i].el : last.el.nextSibling;
            for (let prev = anchor ? anchor.previousSibling : list.lastChild;
                prev instanceof HTMLElement && prev.classList.contains("dc-deleted") && isAfter(prev.id.slice("dc-deleted-".length), id);
                prev = prev.previousSibling) anchor = prev;
            list.insertBefore(box(e), anchor);
        }
    }

    if (showEditsInChat || showReactionsInChat) {
        const guildId = data.deleted[0]?.message.guildId ?? getLog().find(e => e.message.channelId === channelId)?.message.guildId;
        for (const { id, el } of shown) {
            const edits = data.edits.get(id) ?? [];
            const reactions = data.reactions.get(id) ?? [];
            if (!edits.length && !reactions.length) continue;
            const existing = document.getElementById(`dc-notes-${id}`);
            const count = String((showEditsInChat ? edits.length : 0) + (showReactionsInChat ? reactions.length : 0));
            if (existing && existing.previousElementSibling === el && existing.dataset.count === count) continue;
            const grew = !!existing && Number(existing.dataset.count) < Number(count);
            existing?.remove();
            const note = notes(id, edits, reactions, guildId);
            if (!note) continue;
            // New ones slide open; redrawing the same ones when you come back doesn't.
            if (animated() && (grew || !existing) && Date.now() - Math.max(...edits.map(x => x.at), ...reactions.map(x => x.at), 0) < 10_000) note.classList.add("dc-new");
            el.after(note);
        }
    }
}

function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(render);
}

/** A message was just erased while Discord was open: its box pops in when drawn. */
export function justErased(id: string) {
    fresh.add(id);
    if (fresh.size > 200) fresh.delete(fresh.values().next().value as string);
}

/** Clicking a picture in a deleted message opens it in Discord's viewer, like any other picture. */
function onClick(e: MouseEvent) {
    const target = e.target instanceof Element ? e.target : null;
    const img = target?.closest(".dc-deleted img[data-dl-image]");
    if (!(img instanceof HTMLImageElement) || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const open = (url: string) => openImageModal({ url, original: url, width: img.naturalWidth || undefined, height: img.naturalHeight || undefined });
    const { dlKey } = img.dataset;
    if (dlKey && (!img.complete || !img.naturalWidth)) void keptImage(dlKey).then(url => open(url || img.currentSrc || img.src));
    else open(img.currentSrc || img.src);
}

/** Starts putting deleted messages and notes back into the chat. */
export function startInline() {
    (window as any).__dcDeltaloggerRefresh = refreshInline;
    unsubscribe = subscribe(() => {
        byChannel = undefined;
        schedule();
    });
    observer = new MutationObserver(records => {
        // Only react when Discord adds messages, not to every change on the page.
        for (const r of records) {
            for (const node of r.addedNodes) {
                if (node instanceof HTMLElement && (node.id.startsWith("chat-messages-") || node.querySelector?.("li[id^='chat-messages-']"))) {
                    schedule();
                    return;
                }
            }
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("click", onClick, true);
    schedule();
}

export function stopInline() {
    delete (window as any).__dcDeltaloggerRefresh;
    observer?.disconnect();
    observer = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
    document.removeEventListener("click", onClick, true);
    byChannel = undefined;
    fresh.clear();
    document.querySelectorAll(".dc-deleted, .dc-notes, .dc-edits").forEach(n => n.remove());
    document.body.classList.remove("dc-look-red", "dc-dl-anim");
}

/** Shows changes right away (the log also triggers this once it's saved), e.g. after a setting changed. */
export function refreshInline() {
    byChannel = undefined;
    schedule();
}
