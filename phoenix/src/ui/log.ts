/*
 * Deltacord for Phoenix
 * Copyright (c) 2026 Narehatechi and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/* The Deltalogger window: everything logged, searchable, newest first, each in a Deltarune box. */

import type { Entry } from "../logger";

declare const dc: any;

const KINDS: { id: string; label: string; kinds: string[]; }[] = [
    { id: "erased", label: "ERASED", kinds: ["deleted"] },
    { id: "ghost", label: "GHOST PINGS", kinds: ["ghost"] },
    { id: "swept", label: "SWEPT", kinds: ["swept"] },
    { id: "edited", label: "EDITS", kinds: ["edited"] },
    { id: "reaction", label: "REACTIONS", kinds: ["reaction"] },
    { id: "left", label: "LEFT", kinds: ["left"] },
    { id: "profile", label: "NAMES", kinds: ["profile"] }
];

const TITLES: Record<string, string> = {
    deleted: "* This message was erased.",
    ghost: "* A ghost ping was erased.",
    swept: "* This message was swept away.",
    edited: "* This message was changed.",
    reaction: "* A reaction was taken back.",
    left: "* Someone left.",
    profile: "* A name changed."
};

let all: Entry[] = [];
const off = new Set<string>();
let query = "";
let where = "";
let shown = 200;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
};

const style = el("style");
style.textContent = `
.wrap { display: grid; grid-template-rows: auto 1fr auto; height: 100%; gap: 16px; padding: 16px; }
.top { display: flex; flex-direction: column; gap: 12px; }
.top .row { padding: 0; flex-wrap: wrap; }
.list { overflow-y: auto; display: flex; flex-direction: column; gap: 12px; padding-right: 4px; }
.entry { display: grid; grid-template-columns: 32px 1fr; gap: 12px; border: 4px solid #fff; padding: 12px; animation: dc-rise 0.22s var(--dc-ease); }
.entry.ghost { border-color: #ff4040; }
.entry.edited { border-color: #ffff00; }
.entry img.face { width: 32px; height: 32px; image-rendering: auto; }
.entry .head { display: flex; gap: 12px; flex-wrap: wrap; }
.entry .name { color: #fff; }
.entry .where, .entry .when { color: #808080; }
.entry .title { color: #c0c0c0; margin: 8px 0; }
.entry.ghost .title { color: #ff4040; }
.entry .text { white-space: pre-wrap; word-break: break-word; user-select: text; }
.entry .before { color: #808080; white-space: pre-wrap; user-select: text; }
.entry .after { white-space: pre-wrap; user-select: text; margin-top: 8px; }
.pics { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.pics img, .pics video { max-width: 240px; max-height: 180px; border: 2px solid #fff; cursor: zoom-in; image-rendering: auto; }
.pics .gone { color: #808080; border: 2px dashed #808080; padding: 8px; }
.big { max-width: 90vw; max-height: 85vh; image-rendering: auto; border: 4px solid #fff; }
.foot { display: flex; gap: 16px; align-items: center; font-size: 32px; line-height: 32px; padding: 12px 16px; }
.foot .count { flex: 1; }
`;
document.head.append(style);

const wrap = el("div", "wrap");
const top = el("div", "box top");
const list = el("div", "list");
const foot = el("div", "box foot");
wrap.append(top, list, foot);
document.body.append(wrap);

const search = el("input");
search.type = "search";
search.placeholder = "Search what they said, who, or where...";
search.style.flex = "1";
search.addEventListener("input", () => {
    query = search.value.toLowerCase();
    shown = 200;
    drawList();
});
const places = el("select");
places.addEventListener("change", () => {
    where = places.value;
    shown = 200;
    drawList();
});

function drawTop() {
    const row1 = el("div", "row");
    row1.append(el("h1", "", "* Deltalogger"));
    row1.firstElementChild!.setAttribute("style", "margin:0;flex:1");
    const row2 = el("div", "row");
    row2.append(search, places);
    const chips = el("div", "choice");
    for (const k of KINDS) {
        const b = el("button", `btn${off.has(k.id) ? "" : " on"}`, k.label);
        b.addEventListener("click", () => {
            if (off.has(k.id)) off.delete(k.id);
            else off.add(k.id);
            shown = 200;
            drawTop();
            drawList();
        });
        chips.append(b);
    }
    top.replaceChildren(row1, row2, chips);
}

function drawPlaces() {
    const names = [...new Set(all.map(e => e.where).filter(Boolean) as string[])].sort();
    places.replaceChildren(el("option", "", "EVERYWHERE"), ...names.map(n => {
        const o = el("option", "", n);
        o.value = n;
        return o;
    }));
    (places.firstElementChild as HTMLOptionElement).value = "";
    places.value = where;
}

const offKinds = () => new Set(KINDS.filter(k => off.has(k.id)).flatMap(k => k.kinds));

function matches(e: Entry, hidden: Set<string>) {
    if (hidden.has(e.kind)) return false;
    if (where && e.where !== where) return false;
    if (!query) return true;
    return [e.content, e.before, e.after, e.author?.name, e.where, e.emoji].some(x => x?.toLowerCase().includes(query));
}

function when(t: number) {
    const d = new Date(t);
    const today = new Date().toDateString() === d.toDateString();
    return today ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function zoom(src: string, video: boolean) {
    const m = el("div", "modal");
    const big = video ? el("video", "big") : el("img", "big");
    big.src = src;
    if (big instanceof HTMLVideoElement) big.controls = true;
    m.append(big);
    m.addEventListener("click", e => e.target === m && m.remove());
    document.addEventListener("keydown", function esc(e) {
        if (e.key === "Escape") {
            m.remove();
            document.removeEventListener("keydown", esc);
        }
    });
    document.body.append(m);
}

function card(e: Entry) {
    const box = el("div", `entry ${e.kind}`);
    const face = el("img", "face");
    face.src = e.author?.avatar || "https://cdn.discordapp.com/embed/avatars/0.png";
    face.onerror = () => (face.style.visibility = "hidden");
    const body = el("div");
    const head = el("div", "head");
    head.append(el("span", "name", e.author?.name ?? "someone"));
    if (e.where) head.append(el("span", "where", e.where));
    head.append(el("span", "when", when(e.time)));
    body.append(head, el("div", "title", TITLES[e.kind] ?? "*"));
    if (e.kind === "edited") {
        body.append(el("div", "before", e.before || "(nothing)"), el("div", "after", e.after || "(nothing)"));
    } else if (e.kind === "reaction") {
        body.append(el("div", "text", `Took back ${e.emoji ?? "a reaction"}${e.content ? ` on: ${e.content}` : ""}`));
    } else if (e.kind === "profile") {
        body.append(el("div", "text", `${e.before} → ${e.after}`));
    } else if (e.content) {
        body.append(el("div", "text", e.content));
    }
    if (e.attachments?.length) {
        const pics = el("div", "pics");
        for (const a of e.attachments) {
            if (!a.kept) {
                pics.append(el("div", "gone", `${a.filename} (not kept)`));
                continue;
            }
            const video = /^video\//.test(a.type ?? "");
            const p = video ? el("video") : el("img");
            p.title = a.filename;
            void dc.picture(a.id).then((src: string) => {
                if (src) p.src = src;
                else p.replaceWith(el("div", "gone", `${a.filename} (gone)`));
            });
            p.addEventListener("click", () => p.src && zoom(p.src, video));
            pics.append(p);
        }
        body.append(pics);
    }
    box.append(face, body);
    return box;
}

function drawList() {
    const hidden = offKinds();
    const fit = all.filter(e => matches(e, hidden));
    const items = fit.slice(-shown).reverse();
    list.replaceChildren(...items.map(card));
    if (!items.length) list.append(el("p", "", all.length ? "* Nothing matches." : "* Nothing logged yet. It fills up as Phoenix gets messages through Deltacord."));
    const count = el("div", "count", `${fit.length} OF ${all.length}`);
    const more = el("button", "btn big", "SHOW MORE");
    more.addEventListener("click", () => {
        shown += 200;
        drawList();
    });
    const clear = el("button", "btn big danger", "CLEAR");
    clear.addEventListener("click", async () => {
        if (!confirm("Clear the whole log? Erased pictures go too.")) return;
        await dc.clear();
        all = [];
        drawPlaces();
        drawList();
    });
    foot.replaceChildren(count, ...(fit.length > shown ? [more] : []), clear);
}

void (async () => {
    all = await dc.entries();
    drawTop();
    drawPlaces();
    drawList();
    dc.onEntry((e: Entry) => {
        all.push(e);
        if (e.where && ![...places.options].some(o => o.value === e.where)) drawPlaces();
        if (!matches(e, offKinds())) return drawList();
        const empty = list.querySelector("p");
        if (empty) empty.remove();
        list.prepend(card(e));
        foot.querySelector(".count")!.textContent = `${all.filter(x => matches(x, offKinds())).length} OF ${all.length}`;
    });
})();
