/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * KEYWORDS: words you write in capitals, or that are on your list, are sent in a little box (as `CODE`),
 * like a Deltarune keyword. "I am sorry" goes out as "I am `SORRY`".
 */

import { ChatBarButton, ChatBarButtonFactory } from "@api/ChatButtons";
import { ApplicationCommandInputType, ApplicationCommandOptionType, findOption, sendBotMessage } from "@api/Commands";
import { Devs } from "@utils/constants";
import definePlugin, { IconComponent } from "@utils/types";

import { toast } from "../deltalogger/ui";
import { box, parseList } from "./box";
import { settings } from "./settings";
import style from "./style.css?managed";

/** A word in a box. */
const KeywordIcon: IconComponent = ({ height = 20, width = 20, className }) => (
    <svg viewBox="0 0 24 24" height={height} width={width} className={className} fill="currentColor">
        <path d="M2 6h20v12H2Zm2 2v8h16V8Z" />
        <path d="M6 10h2v1.6L9.6 10H12l-2.3 2 2.3 2H9.6L8 12.4V14H6Zm7 0h5v1.4h-3.2v.6H18v1.4h-3.2v.6H18V14h-5Z" />
    </svg>
);

const list = () => parseList(settings.store.words);

function saveList(words: string[]) {
    settings.store.words = words.join(", ");
}

function toggle() {
    settings.store.on = !settings.store.on;
    toast(settings.store.on ? "* KEYWORDS on." : "* Keywords off.");
}

const KeywordButton: ChatBarButtonFactory = ({ isMainChat }) => {
    const { on } = settings.use(["on"]);
    if (!isMainChat) return null;
    return (
        <ChatBarButton tooltip={on ? "KEYWORDS are on (click to turn off)" : "Keywords are off (click to turn on)"} onClick={toggle}>
            <KeywordIcon className={on ? "dc-keywords-on" : "dc-keywords-off"} />
        </ChatBarButton>
    );
};

function onKey(e: KeyboardEvent) {
    if (e.ctrlKey && e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        toggle();
    }
}

export default definePlugin({
    name: "Keywords",
    description: "Box KEYWORDS like in Deltarune: words you write in capitals, or that are on your list, are sent in a little box. \"I am sorry\" goes out as \"I am [SORRY]\". Toggle with the box button by the chat box or Ctrl+Alt+K; /keyword, /unkeyword and /keywords edit your list.",
    authors: [Devs.Narehatechi],
    enabledByDefault: true,
    dependencies: ["ChatInputButtonAPI"],
    settings,
    managedStyle: style,

    chatBarButton: {
        icon: KeywordIcon,
        render: KeywordButton
    },

    onBeforeMessageSend(_, message) {
        const s = settings.store;
        if (!s.on || !message.content) return;
        message.content = box(message.content, { words: list(), caps: s.caps, ignore: parseList(s.ignore) });
    },

    commands: [
        {
            name: "keyword",
            description: "Always box a word (or phrase) you send",
            inputType: ApplicationCommandInputType.BUILT_IN,
            options: [{ name: "word", description: "The word or phrase", type: ApplicationCommandOptionType.STRING, required: true }],
            execute(args, ctx) {
                const word = parseList(String(findOption(args, "word") ?? ""))[0];
                if (!word) return;
                saveList([...new Set([...list(), word])]);
                sendBotMessage(ctx.channel.id, { content: `* \`${word.toUpperCase()}\` is a keyword now.` });
            }
        },
        {
            name: "unkeyword",
            description: "Stop always boxing a word",
            inputType: ApplicationCommandInputType.BUILT_IN,
            options: [{ name: "word", description: "The word or phrase", type: ApplicationCommandOptionType.STRING, required: true }],
            execute(args, ctx) {
                const word = parseList(String(findOption(args, "word") ?? ""))[0];
                const before = list();
                saveList(before.filter(w => w !== word));
                sendBotMessage(ctx.channel.id, {
                    content: before.includes(word ?? "") ? `* ${word} isn't a keyword anymore.` : `* ${word} wasn't on your list.`
                });
            }
        },
        {
            name: "keywords",
            description: "List your keywords",
            inputType: ApplicationCommandInputType.BUILT_IN,
            execute(_, ctx) {
                const words = list();
                const caps = settings.store.caps ? " Anything you write in CAPITALS is boxed too." : "";
                sendBotMessage(ctx.channel.id, {
                    content: words.length
                        ? `* Your keywords: ${words.map(w => `\`${w.toUpperCase()}\``).join(" ")}.${caps}`
                        : `* No keywords on your list. Add one with /keyword.${caps}`
                });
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
