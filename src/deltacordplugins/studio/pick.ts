/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Turning "the thing you clicked" into a way to find it again, every time Discord draws it.
 *
 * Discord's class names end in a code that changes with Discord's updates ("sidebar_c48ade"), so only
 * the readable start is used ([class*="sidebar_"]), along with names screen readers use (aria-label,
 * role) and Discord's own list ids. When that matches more than the one thing, the parents are added
 * until it's specific, unless you asked for "everything like this".
 */

const HASHED = /^([a-zA-Z][a-zA-Z0-9]*(?:[-][a-zA-Z0-9]+)*)_[a-zA-Z0-9]{4,8}$/;
const OURS = /^(dc-|ds-|jb-|dl-|ph-|ov-)/;

/** The readable parts of an element's class names. */
function prefixes(el: Element) {
    const out: string[] = [];
    for (const c of el.classList) {
        const m = HASHED.exec(c);
        if (m && !/^(theme|focus|hover|selected|active|clickable|wrapper|container|inner|base)$/i.test(m[1]) && out.length < 2) out.push(m[1]);
    }
    // When the only names are generic, one of them will do.
    if (!out.length) for (const c of el.classList) {
        const m = HASHED.exec(c);
        if (m) {
            out.push(m[1]);
            break;
        }
    }
    return out;
}

const attr = (name: string, value: string) => `[${name}="${CSS.escape(value)}"]`;

/** One element's own part of a selector. */
function own(el: Element, specific: boolean) {
    let s = el.tagName.toLowerCase();
    if (s === "div" || s === "span") s = "";
    for (const p of prefixes(el)) s += `[class*="${CSS.escape(p)}_"]`;
    const list = el.getAttribute("data-list-id");
    if (list) s += attr("data-list-id", list);
    const role = el.getAttribute("role");
    if (role && /^(navigation|main|complementary|banner|toolbar|list|tree|tablist|group|region|dialog)$/.test(role)) s += attr("role", role);
    const label = el.getAttribute("aria-label");
    // Names (a server, a channel, a person) only when it's about that one thing.
    if (label && label.length <= 40 && (specific || !/\d{3,}|\(|@/.test(label))) s += attr("aria-label", label);
    if (el.id && !/\d{3,}/.test(el.id) && !OURS.test(el.id)) s += `#${CSS.escape(el.id)}`;
    return s;
}

const count = (sel: string) => {
    try {
        return document.querySelectorAll(sel).length;
    } catch {
        return Infinity;
    }
};

/** Elements that are worth picking: not Deltacord Studio's own, not tiny wrappers. */
export function pickable(el: Element | null): HTMLElement | undefined {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
        if (!(n instanceof HTMLElement)) continue;
        if (n.closest(".ds-ui")) return undefined;
        const r = n.getBoundingClientRect();
        if (r.width >= 8 && r.height >= 8 && (n.classList.length || n.getAttribute("aria-label") || n.tagName !== "DIV")) return n;
    }
    return undefined;
}

/**
 * A selector for [el]: just that one (specific), or everything drawn the same way (like this).
 * Returns how many things it matches too.
 */
export function selectorFor(el: HTMLElement, likeThis: boolean) {
    let base = own(el, !likeThis);
    if (!base) base = el.tagName.toLowerCase();
    let sel = base;
    if (!likeThis) {
        // Add parents (their readable names) until it's the only one.
        let parent = el.parentElement;
        let chain = base;
        for (let depth = 0; depth < 6 && parent && parent !== document.body && count(chain) > 1; depth++, parent = parent.parentElement) {
            const p = own(parent, true);
            if (p) chain = `${p} ${chain}`;
        }
        sel = chain;
    }
    return { selector: sel, matches: count(sel) };
}

/** What to call it in the editor. */
export function nameFor(el: HTMLElement) {
    const label = el.getAttribute("aria-label");
    const known: [RegExp, string][] = [
        [/guildsnav|guilds/i, "Server list"],
        [/^sidebar$|channels?list|privateChannels/i, "Channel list"],
        [/^members|membersWrap|memberList/i, "Member list"],
        [/^chat$|chatContent/i, "Chat"],
        [/^messagesWrapper|scrollerInner/i, "Messages"],
        [/^channelTextArea|textArea/i, "Message box"],
        [/^panels$|^container$/i, "Your panel"],
        [/^title$|^titleBar|^toolbar|^upperContainer/i, "Top bar"],
        [/^message$|^messageListItem/i, "A message"],
        [/^avatar/i, "Avatar"],
        [/^username|^name/i, "Name"],
        [/^button|^clickable/i, "Button"],
        [/^icon/i, "Icon"]
    ];
    const list = el.getAttribute("data-list-id");
    if (list && /guildsnav/i.test(list)) return "Server list";
    for (const p of prefixes(el)) for (const [re, name] of known) if (re.test(p)) return label && name !== "Server list" ? `${name}: ${label}` : name;
    if (label) return label.slice(0, 40);
    const p = prefixes(el)[0];
    return p ? p.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, c => c.toUpperCase()) : el.tagName.toLowerCase();
}
