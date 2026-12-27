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
 * - a deleted message reappears where it was, in a Deltarune text box ("* This message was erased."):
 *   an exact copy if it was deleted while Discord was open, otherwise rebuilt from the log. Its
 *   pictures open in Discord's own viewer when clicked, from the saved copy if Discord's is gone;
 * - edited messages get their earlier text under them, and taken-back reactions a line of their own.
 * Deltalogger only adds its own elements next to Discord's and never changes Discord's.
 */

import { openImageModal } from "@utils/discord";
import { SelectedChannelStore, UserStore } from "@webpack/common";

import { keptImage } from "./media";
import { settings } from "./settings";
import { Entry, getLog, sentAt, Snapshot, subscribe } from "./store";
import { h } from "./ui";

const MESSAGE_ID = /^chat-messages-(\d+)-(\d+)$/;
/** Exact copies of messages deleted while Discord was open, to put back while it stays open. */
const copies = new Map<string, HTMLElement>();
const MAX_COPIES = 500;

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

function index() {
    if (byChannel) return byChannel;
    byChannel = new Map();
    // The log is newest first; walk it oldest first so edits read in order.
    const log = getLog();
    for (let i = log.length - 1; i >= 0; i--) {
        const e = log[i];
        if (e.kind !== "deleted" && e.kind !== "edited" && e.kind !== "reaction") continue;
        let channel = byChannel.get(e.message.channelId);
        if (!channel) byChannel.set(e.message.channelId, channel = { deleted: [], edits: new Map(), reactions: new Map() });
        if (e.kind === "deleted") channel.deleted.push(e);
        else if (e.kind === "edited") {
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

function erasedLine(ghostPing: boolean, bulk: boolean) {
    return h("div", { class: "dc-erased-line" },
        ghostPing ? "* A ghost ping was erased." : bulk ? "* This message was swept away." : "* This message was erased.");
}

/** Pictures that are a message's own attachments (not avatars, emoji or reactions). */
function attachmentImages(root: HTMLElement) {
    return [...root.querySelectorAll<HTMLImageElement>("img")].filter(img => {
        const cls = img.className || "";
        if (/avatar|emoji|reaction|clanTag|roleIcon|decoration/i.test(cls)) return false;
        if (img.closest("[class*='reactions'], [class*='header'], [class*='repliedMessage'], [class*='avatarDecoration']")) return false;
        return true;
    });
}

/** Links the pictures in a copy to their saved versions, in order. */
function tagImages(root: HTMLElement, m: Snapshot) {
    const keys = m.attachments.filter(a => a.image && a.key).map(a => a.key!);
    const imgs = attachmentImages(root);
    imgs.forEach((img, i) => {
        img.dataset.dlImage = "";
        if (keys[i] && imgs.length <= keys.length + 2) img.dataset.dlKey = keys[i];
    });
}

/** A deleted message rebuilt from the log, for when there's no exact copy. */
function rebuild(e: Entry) {
    const m = e.message;
    const avatar = UserStore.getUser(m.authorId)?.getAvatarURL?.(undefined, 80, false);

    const files = h("div", { class: "dc-ghost-files" });
    for (const a of m.attachments) {
        if (a.image && a.key) {
            const img = h("img", { class: "dc-ghost-image", alt: a.name, "data-dl-image": "", "data-dl-key": a.key });
            files.append(img);
            void keptImage(a.key).then(url => {
                if (url) img.src = url;
                else img.replaceWith(h("span", { class: "dc-ghost-file" }, `🖼 ${a.name} (not saved)`));
            });
        } else {
            files.append(h("span", { class: "dc-ghost-file" }, `📎 ${a.name}`));
        }
    }

    return h("li", { id: `dc-deleted-${m.id}`, class: "dc-deleted dc-ghost", title: `Deleted ${clock(e.at)}` },
        erasedLine(e.ghostPing, !!e.bulk),
        h("div", { class: "dc-ghost-row" },
            avatar ? h("img", { class: "dc-ghost-avatar", src: avatar, alt: "" }) : h("div", { class: "dc-ghost-avatar" }),
            h("div", { class: "dc-ghost-body" },
                h("div", { class: "dc-ghost-head" },
                    h("span", { class: "dc-ghost-name" }, m.authorName),
                    h("span", { class: "dc-ghost-time" }, clock(sentAt(m)))
                ),
                m.replyTo && h("div", { class: "dc-ghost-reply" }, `↱ ${m.replyTo.author}: ${m.replyTo.content}`),
                m.content && h("div", { class: "dc-ghost-content" }, m.content),
                m.stickers.length > 0 && h("div", { class: "dc-ghost-file" }, `Sticker: ${m.stickers.join(", ")}`),
                m.embed && h("div", { class: "dc-ghost-file" }, m.embed),
                files.childElementCount > 0 && files
            )
        )
    );
}

/** Keeps an exact copy of a message that's about to be deleted (taken just before Discord removes it). */
export function rememberDeleted(channelId: string, id: string, snapshot: Snapshot | undefined, ghostPing: boolean, bulk: boolean) {
    const el = document.getElementById(`chat-messages-${channelId}-${id}`);
    if (!el) return;
    const copy = el.cloneNode(true) as HTMLElement;
    // The copy must not share ids with anything Discord renders later.
    for (const node of [copy, ...copy.querySelectorAll<HTMLElement>("[id]")]) node.removeAttribute("id");
    copy.id = `dc-deleted-${id}`;
    copy.classList.add("dc-deleted");
    copy.prepend(erasedLine(ghostPing, bulk));
    if (snapshot) tagImages(copy, snapshot);
    copies.set(id, copy);
    if (copies.size > MAX_COPIES) copies.delete(copies.keys().next().value as string);
}

/** Marks an exact copy as a ghost ping once that's known. */
export function markCopy(id: string, ghostPing: boolean, bulk: boolean) {
    const copy = copies.get(id);
    copy?.querySelector(".dc-erased-line")?.replaceWith(erasedLine(ghostPing, bulk));
}

export const dropCopy = (id: string) => void copies.delete(id);

function emojiNode(e: Entry) {
    const r = e.reaction!;
    return r.emojiUrl ? h("img", { class: "dc-note-emoji", src: r.emojiUrl, alt: r.emoji, title: r.emoji }) : r.emoji;
}

function notes(id: string, edits: { before: string; at: number; }[], reactions: Entry[]) {
    const showEdits = settings.store.showEditsInChat;
    const showReactions = settings.store.showReactionsInChat;
    const lines: Node[] = [];
    if (showEdits) for (const v of edits) lines.push(h("div", { class: "dc-notes-edit", title: `Changed ${clock(v.at)}` }, h("span", { class: "dc-notes-star" }, "* Before: "), v.before || "(no text)"));
    if (showReactions) for (const r of reactions) lines.push(h("div", { class: "dc-notes-reaction", title: clock(r.at) }, `* ${r.reaction!.userName} took back `, emojiNode(r)));
    if (!lines.length) return undefined;
    return h("li", { id: `dc-notes-${id}`, class: "dc-notes", "data-count": String(lines.length), "aria-label": "Deltalogger" }, lines);
}

/** Puts this channel's deleted messages and notes back where they belong. */
function render() {
    scheduled = false;
    const channelId = SelectedChannelStore.getChannelId();
    if (!channelId) return;
    const { showDeletedInChat, showEditsInChat, showReactionsInChat } = settings.store;
    document.body.classList.toggle("dc-look-red", settings.store.deletedLook === "red");
    if (!showDeletedInChat && !showEditsInChat && !showReactionsInChat) return;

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
    if (!data) return;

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
            if (existing?.parentElement === list) continue;
            existing?.remove();
            // Just before the next real message, but after any older deleted ones already there.
            let anchor: ChildNode | null = i < shown.length ? shown[i].el : last.el.nextSibling;
            for (let prev = anchor ? anchor.previousSibling : list.lastChild;
                prev instanceof HTMLElement && prev.classList.contains("dc-deleted") && isAfter(prev.id.slice("dc-deleted-".length), id);
                prev = prev.previousSibling) anchor = prev;
            list.insertBefore(copies.get(id) ?? rebuild(e), anchor);
        }
    }

    if (showEditsInChat || showReactionsInChat) {
        for (const { id, el } of shown) {
            const edits = data.edits.get(id) ?? [];
            const reactions = data.reactions.get(id) ?? [];
            if (!edits.length && !reactions.length) continue;
            const existing = document.getElementById(`dc-notes-${id}`);
            const note = notes(id, edits, reactions);
            if (existing && existing.previousElementSibling === el && existing.dataset.count === note?.dataset.count) continue;
            existing?.remove();
            if (note) el.after(note);
        }
    }
}

function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(render);
}

/** Clicking a picture in a deleted message opens it in Discord's viewer, like any other picture. */
function onClick(e: MouseEvent) {
    const target = e.target instanceof Element ? e.target : null;
    const holder = target?.closest(".dc-deleted img[data-dl-image], .dc-deleted [class*='imageWrapper'], .dc-deleted [class*='mosaicItem']");
    const img = holder instanceof HTMLImageElement ? holder : holder?.querySelector("img") ?? null;
    if (!img || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const open = (url: string) => openImageModal({ url, original: url, width: img.naturalWidth || undefined, height: img.naturalHeight || undefined });
    const { dlKey } = img.dataset;
    const broken = !img.complete || !img.naturalWidth;
    if (dlKey && (broken || !img.currentSrc)) {
        void keptImage(dlKey).then(url => open(url || img.currentSrc || img.src));
    } else {
        open(img.currentSrc || img.src);
    }
}

/** A picture Discord has already removed is swapped for the saved copy. */
function onError(e: Event) {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.closest(".dc-deleted")) return;
    const { dlKey } = img.dataset;
    if (!dlKey || img.dataset.dlSwapped) return;
    img.dataset.dlSwapped = "";
    void keptImage(dlKey).then(url => {
        if (!url) return;
        img.removeAttribute("srcset");
        img.src = url;
    });
}

/** Starts putting deleted messages and notes back into the chat. */
export function startInline() {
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
    document.addEventListener("error", onError, true);
    schedule();
}

export function stopInline() {
    observer?.disconnect();
    observer = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("error", onError, true);
    copies.clear();
    byChannel = undefined;
    document.querySelectorAll(".dc-deleted, .dc-notes, .dc-edits").forEach(n => n.remove());
    document.body.classList.remove("dc-look-red");
}

/** Shows changes right away (the log also triggers this once it's saved). */
export const refreshInline = schedule;
