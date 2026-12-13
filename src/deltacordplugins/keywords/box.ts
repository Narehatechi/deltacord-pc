/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Boxing KEYWORDS: a word in a message becomes `KEYWORD` (Discord shows it in a little box), in capitals.
 * A word gets boxed when you write it in capitals yourself, or when it's on your list of keywords.
 * Mentions, links, emoji and anything already in code stay as they are.
 */

/** Things never to touch. */
const KEEP = /(```[\s\S]*?```|`[^`\n]*`|<a?:\w+:\d+>|<[@#][!&]?\d+>|<\/[\w -]+:\d+>|<t:\d+(?::\w)?>|https?:\/\/\S+|:\w+:|@everyone|@here)/;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The list as typed in settings ("friend, sorry, big shot") as clean words. */
export function parseList(list: string) {
    return [...new Set(list.split(/[,\n]/).map(w => w.trim().replace(/\s+/g, " ").toLowerCase()).filter(Boolean))];
}

export interface BoxOptions {
    /** Words and phrases always boxed. */
    words: string[];
    /** Also box any word you write in capitals (2 letters or more). */
    caps: boolean;
    /** Capital words that are never boxed (LOL, OMG...). */
    ignore: string[];
}

/** Runs [fn] on the parts of [text] that aren't kept as they are. */
const outside = (text: string, fn: (part: string) => string) => text.split(KEEP).map((part, i) => i % 2 ? part : fn(part)).join("");

const boxed = (match: string) => `\`${match.toUpperCase().replace(/\s+/g, " ")}\``;

export function box(text: string, { words, caps, ignore }: BoxOptions) {
    let out = text;
    if (words.length) {
        // Longest first, so "big shot" wins over "big". Any case counts.
        const listed = [...words].sort((x, y) => y.length - x.length).map(w => escape(w).replace(/ /g, "\\s+"));
        const find = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${listed.join("|")})(?![\\p{L}\\p{N}_])`, "giu");
        out = outside(out, part => part.replace(find, boxed));
    }
    if (caps) {
        // Capitals: "SORRY", "BIG SHOT", "DON'T" (capital words in a row make one box). Not "I" or "A".
        const find = /(?<![\p{L}\p{N}_])\p{Lu}[\p{Lu}\p{N}']*\p{Lu}(?:\s+\p{Lu}[\p{Lu}\p{N}']*\p{Lu})*(?![\p{L}\p{N}_])/gu;
        const skip = new Set(ignore.map(w => w.toUpperCase()));
        // Ignored words stay plain; the capital words around them are boxed in runs.
        const run = (m: string) => {
            const pieces: string[] = [];
            let group: string[] = [];
            const flush = () => {
                if (group.length) pieces.push(boxed(group.join(" ")));
                group = [];
            };
            for (const w of m.split(/\s+/)) {
                if (skip.has(w.toUpperCase())) {
                    flush();
                    pieces.push(w);
                } else {
                    group.push(w);
                }
            }
            flush();
            return pieces.join(" ");
        };
        out = outside(out, part => part.replace(find, run));
    }
    return out;
}
