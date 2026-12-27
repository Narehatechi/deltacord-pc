/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ApplicationCommandInputType } from "@api/Commands";
import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { addChannelToolbarButton, ChannelToolbarButton, HeaderBarButton, removeChannelToolbarButton } from "@api/HeaderBar";
import { showNotification } from "@api/Notifications";
import { Devs } from "@utils/constants";
import definePlugin, { IconProps } from "@utils/types";
import { Channel, Guild, Message, User } from "@vencord/discord-types";
import { FluxDispatcher, IconUtils, Menu, MessageStore, NavigationRouter, SelectedChannelStore, useEffect, UserStore, useState } from "@webpack/common";

import { dropCopy, markCopy, rememberDeleted, startInline, stopInline } from "./inline";
import { KeepImages, keepImages, prefetchImages, stopPrefetching } from "./media";
import { friendGone, guildGone, loadPeople, memberLeft, recipientLeft, rememberGuild, SeenUser, seeUser, sweep, unloadPeople } from "./people";
import { settings } from "./settings";
import { addEntry, channelLabel, forget, fromRaw, fromStore, getLog, imageKeys, isGhostPing, load, Native, RawMessage, recall, remember, setKeptImages, shouldLog, Snapshot, subscribe, unload } from "./store";
import style from "./style.css?managed";
import { openHistory, openLog } from "./viewer";

function LoggerIcon({ height = 20, width = 20, className }: IconProps) {
    return (
        <svg viewBox="0 0 24 24" height={height} width={width} className={className} fill="currentColor">
            <path d="M5 3h11l3 3v15H5zM7 8v2h10V8zm0 4v2h10v-2zm0 4v2h7v-2z" />
        </svg>
    );
}

function notify(title: string, s: Snapshot, body: string) {
    const user = UserStore.getUser(s.authorId);
    showNotification({
        title,
        body: body || "(no text)",
        icon: user ? IconUtils.getUserAvatarURL(user, false, 64) : undefined,
        onClick: () => NavigationRouter.transitionTo(`/channels/${s.guildId ?? "@me"}/${s.channelId}`)
    });
}

function seen(m: RawMessage) {
    const s = fromRaw(m);
    if (!s) return;
    remember(s);
    if (s.attachments.some(a => a.image) && shouldLog(s)) prefetchImages(s, settings.store.keepImages as KeepImages);
}

function onDelete(id: string, channelId: string, bulk: boolean) {
    if (!id || !channelId) return;
    const stored = MessageStore.getMessage(channelId, id);
    const s = recall(id) ?? (stored ? fromStore(stored) : undefined);
    forget(id);
    if (!s || !shouldLog(s)) {
        dropCopy(id);
        return;
    }

    const ghostPing = settings.store.ghostPings && isGhostPing(s);
    if (!ghostPing && !(bulk ? settings.store.logBulkDeletes : settings.store.logDeletes)) {
        dropCopy(id);
        return;
    }
    markCopy(id, ghostPing, bulk);
    const entry = addEntry("deleted", s, { ghostPing, bulk });

    // Pictures saved ahead of time are kept; any that weren't are tried now, while Discord may still have them.
    const keys = imageKeys(entry);
    if (keys.length && Native) {
        const missing = s.attachments.filter(a => a.image && a.key);
        void Promise.all(missing.map(a => Native.cacheMedia(a.url, a.key!).catch(() => { })))
            .then(() => keepImages(keys))
            .then(n => { if (n) setKeptImages(entry, n); });
    }

    const { notifyDeletes } = settings.store;
    if (ghostPing) notify(`Ghost ping from ${s.authorName}`, s, `${channelLabel(s.channelId)}: ${s.content}`);
    else if (!bulk && (notifyDeletes === "everywhere" || (notifyDeletes === "dms" && !s.guildId)))
        notify(`${s.authorName} deleted a message`, s, s.content);
}

/*
 * Reading messages just before Discord removes or changes them. Deltalogger's own copies of recent
 * messages miss any it never saw arrive (messages Discord loaded from its cache, or before Deltacord
 * started), so for those it reads Discord's own copy while it's still there, and takes the exact
 * picture of it from the chat before it disappears.
 */
function intercept(action: { type: string; [key: string]: any; }) {
    try {
        switch (action.type) {
            case "MESSAGE_DELETE":
                if (!action.mlDeleted) beforeDelete(action.channelId, [action.id], false);
                break;
            case "MESSAGE_DELETE_BULK":
                beforeDelete(action.channelId, action.ids ?? [], true);
                break;
            case "MESSAGE_UPDATE": {
                const m = action.message as RawMessage | undefined;
                if (m?.id && m.channel_id && !recall(m.id)) {
                    const stored = MessageStore.getMessage(m.channel_id, m.id);
                    if (stored) remember(fromStore(stored));
                }
                break;
            }
            case "GUILD_DELETE":
                if (action.guild?.id && !action.guild.unavailable) rememberGuild(action.guild.id);
                break;
        }
    } catch {
        // Never get in the way of Discord.
    }
    return false;
}

function beforeDelete(channelId: string, ids: string[], bulk: boolean) {
    if (!channelId) return;
    for (const id of ids) {
        let s = recall(id);
        if (!s) {
            const stored = MessageStore.getMessage(channelId, id);
            if (stored) {
                s = fromStore(stored);
                remember(s);
            }
        }
        if (settings.store.showDeletedInChat && (!s || shouldLog(s))) {
            try {
                rememberDeleted(channelId, id, s, false, bulk);
            } catch {
                // Without a copy, it's rebuilt from the log instead.
            }
        }
    }
}

function emojiOf(emoji: { id?: string | null; name?: string; animated?: boolean; } | undefined) {
    if (!emoji) return { text: "?" };
    if (emoji.id) return { text: `:${emoji.name ?? "emoji"}:`, url: `https://cdn.discordapp.com/emojis/${emoji.id}.${emoji.animated ? "gif" : "png"}?size=48` };
    return { text: emoji.name ?? "?" };
}

function onReactionRemove(e: { channelId: string; messageId: string; userId: string; emoji?: { id?: string | null; name?: string; animated?: boolean; }; optimistic?: boolean; }) {
    if (!settings.store.logReactions || e.optimistic || !e.userId || e.userId === UserStore.getCurrentUser()?.id) return;
    const stored = MessageStore.getMessage(e.channelId, e.messageId);
    const message = recall(e.messageId) ?? (stored ? fromStore(stored) : undefined);
    if (!message || !shouldLog(message)) return;
    if (settings.store.ignoreUsers.split(/[\s,]+/).includes(e.userId)) return;
    const user = UserStore.getUser(e.userId);
    const emoji = emojiOf(e.emoji);
    addEntry("reaction", message, {
        reaction: { emoji: emoji.text, emojiUrl: emoji.url, userId: e.userId, userName: user?.globalName || user?.username || "Someone" }
    });
}

function onUpdate(m: RawMessage | undefined) {
    if (!m?.id) return;
    const old = recall(m.id);
    const now = fromRaw(m, old);
    if (!now) return;
    remember(now);
    if (!old || m.content === undefined || m.content === old.content || !shouldLog(now)) return;
    if (settings.store.logEdits) addEntry("edited", now, { before: old.content });
    if (settings.store.notifyEdits && !now.guildId) notify(`${now.authorName} edited a message`, now, `${old.content}\n→ ${now.content}`);
}

function onKey(e: KeyboardEvent) {
    if (e.ctrlKey && e.altKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        openLog();
    }
}

const userMenu: NavContextMenuPatchCallback = (children, { user }: { user?: User; }) => {
    if (!user) return;
    const ignored = settings.store.ignoreUsers.split(/[\s,]+/).includes(user.id);
    children.push(
        <Menu.MenuGroup>
            <Menu.MenuItem
                id="vc-deltalogger-user"
                label="Show in Deltalogger"
                action={() => openLog({ userId: user.id })}
            />
            <Menu.MenuItem
                id="vc-deltalogger-ignore"
                label={ignored ? "Stop ignoring in Deltalogger" : "Ignore in Deltalogger"}
                action={() => {
                    const list = settings.store.ignoreUsers.split(/[\s,]+/).filter(id => id && id !== user.id);
                    if (!ignored) list.push(user.id);
                    settings.store.ignoreUsers = list.join(", ");
                }}
            />
        </Menu.MenuGroup>
    );
};

const messageMenu: NavContextMenuPatchCallback = (children, { message }: { message?: Message; }) => {
    if (!message) return;
    const count = getLog().filter(e => e.message.id === message.id).length;
    children.push(
        <Menu.MenuItem
            id="vc-deltalogger-history"
            label={count ? `Deltalogger history (${count})` : "Deltalogger history"}
            action={() => openHistory(message.id, message.channel_id)}
        />
    );
};

/** The button in a channel's own top bar: what happened in this channel. */
function ChannelButton() {
    const [channelId, setChannelId] = useState(SelectedChannelStore.getChannelId());
    const [, redraw] = useState(0);
    useEffect(() => subscribe(() => redraw(n => n + 1)), []);
    useEffect(() => {
        const update = () => setChannelId(SelectedChannelStore.getChannelId());
        SelectedChannelStore.addChangeListener(update);
        return () => SelectedChannelStore.removeChangeListener(update);
    }, []);
    if (!channelId) return null;
    const here = getLog().filter(e => e.message.channelId === channelId && (e.kind === "deleted" || e.kind === "edited"));
    const deleted = here.filter(e => e.kind === "deleted").length;
    return (
        <ChannelToolbarButton
            icon={LoggerIcon}
            tooltip={deleted ? `Deltalogger: ${deleted} deleted here` : here.length ? `Deltalogger: ${here.length} edits here` : "Deltalogger: this channel"}
            showBadge={deleted > 0}
            onClick={() => openLog({ channelId })}
        />
    );
}

const channelMenu: NavContextMenuPatchCallback = (children, { channel }: { channel?: Channel; }) => {
    if (!channel) return;
    children.push(
        <Menu.MenuItem
            id="vc-deltalogger-channel"
            label="Show in Deltalogger"
            action={() => openLog({ channelId: channel.id })}
        />
    );
};

const guildMenu: NavContextMenuPatchCallback = (children, { guild }: { guild?: Guild; }) => {
    if (!guild) return;
    children.push(
        <Menu.MenuItem
            id="vc-deltalogger-guild"
            label="Show in Deltalogger"
            action={() => openLog({ guildId: guild.id })}
        />
    );
};

export default definePlugin({
    name: "Deltalogger",
    description: "The message logger: deleted messages stay in the chat in a Deltarune text box, edits and taken-back reactions show under messages, pictures are saved, ghost pings are caught, and old names and avatars and who left are kept too, all in a searchable log, even after a restart. Ctrl+Alt+L opens it; right-click a message for its history.",
    authors: [Devs.Narehatechi],
    settings,
    managedStyle: style,

    flux: {
        MESSAGE_CREATE({ message, optimistic }: { message: RawMessage & { author?: SeenUser; member?: { nick?: string | null; avatar?: string | null; }; }; optimistic?: boolean; }) {
            if (optimistic) return;
            seen(message);
            if (message?.author) seeUser(message.author, message.guild_id && message.member ? { guildId: message.guild_id, ...message.member } : undefined);
        },
        LOAD_MESSAGES_SUCCESS({ messages }: { messages: RawMessage[]; }) {
            for (const m of messages ?? []) seen(m);
        },
        MESSAGE_UPDATE({ message }: { message: RawMessage; }) {
            onUpdate(message);
        },
        MESSAGE_DELETE({ id, channelId, mlDeleted }: { id: string; channelId: string; mlDeleted?: boolean; }) {
            if (!mlDeleted) onDelete(id, channelId, false);
        },
        MESSAGE_DELETE_BULK({ ids, channelId }: { ids: string[]; channelId: string; }) {
            for (const id of ids ?? []) onDelete(id, channelId, true);
        },
        MESSAGE_REACTION_REMOVE: onReactionRemove,
        GUILD_MEMBER_UPDATE({ guildId, user, nick, avatar }: { guildId: string; user: SeenUser; nick?: string | null; avatar?: string | null; }) {
            seeUser(user, { guildId, nick, avatar });
        },
        GUILD_MEMBER_ADD({ guildId, user, nick, avatar }: { guildId: string; user: SeenUser; nick?: string | null; avatar?: string | null; }) {
            seeUser(user, { guildId, nick, avatar });
        },
        PRESENCE_UPDATES({ updates }: { updates: { user?: SeenUser; }[]; }) {
            for (const u of updates ?? []) if (u.user && (u.user.username !== undefined || u.user.avatar !== undefined)) seeUser(u.user);
        },
        USER_UPDATE({ user }: { user: SeenUser; }) {
            seeUser(user);
        },
        GUILD_MEMBER_REMOVE({ guildId, user }: { guildId: string; user: SeenUser; }) {
            memberLeft(guildId, user);
        },
        CHANNEL_RECIPIENT_REMOVE({ channelId, user }: { channelId: string; user: SeenUser; }) {
            recipientLeft(channelId, user);
        },
        RELATIONSHIP_REMOVE({ relationship }: { relationship: { id: string; type: number; }; }) {
            if (relationship?.type === 1) friendGone(relationship.id);
        },
        GUILD_DELETE({ guild }: { guild: { id: string; unavailable?: boolean; }; }) {
            if (guild?.id && !guild.unavailable) guildGone(guild.id);
        },
        CONNECTION_OPEN() {
            setTimeout(sweep, 8000);
        }
    },

    contextMenus: {
        "user-context": userMenu,
        "message": messageMenu,
        "channel-context": channelMenu,
        "thread-context": channelMenu,
        "guild-context": guildMenu
    },

    headerBarButton: {
        icon: LoggerIcon,
        render: () => <HeaderBarButton icon={LoggerIcon} tooltip="Deltalogger" onClick={() => openLog()} />
    },

    toolboxActions: {
        "Open Deltalogger": () => openLog()
    },

    commands: [{
        name: "deltalogger",
        description: "Open the Deltalogger log.",
        inputType: ApplicationCommandInputType.BUILT_IN,
        execute: () => openLog()
    }],

    start() {
        void load();
        void loadPeople().then(() => setTimeout(sweep, 8000));
        FluxDispatcher.addInterceptor(intercept);
        document.addEventListener("keydown", onKey, true);
        addChannelToolbarButton("Deltalogger", () => <ChannelButton />, 10);
        startInline();
    },
    stop() {
        const list = FluxDispatcher._interceptors ?? [];
        const i = list.indexOf(intercept);
        if (i !== -1) list.splice(i, 1);
        removeChannelToolbarButton("Deltalogger");
        document.removeEventListener("keydown", onKey, true);
        stopPrefetching();
        stopInline();
        unloadPeople();
        unload();
    }
});
