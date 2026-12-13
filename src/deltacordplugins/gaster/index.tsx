/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Gaster's hand symbols as a language: write in them, and read them back as letters.
 *
 * - The hand button by the chat box (or Ctrl+Alt+G) turns Gaster mode on: what you send is written in
 *   symbols. Mentions, links, custom emoji and code stay as they are.
 * - /gaster sends one message in symbols; /ungaster translates some symbols for you alone.
 * - Messages written in symbols get the translation underneath (or on the hand button when you hover).
 */

import { ChatBarButton, ChatBarButtonFactory } from "@api/ChatButtons";
import { ApplicationCommandInputType, ApplicationCommandOptionType, findOption, sendBotMessage } from "@api/Commands";
import { Devs } from "@utils/constants";
import definePlugin, { IconComponent } from "@utils/types";
import { Message } from "@vencord/discord-types";
import { useEffect, useState } from "@webpack/common";

import { toast } from "../deltalogger/ui";
import { settings } from "./settings";
import style from "./style.css?managed";
import { fromGaster, looksLikeGaster, toGaster } from "./wingdings";

/** A hand pointing up, like ☝. */
const HandIcon: IconComponent = ({ height = 20, width = 20, className }) => (
    <svg viewBox="0 0 24 24" height={height} width={width} className={className} fill="currentColor">
        <path d="M9 2a1.6 1.6 0 0 1 1.6 1.6V11h.6V9.6a1.6 1.6 0 0 1 3.2 0V11h.5v-.6a1.6 1.6 0 0 1 3.2 0v1.1a1.6 1.6 0 0 1 3.1.5V16a6 6 0 0 1-6 6h-1.6a6 6 0 0 1-5.2-3l-2.9-4.9a1.6 1.6 0 0 1 2.6-1.9l1.3 1.6V3.6A1.6 1.6 0 0 1 9 2Z" />
    </svg>
);

/** Messages whose translation you asked to see (when translations aren't shown on their own). */
const shown = new Set<string>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach(fn => fn());

function show(id: string) {
    shown.add(id);
    changed();
}

function hide(id: string) {
    shown.delete(id);
    changed();
}

function Translation({ message }: { message: Message; }) {
    const { autoTranslate } = settings.use(["autoTranslate"]);
    const [, redraw] = useState(0);
    useEffect(() => {
        const fn = () => redraw(n => n + 1);
        listeners.add(fn);
        return () => void listeners.delete(fn);
    }, []);

    const content = message.content ?? "";
    if (!looksLikeGaster(content)) return null;
    if (!autoTranslate && !shown.has(message.id)) return null;
    return (
        <div className="dc-gaster-line">
            <HandIcon width={14} height={14} className="dc-gaster-icon" />
            <span className="dc-gaster-text">{fromGaster(content)}</span>
            {!autoTranslate && <button type="button" className="dc-gaster-hide" onClick={() => hide(message.id)}>hide</button>}
        </div>
    );
}

function toggleWriting() {
    settings.store.writing = !settings.store.writing;
    toast(settings.store.writing ? "* Gaster mode on. What you send is written in hand symbols." : "* Gaster mode off.");
}

const GasterButton: ChatBarButtonFactory = ({ isMainChat }) => {
    const { writing } = settings.use(["writing"]);
    if (!isMainChat) return null;
    return (
        <ChatBarButton tooltip={writing ? "Gaster mode is on (click to turn off)" : "Gaster mode: write in hand symbols"} onClick={toggleWriting}>
            <HandIcon className={writing ? "dc-gaster-on" : undefined} />
        </ChatBarButton>
    );
};

function onKey(e: KeyboardEvent) {
    if (e.ctrlKey && e.altKey && e.key.toLowerCase() === "g") {
        e.preventDefault();
        toggleWriting();
    }
}

export default definePlugin({
    name: "Gaster",
    description: "Gaster's hand symbols as a language. Turn on Gaster mode (the hand by the chat box, or Ctrl+Alt+G) and what you send is written in symbols; messages in symbols are translated underneath. Also /gaster and /ungaster.",
    authors: [Devs.Narehatechi],
    enabledByDefault: true,
    dependencies: ["ChatInputButtonAPI", "MessageAccessoriesAPI", "MessagePopoverAPI"],
    settings,
    managedStyle: style,

    chatBarButton: {
        icon: HandIcon,
        render: GasterButton
    },

    renderMessageAccessory: props => props.isMessageSnapshot ? null : <Translation message={props.message} />,

    messagePopoverButton: {
        icon: HandIcon,
        render(message: Message) {
            if (settings.store.autoTranslate || !looksLikeGaster(message.content ?? "")) return null;
            return {
                label: "Translate Gaster",
                icon: HandIcon,
                onClick: () => show(message.id)
            };
        }
    },

    onBeforeMessageSend(_, message) {
        if (!settings.store.writing || !message.content) return;
        message.content = toGaster(message.content, settings.store.punctuation);
    },

    commands: [
        {
            name: "gaster",
            description: "Send a message in Gaster's hand symbols",
            inputType: ApplicationCommandInputType.BUILT_IN,
            options: [{ name: "text", description: "What to say", type: ApplicationCommandOptionType.STRING, required: true }],
            execute(args) {
                return { content: toGaster(String(findOption(args, "text") ?? ""), settings.store.punctuation) };
            }
        },
        {
            name: "ungaster",
            description: "Translate Gaster's hand symbols into letters (only you see it)",
            inputType: ApplicationCommandInputType.BUILT_IN,
            options: [{ name: "symbols", description: "The symbols to read", type: ApplicationCommandOptionType.STRING, required: true }],
            execute(args, ctx) {
                sendBotMessage(ctx.channel.id, { content: `✋ ${fromGaster(String(findOption(args, "symbols") ?? ""))}` });
            }
        }
    ],

    start() {
        document.addEventListener("keydown", onKey, true);
    },
    stop() {
        document.removeEventListener("keydown", onKey, true);
    }
});
