/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * A deleted message's text, drawn the way Discord would: mentions as names, custom emoji as pictures,
 * links, timestamps, and Discord's markdown (bold, italics, underline, strikethrough, spoilers, code,
 * quotes, headings). Built from plain DOM nodes, never HTML strings, so a message can't inject anything.
 */

import { ChannelStore, GuildStore, UserStore } from "@webpack/common";

type Rule = { re: RegExp; make(m: RegExpExecArray, inner: (s: string) => Node[]): Node; };

const el = (tag: string, cls?: string, children: (Node | string)[] = []) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    n.append(...children);
    return n;
};

function userName(id: string) {
    const u = UserStore.getUser(id) as any;
    return u ? (u.globalName || u.username) : "unknown user";
}

function roleName(id: string, guildId?: string) {
    const guild = guildId ? GuildStore.getGuild(guildId) as any : undefined;
    const role = guild?.roles?.[id] ?? (GuildStore as any).getRole?.(guildId, id);
    return role?.name ?? "role";
}

function stamp(seconds: number, style: string) {
    const d = new Date(seconds * 1000);
    switch (style) {
        case "t": return d.toLocaleTimeString([], { timeStyle: "short" });
        case "T": return d.toLocaleTimeString();
        case "d": return d.toLocaleDateString();
        case "D": return d.toLocaleDateString([], { dateStyle: "long" });
        case "R": {
            const diff = (d.getTime() - Date.now()) / 1000;
            const units: [Intl.RelativeTimeFormatUnit, number][] = [["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60], ["second", 1]];
            const [unit, size] = units.find(([, s]) => Math.abs(diff) >= s) ?? ["second", 1];
            return new Intl.RelativeTimeFormat([], { numeric: "auto" }).format(Math.round(diff / size), unit);
        }
        case "F": return d.toLocaleString([], { dateStyle: "full", timeStyle: "short" });
        default: return d.toLocaleString([], { dateStyle: "long", timeStyle: "short" });
    }
}

export function formatMessage(text: string, guildId?: string): Node[] {
    const rules: Rule[] = [
        { re: /^```(?:[a-z0-9+-]*\n)?([\s\S]*?)```/i, make: m => el("pre", "dc-fmt-block", [el("code", "", [m[1]])]) },
        { re: /^`([^`]+)`/, make: m => el("code", "dc-fmt-code", [m[1]]) },
        { re: /^\|\|([\s\S]+?)\|\|/, make: (m, inner) => {
            const s = el("span", "dc-fmt-spoiler", inner(m[1]));
            s.title = "Spoiler: click to show";
            s.addEventListener("click", () => s.classList.add("dc-fmt-spoiler-open"), { once: true });
            return s;
        } },
        { re: /^\*\*([\s\S]+?)\*\*(?!\*)/, make: (m, inner) => el("strong", "", inner(m[1])) },
        { re: /^__([\s\S]+?)__(?!_)/, make: (m, inner) => el("u", "", inner(m[1])) },
        { re: /^\*([^*\n]+?)\*(?!\*)/, make: (m, inner) => el("em", "", inner(m[1])) },
        { re: /^_([^_\n]+?)_(?!_)\b/, make: (m, inner) => el("em", "", inner(m[1])) },
        { re: /^~~([\s\S]+?)~~/, make: (m, inner) => el("s", "", inner(m[1])) },
        { re: /^<(a?):(\w+):(\d+)>/, make: m => {
            const img = document.createElement("img");
            img.className = "dc-fmt-emoji";
            img.alt = `:${m[2]}:`;
            img.title = `:${m[2]}:`;
            img.src = `https://cdn.discordapp.com/emojis/${m[3]}.${m[1] ? "gif" : "webp"}?size=48`;
            return img;
        } },
        { re: /^<@!?(\d+)>/, make: m => el("span", "dc-fmt-mention", [`@${userName(m[1])}`]) },
        { re: /^<@&(\d+)>/, make: m => el("span", "dc-fmt-mention", [`@${roleName(m[1], guildId)}`]) },
        { re: /^<#(\d+)>/, make: m => el("span", "dc-fmt-mention", [`#${(ChannelStore.getChannel(m[1]) as any)?.name ?? "channel"}`]) },
        { re: /^@(everyone|here)\b/, make: m => el("span", "dc-fmt-mention", [`@${m[1]}`]) },
        { re: /^<t:(-?\d+)(?::([tTdDfFR]))?>/, make: m => el("span", "dc-fmt-time", [stamp(Number(m[1]), m[2] ?? "f")]) },
        { re: /^<?(https?:\/\/[^\s<>]+[^\s<>.,:;"')\]!?])>?/, make: m => {
            const a = document.createElement("a");
            a.className = "dc-fmt-link";
            a.textContent = m[1];
            a.href = m[1];
            a.addEventListener("click", e => {
                e.preventDefault();
                VencordNative.native.openExternal(m[1]);
            });
            return a;
        } }
    ];

    const inline = (s: string): Node[] => {
        const out: Node[] = [];
        let plain = "";
        const flush = () => {
            if (plain) out.push(document.createTextNode(plain));
            plain = "";
        };
        let i = 0;
        outer: while (i < s.length) {
            const rest = s.slice(i);
            for (const r of rules) {
                const m = r.re.exec(rest);
                if (m) {
                    flush();
                    out.push(r.make(m, inline));
                    i += m[0].length;
                    continue outer;
                }
            }
            plain += s[i++];
        }
        flush();
        return out;
    };

    // Line-level: quotes, headings and small text, then inline markdown inside each.
    const nodes: Node[] = [];
    const lines = text.split("\n");
    for (let n = 0; n < lines.length; n++) {
        const line = lines[n];
        // A code block keeps its lines together.
        if (line.trimStart().startsWith("```")) {
            let block = line;
            while (!/```[\s\S]*```/.test(block) && n + 1 < lines.length) block += "\n" + lines[++n];
            nodes.push(...inline(block));
        } else {
            const quote = /^>>? (.*)$/.exec(line);
            const heading = /^(#{1,3}) (.+)$/.exec(line);
            const small = /^-# (.+)$/.exec(line);
            if (quote) nodes.push(el("div", "dc-fmt-quote", inline(quote[1])));
            else if (heading) nodes.push(el("div", `dc-fmt-h${heading[1].length}`, inline(heading[2])));
            else if (small) nodes.push(el("div", "dc-fmt-small", inline(small[1])));
            else nodes.push(...inline(line));
        }
        if (n < lines.length - 1 && !(nodes[nodes.length - 1] instanceof HTMLDivElement)) nodes.push(document.createElement("br"));
    }
    return nodes;
}
