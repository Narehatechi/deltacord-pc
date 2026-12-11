/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Deleted messages and edits, shown right in the chat, and kept there.
 *
 * Discord rebuilds a channel's messages whenever you open it, so anything added to the chat disappears
 * when you leave. Deltalogger puts them back every time the channel is shown, from its log: a deleted
 * message reappears where it was (as an exact copy if it was deleted while Discord was open, otherwise
 * rebuilt from the log), and edited messages get their earlier text under them again.
 * Deltalogger only adds its own elements next to Discord's and never changes Discord's.
 */

import { SelectedChannelStore, UserStore } from "@webpack/common";

import { keptImage } from "./media";
import { settings } from "./settings";
import { Entry, getLog, sentAt, subscribe } from "./store";
import { h } from "./ui";

type OpenLog = (messageId: string) => void;

const MESSAGE_ID = /^chat-messages-(\d+)-(\d+)$/;
/** Exact copies of messages deleted while Discord was open, to put back while it stays open. */
const copies = new Map<string, HTMLElement>();
const MAX_COPIES = 500;

let openLog: OpenLog = () => { };
let observer: MutationObserver | undefined;
let unsubscribe: (() => void) | undefined;
let scheduled = false;

/** Per channel: deleted entries (oldest first) and earlier versions of edited messages. */
let byChannel: Map<string, { deleted: Entry[]; edits: Map<string, string[]>; }> | undefined;

function index() {
    if (byChannel) return byChannel;
    byChannel = new Map();
    // The log is newest first; walk it oldest first so edits read in order.
    const log = getLog();
    for (let i = log.length - 1; i >= 0; i--) {
        const e = log[i];
        let channel = byChannel.get(e.message.channelId);
        if (!channel) byChannel.set(e.message.channelId, channel = { deleted: [], edits: new Map() });
        if (e.kind === "deleted") channel.deleted.push(e);
        else {
            const list = channel.edits.get(e.message.id) ?? [];
            list.push(e.before ?? "");
            channel.edits.set(e.message.id, list);
        }
    }
    return byChannel;
}

const isAfter = (a: string, b: string) => a.length !== b.length ? a.length > b.length : a > b;

function tag(ghostPing: boolean) {
    return h("span", { class: "dc-deleted-tag" }, ghostPing ? "ghost ping" : "deleted");
}

function makeClickable(el: HTMLElement, id: string) {
    el.title = "Deleted. Click to open it in Deltalogger.";
    el.setAttribute("aria-label", "Deleted message");
    el.addEventListener("click", e => {
        e.preventDefault();
        e.stopPropagation();
        openLog(id);
    }, true);
}

/** A deleted message rebuilt from the log, for when there's no exact copy. */
function rebuild(e: Entry) {
    const m = e.message;
    const avatar = UserStore.getUser(m.authorId)?.getAvatarURL?.(undefined, 80, false);
    const time = new Date(sentAt(m)).toLocaleString([], { dateStyle: "short", timeStyle: "short" });

    const files = h("div", { class: "dc-ghost-files" });
    for (const a of m.attachments) {
        if (a.image && a.key) {
            const img = h("img", { class: "dc-ghost-image", alt: a.name });
            files.append(img);
            void keptImage(a.key).then(url => {
                if (url) img.src = url;
                else img.replaceWith(h("span", { class: "dc-ghost-file" }, `🖼 ${a.name} (not saved)`));
            });
        } else {
            files.append(h("span", { class: "dc-ghost-file" }, `📎 ${a.name}`));
        }
    }

    const li = h("li", { id: `dc-deleted-${m.id}`, class: "dc-deleted dc-ghost" },
        avatar ? h("img", { class: "dc-ghost-avatar", src: avatar, alt: "" }) : h("div", { class: "dc-ghost-avatar" }),
        h("div", { class: "dc-ghost-body" },
            h("div", { class: "dc-ghost-head" },
                h("span", { class: "dc-ghost-name" }, m.authorName),
                h("span", { class: "dc-ghost-time" }, time),
                tag(e.ghostPing)
            ),
            m.replyTo && h("div", { class: "dc-ghost-reply" }, `↱ ${m.replyTo.author}: ${m.replyTo.content}`),
            m.content && h("div", { class: "dc-ghost-content" }, m.content),
            m.stickers.length > 0 && h("div", { class: "dc-ghost-file" }, `Sticker: ${m.stickers.join(", ")}`),
            m.embed && h("div", { class: "dc-ghost-file" }, m.embed),
            files.childElementCount > 0 && files
        )
    );
    makeClickable(li, m.id);
    return li;
}

/** Keeps an exact copy of a message that's about to be deleted, marked in red. */
export function rememberDeleted(channelId: string, id: string, ghostPing: boolean) {
    const el = document.getElementById(`chat-messages-${channelId}-${id}`);
    if (!el) return;
    const copy = el.cloneNode(true) as HTMLElement;
    const content = copy.querySelector<HTMLElement>("[id^='message-content-']");
    // The copy must not share ids with anything Discord renders later.
    for (const node of [copy, ...copy.querySelectorAll<HTMLElement>("[id]")]) node.removeAttribute("id");
    copy.id = `dc-deleted-${id}`;
    copy.classList.add("dc-deleted");
    (content ?? copy).append(tag(ghostPing));
    makeClickable(copy, id);
    copies.set(id, copy);
    if (copies.size > MAX_COPIES) copies.delete(copies.keys().next().value as string);
}

function editNote(id: string, versions: string[]) {
    return h("li", { id: `dc-edits-${id}`, class: "dc-edits", "aria-label": "Earlier versions" },
        versions.map(v => h("div", { class: "dc-edits-line" }, v || "(no text)")));
}

/** Puts this channel's deleted messages and edits back where they belong. */
function render() {
    scheduled = false;
    const channelId = SelectedChannelStore.getChannelId();
    if (!channelId) return;
    const { showDeletedInChat, showEditsInChat } = settings.store;
    if (!showDeletedInChat && !showEditsInChat) return;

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

    if (showEditsInChat) {
        for (const { id, el } of shown) {
            const versions = data.edits.get(id);
            if (!versions?.length) continue;
            const existing = document.getElementById(`dc-edits-${id}`);
            if (existing && existing.previousElementSibling === el && existing.childElementCount === versions.length) continue;
            existing?.remove();
            el.after(editNote(id, versions));
        }
    }
}

function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(render);
}

/** Starts putting deleted messages and edits back into the chat. */
export function startInline(open: OpenLog) {
    openLog = open;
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
    schedule();
}

export function stopInline() {
    observer?.disconnect();
    observer = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
    copies.clear();
    byChannel = undefined;
    document.querySelectorAll(".dc-deleted, .dc-edits").forEach(n => n.remove());
}

/** Shows changes right away (the log also triggers this once it's saved). */
export const refreshInline = schedule;
