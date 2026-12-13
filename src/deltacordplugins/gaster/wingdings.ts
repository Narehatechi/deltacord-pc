/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Gaster's writing in Undertale is the Wingdings font: every letter is always the same picture
 * (A is ✌, B is 👌, C is 👍...). These are the Unicode versions of those pictures, so they show up for
 * everyone, with or without the font.
 *
 * Writing uses the capital-letter pictures for every letter, like Gaster's lines in the game. Reading
 * understands the whole font (lowercase pictures, numbers and punctuation too), so messages from other
 * Wingdings translators read fine as well.
 */

const UPPER = ["✌", "👌", "👍", "👎", "☜", "☞", "☝", "☟", "✋", "☺", "😐", "☹", "💣", "☠", "🏳", "🏱", "✈", "☼", "💧", "❄", "🕆", "✞", "🕈", "✠", "✡", "☪"];
const LOWER = ["♋", "♌", "♍", "♎", "♏", "♐", "♑", "♒", "♓", "🙰", "🙵", "●", "🔾", "■", "□", "🞐", "❑", "❒", "⬧", "⧫", "◆", "❖", "⬥", "⌧", "⍓", "⌘"];
const DIGITS = ["📁", "📂", "📄", "🗏", "🗐", "🗄", "⌛", "🖮", "🖰", "🖲"];
const PUNCTUATION: Record<string, string> = {
    "!": "🖉", "\"": "✂", "#": "✁", "$": "👓", "%": "🕭", "&": "🕮", "'": "🕯", "(": "🕿", ")": "✆", "*": "🖂", "+": "🖃",
    ",": "📪", "-": "📫", ".": "📬", "/": "📭", ":": "🖳", ";": "🖴", "<": "🖫", "=": "🖬", ">": "✇", "?": "✍", "@": "🖎",
    "[": "☯", "\\": "ॐ", "]": "☸", "^": "♈", "_": "♉", "`": "♊", "{": "❀", "|": "✿", "}": "❝", "~": "❞"
};

const A = "A".charCodeAt(0);
const a = "a".charCodeAt(0);

const toPicture = new Map<string, string>();
const toLetter = new Map<string, string>();
UPPER.forEach((p, i) => {
    toPicture.set(String.fromCharCode(A + i), p);
    toPicture.set(String.fromCharCode(a + i), p);
    toLetter.set(p, String.fromCharCode(A + i));
});
LOWER.forEach((p, i) => toLetter.set(p, String.fromCharCode(a + i)));
DIGITS.forEach((p, i) => {
    toPicture.set(String(i), p);
    toLetter.set(p, String(i));
});
for (const [c, p] of Object.entries(PUNCTUATION)) toLetter.set(p, c);
// Some apps write the white flag as an older, similar symbol.
toLetter.set("⚐", "O");

/** Mentions, channels, custom emoji, links and code stay as they are, or they'd stop working. */
const KEEP = /(<a?:\w+:\d+>|<[@#][!&]?\d+>|<\/[\w -]+:\d+>|<t:\d+(?::\w)?>|https?:\/\/\S+|```[\s\S]*?```|`[^`]*`)/;

/** Text, written in Gaster's hand symbols. Punctuation and spaces stay readable. */
export function toGaster(text: string, punctuation = false) {
    return text.split(KEEP).map((part, i) => {
        if (i % 2 === 1) return part;
        let out = "";
        for (const ch of part) out += toPicture.get(ch) ?? (punctuation ? PUNCTUATION[ch] ?? ch : ch);
        return out;
    }).join("");
}

/** Strips the invisible marks that pick emoji or text style, so either style reads. */
const clean = (s: string) => s.replace(/[\uFE0E\uFE0F]/g, "");

/** Gaster's symbols, back to letters. */
export function fromGaster(text: string) {
    let out = "";
    for (const ch of clean(text)) out += toLetter.get(ch) ?? ch;
    return out;
}

/**
 * Whether a message is written in Gaster's symbols: mostly symbols, several different ones, and spelling
 * out at least one letter (so a row of 👍 alone isn't "translated").
 */
export function looksLikeGaster(text: string) {
    const chars = [...clean(text).replace(/<[^>]+>|https?:\/\/\S+/g, "")].filter(c => c.trim());
    const symbols = chars.filter(c => toLetter.has(c));
    if (symbols.length < 3 || new Set(symbols).size < 2) return false;
    const letters = symbols.filter(c => /[a-z]/i.test(toLetter.get(c) ?? ""));
    return letters.length >= 2 && symbols.length / chars.length >= 0.6;
}
