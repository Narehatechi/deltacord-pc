/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Right-clicking an erased message's box (or the notes under an edited message) in the chat: Discord's
 * own kind of menu, with what you can do with it. Removing takes it out of the chat and the log at
 * once, and its saved pictures go too.
 */

import { copyToClipboard } from "@utils/clipboard";
import { ContextMenuApi, Menu } from "@webpack/common";

import { refreshInline } from "./inline";

import { settings } from "./settings";
import { Entry, getLog, removeDeletedIn, removeMessage } from "./store";
import { toast } from "./ui";
import { openHistory, openLog } from "./viewer";

const copy = (text: string, what: string) => {
    void copyToClipboard(text).then(() => toast(`* Copied ${what}.`));
};

export function openErasedMenu(event: MouseEvent, e: Entry) {
    event.preventDefault();
    event.stopPropagation();
    const m = e.message;
    const here = getLog().filter(x => x.kind === "deleted" && x.message.channelId === m.channelId).length;
    ContextMenuApi.openContextMenu(event as any, () => (
        <Menu.Menu navId="dc-deltalogger-erased" onClose={ContextMenuApi.closeContextMenu} aria-label="Erased message">
            <Menu.MenuGroup>
                {m.content && <Menu.MenuItem id="dl-copy-text" label="Copy text" action={() => copy(m.content, "the text")} />}
                <Menu.MenuItem id="dl-copy-id" label="Copy message ID" action={() => copy(m.id, "the message ID")} />
                <Menu.MenuItem id="dl-copy-author" label={`Copy ${m.authorName}'s ID`} action={() => copy(m.authorId, "their ID")} />
            </Menu.MenuGroup>
            <Menu.MenuGroup>
                <Menu.MenuItem id="dl-history" label="Message history" action={() => openHistory(m.id, m.channelId)} />
                <Menu.MenuItem id="dl-log" label="Show in Deltalogger" action={() => openLog({ messageId: m.id })} />
            </Menu.MenuGroup>
            <Menu.MenuGroup>
                <Menu.MenuItem id="dl-remove" label="Remove from the log" color="danger" action={() => {
                    removeMessage(m.id, ["deleted"]);
                    toast("* Removed from the log.");
                }} />
                <Menu.MenuItem id="dl-remove-all" label="Remove everything about this message" color="danger" action={() => {
                    const n = removeMessage(m.id);
                    toast(`* Removed ${n} ${n === 1 ? "thing" : "things"} from the log.`);
                }} />
                {here > 1 && <Menu.MenuItem id="dl-remove-channel" label={`Remove all ${here} erased messages here`} color="danger" action={() => {
                    const n = removeDeletedIn(m.channelId);
                    toast(`* Removed ${n} erased messages from the log.`);
                }} />}
                <Menu.MenuItem id="dl-hide" label="Stop showing erased messages in chat" action={() => {
                    settings.store.showDeletedInChat = false;
                    refreshInline();
                    toast("* Erased messages are hidden in chat. They're still in the log (Ctrl+Alt+L).");
                }} />
            </Menu.MenuGroup>
        </Menu.Menu>
    ));
}

export function openNotesMenu(event: MouseEvent, messageId: string) {
    event.preventDefault();
    event.stopPropagation();
    const entries = getLog().filter(x => x.message.id === messageId);
    const edits = entries.filter(x => x.kind === "edited").length;
    const reactions = entries.filter(x => x.kind === "reaction").length;
    const channelId = entries[0]?.message.channelId;
    ContextMenuApi.openContextMenu(event as any, () => (
        <Menu.Menu navId="dc-deltalogger-notes" onClose={ContextMenuApi.closeContextMenu} aria-label="Deltalogger notes">
            <Menu.MenuGroup>
                <Menu.MenuItem id="dl-notes-history" label="Message history" action={() => openHistory(messageId, channelId)} />
                {edits > 0 && <Menu.MenuItem id="dl-notes-copy" label="Copy what it said before" action={() => copy(entries.filter(x => x.kind === "edited").map(x => x.before ?? "").reverse().join("\n"), "the earlier text")} />}
            </Menu.MenuGroup>
            <Menu.MenuGroup>
                {edits > 0 && <Menu.MenuItem id="dl-notes-remove-edits" label={`Remove ${edits === 1 ? "this edit" : `these ${edits} edits`} from the log`} color="danger" action={() => {
                    removeMessage(messageId, ["edited"]);
                    toast("* Removed.");
                }} />}
                {reactions > 0 && <Menu.MenuItem id="dl-notes-remove-reactions" label="Remove the taken-back reactions" color="danger" action={() => {
                    removeMessage(messageId, ["reaction"]);
                    toast("* Removed.");
                }} />}
                <Menu.MenuItem id="dl-notes-hide" label="Stop showing edits under messages" action={() => {
                    settings.store.showEditsInChat = false;
                    refreshInline();
                    toast("* Edits are hidden in chat. They're still in the log (Ctrl+Alt+L).");
                }} />
            </Menu.MenuGroup>
        </Menu.Menu>
    ));
}
