/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ApplicationCommandInputType, ApplicationCommandOptionType, findOption, sendBotMessage } from "@api/Commands";
import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { HeaderBarButton } from "@api/HeaderBar";
import ErrorBoundary from "@components/ErrorBoundary";
import { Devs } from "@utils/constants";
import definePlugin, { IconProps } from "@utils/types";
import { User } from "@vencord/discord-types";
import { findComponentByCodeLazy } from "@webpack";
import { Menu, UserStore } from "@webpack/common";

import { getProfile, listProfiles, loadProfiles } from "./storage";
import { startSettingsPage, stopSettingsPage } from "./settingsPage";
import style from "./style.css?managed";
import { loadByName, loadProfile, openProfiles, saveNamed } from "./ui";

/** Discord's own menu item for the account menu (the one under your avatar at the bottom left). */
const AccountMenuItem = findComponentByCodeLazy("#{intl::MORE_OPTIONS}", ",renderSubmenu:");

function ProfilesIcon({ height = 20, width = 20, className }: IconProps) {
    return (
        <svg viewBox="0 0 24 24" height={height} width={width} className={className} fill="currentColor">
            <path d="M9 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm-7 15c0-3.3 3.1-6 7-6s7 2.7 7 6v1H2Zm14.5-15a3.5 3.5 0 0 1 0 7c-.5 0-1-.1-1.4-.3a5.9 5.9 0 0 0 0-6.4c.4-.2.9-.3 1.4-.3ZM18 20v-1c0-2-.9-3.8-2.4-5.1 3.6.2 6.4 2.5 6.4 5.6V20Z" />
        </svg>
    );
}

async function loadById(id: string) {
    const full = await getProfile(id);
    if (full) await loadProfile(full);
}

/** Saved profiles as a menu: click one to load it. */
function ProfilesSubmenu() {
    const main = listProfiles("main");
    const server = listProfiles("server");
    return (
        <Menu.Menu navId="deltacord-profiles-submenu" onClose={() => { }}>
            {main.map(p => <Menu.MenuItem key={p.id} id={`dp-load-${p.id}`} label={p.label} action={() => void loadById(p.id)} />)}
            {server.length > 0 && (
                <Menu.MenuGroup label="Server profiles">
                    {server.map(p => <Menu.MenuItem key={p.id} id={`dp-load-${p.id}`} label={`${p.label} (${p.guildName ?? "server"})`} action={() => void loadById(p.id)} />)}
                </Menu.MenuGroup>
            )}
            <Menu.MenuSeparator />
            <Menu.MenuItem id="dp-manage" label="Manage profiles..." action={() => openProfiles()} />
        </Menu.Menu>
    );
}

/** Right-clicking yourself: Switch Profile. */
const userMenu: NavContextMenuPatchCallback = (children, { user }: { user?: User; }) => {
    if (!user || user.id !== UserStore.getCurrentUser()?.id) return;
    children.push(
        <Menu.MenuGroup>
            <Menu.MenuItem id="dp-switch-profile" label="Switch Profile">
                {listProfiles().map(p => <Menu.MenuItem key={p.id} id={`dp-ctx-${p.id}`} label={p.kind === "server" ? `${p.label} (${p.guildName ?? "server"})` : p.label} action={() => void loadById(p.id)} />)}
                <Menu.MenuItem id="dp-ctx-manage" label="Manage profiles..." action={() => openProfiles()} />
            </Menu.MenuItem>
        </Menu.MenuGroup>
    );
};

function onKey(e: KeyboardEvent) {
    if (e.ctrlKey && e.altKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        openProfiles();
    }
}

export default definePlugin({
    name: "DeltacordProfiles",
    description: "Save your Discord profile (name, avatar, banner, bio, pronouns, colours, decoration, effect, nameplate, status, server tag) and switch between saved profiles: from the top bar, your account menu, /profile, Ctrl+Alt+P, or inside Discord's own profile settings. Better than on mobile: previews, server profiles on many servers at once, Undo, and a file to move profiles between PC and phone.",
    authors: [Devs.Narehatechi],
    dependencies: ["UserSettingsAPI"],
    managedStyle: style,

    patches: [
        // "Switch Profile" in the account menu, next to your status (the same spots StatusPresets uses).
        {
            find: "#{intl::STATUS_MENU_LABEL}",
            replacement: {
                match: /\}\)\}\),.{0,100}children:\[\i,\i,\i/,
                replace: "$&,$self.renderAccountItem()"
            },
            noWarn: true
        },
        {
            find: "#{intl::MORE_OPTIONS}),...",
            replacement: {
                match: /\i:\(\)=>\i,(?=.*?function (\i).{0,100}renderSubmenu:\i,ref:)/,
                replace: "$&PMenu:()=>$1,"
            },
            noWarn: true
        }
    ],

    renderAccountItem() {
        return (
            <ErrorBoundary noop>
                <AccountMenuItem
                    id="dp-account-switch-profile"
                    action="PRESS_SET_STATUS"
                    onClick={() => openProfiles()}
                    icon={() => <ProfilesIcon height={18} width={18} />}
                    label="Switch Profile"
                    renderSubmenu={ProfilesSubmenu}
                />
            </ErrorBoundary>
        );
    },

    headerBarButton: {
        icon: ProfilesIcon,
        render: () => <HeaderBarButton icon={ProfilesIcon} tooltip="Profiles" onClick={() => openProfiles()} />
    },

    toolboxActions: {
        "Saved profiles": () => openProfiles()
    },

    contextMenus: {
        "user-context": userMenu
    },

    commands: [
        {
            name: "profile",
            description: "Open your saved profiles",
            inputType: ApplicationCommandInputType.BUILT_IN,
            execute() {
                openProfiles();
            }
        },
        {
            name: "profile-load",
            description: "Load one of your saved profiles",
            inputType: ApplicationCommandInputType.BUILT_IN,
            options: [{ name: "name", description: "Which profile (its name)", type: ApplicationCommandOptionType.STRING, required: true }],
            async execute(args, ctx) {
                try {
                    await loadByName(String(findOption(args, "name") ?? ""));
                } catch (err) {
                    sendBotMessage(ctx.channel.id, { content: `Couldn't load that: ${(err as Error)?.message ?? err}` });
                }
            }
        },
        {
            name: "profile-save",
            description: "Save your current profile",
            inputType: ApplicationCommandInputType.BUILT_IN,
            options: [{ name: "name", description: "What to call it", type: ApplicationCommandOptionType.STRING, required: true }],
            async execute(args, ctx) {
                try {
                    await saveNamed(String(findOption(args, "name") ?? ""));
                } catch (err) {
                    sendBotMessage(ctx.channel.id, { content: `Couldn't save: ${(err as Error)?.message ?? err}` });
                }
            }
        },
        {
            name: "profile-list",
            description: "List your saved profiles",
            inputType: ApplicationCommandInputType.BUILT_IN,
            execute(_args, ctx) {
                const all = listProfiles();
                sendBotMessage(ctx.channel.id, {
                    content: all.length
                        ? `**Saved profiles (${all.length})**\n${all.map(p => `• ${p.label}${p.kind === "server" ? ` (server: ${p.guildName})` : ""}`).join("\n")}\nLoad one with /profile-load.`
                        : "No saved profiles yet. Save one with /profile-save."
                });
            }
        }
    ],

    async start() {
        await loadProfiles();
        document.addEventListener("keydown", onKey, true);
        startSettingsPage();
    },

    stop() {
        document.removeEventListener("keydown", onKey, true);
        stopSettingsPage();
    }
});
