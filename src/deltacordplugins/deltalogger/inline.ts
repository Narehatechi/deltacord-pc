/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Deleted messages and edits, shown right in the chat.
 *
 * When a message is deleted, a copy of it stays where it was, marked in red, until you leave the channel.
 * When one is edited, its earlier text appears under it. Deltalogger only adds its own elements next to
 * Discord's and never changes Discord's, so Discord's rendering carries on exactly as before.
 */

import { h } from "./ui";

const messageEl = (channelId: string, id: string) => document.getElementById(`chat-messages-${channelId}-${id}`);

/** Leaves a red copy of a deleted message where it was. Returns true if the message was on screen. */
export function showDeleted(channelId: string, id: string, ghostPing: boolean, onClick: () => void) {
    const el = messageEl(channelId, id);
    if (!el?.parentNode) return false;

    const copy = el.cloneNode(true) as HTMLElement;
    const content = copy.querySelector<HTMLElement>(`[id="message-content-${id}"]`) ?? copy.querySelector<HTMLElement>("[id^='message-content-']");
    // The copy must not share ids with anything Discord renders later.
    for (const node of [copy, ...copy.querySelectorAll<HTMLElement>("[id]")]) node.removeAttribute("id");
    copy.id = `dc-deleted-${id}`;
    copy.classList.add("dc-deleted");
    copy.setAttribute("aria-label", "Deleted message");
    copy.title = "Deleted. Click to open it in Deltalogger.";
    (content ?? copy).append(h("span", { class: "dc-deleted-tag" }, ghostPing ? "ghost ping" : "deleted"));
    // Links and buttons in the copy don't work anymore; a click opens the log instead.
    copy.addEventListener("click", e => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
    }, true);

    document.getElementById(`dc-edits-${id}`)?.remove();
    el.parentNode.insertBefore(copy, el);
    return true;
}

/** Adds the text a message had before an edit under it. */
export function showEdit(channelId: string, id: string, before: string) {
    const el = messageEl(channelId, id);
    if (!el?.parentNode) return;
    let note = document.getElementById(`dc-edits-${id}`);
    if (!note) {
        note = h("li", { id: `dc-edits-${id}`, class: "dc-edits", "aria-label": "Earlier versions" });
        el.parentNode.insertBefore(note, el.nextSibling);
    }
    note.append(h("div", { class: "dc-edits-line" }, before || "(no text)"));
}

export function clearInline() {
    document.querySelectorAll(".dc-deleted, .dc-edits").forEach(n => n.remove());
}
