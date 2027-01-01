/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Edit mode (Ctrl+Alt+E): Discord stops reacting to clicks, and whatever is under the mouse gets a
 * yellow outline. Click to pick it; drag the frame to move it, drag its yellow corner or edges to
 * resize it; the Deltarune panel changes everything else (colors, picture, border, corners, font,
 * size, see-through, hiding, order). Right-click picks the part around it. Esc lets go; Esc again
 * (or DONE) leaves edit mode. Ctrl+Z / Ctrl+Y undo and redo, Delete hides, arrow keys nudge.
 */

import { DETERMINATION } from "../deltacordTheme/font";
import * as model from "./model";
import { nameFor, pickable, selectorFor } from "./pick";

type Child = Node | string | number | false | null | undefined;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, any> | null, ...children: Child[]) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props ?? {})) {
        if (v == null || v === false) continue;
        if (k === "class") el.className = v;
        else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
        else if (k in el && typeof v !== "string") (el as any)[k] = v;
        else el.setAttribute(k, v === true ? "" : String(v));
    }
    // Nothing for empty values (a `cond && thing` that was false, 0 or undefined).
    for (const c of children) if (c != null && c !== false && c !== 0) el.append(typeof c === "number" ? String(c) : c);
    return el;
}

const FONTS: { label: string; value: string; }[] = [
    { label: "Discord's", value: "" },
    { label: "Determination Mono", value: DETERMINATION },
    { label: "Comic Sans", value: "\"Comic Sans MS\", cursive" },
    { label: "Consolas", value: "Consolas, monospace" },
    { label: "Georgia", value: "Georgia, serif" },
    { label: "Segoe UI", value: "\"Segoe UI\", sans-serif" },
    { label: "Times New Roman", value: "\"Times New Roman\", serif" },
    { label: "Verdana", value: "Verdana, sans-serif" },
    { label: "Impact", value: "Impact, sans-serif" },
    { label: "Courier New", value: "\"Courier New\", monospace" }
];

let editing = false;
let root: HTMLElement | undefined;
let hoverBox: HTMLElement | undefined;
let frame: HTMLElement | undefined;
let panel: HTMLElement | undefined;
let body: HTMLElement | undefined;
let hint: HTMLElement | undefined;
let loop = 0;
let tab: "this" | "everywhere" | "layouts" = "this";
let unsub: (() => void) | undefined;

interface Picked { el: HTMLElement; selector: string; name: string; likeThis: boolean; matches: number; }
let picked: Picked | undefined;
let onModeChange: ((on: boolean) => void) | undefined;

export const isEditing = () => editing;
export const setModeListener = (fn: (on: boolean) => void) => void (onModeChange = fn);

const rule = () => picked ? model.current().rules.find(r => r.selector === picked!.selector) : undefined;

function say(text: string) {
    if (!hint) return;
    hint.textContent = text;
    hint.classList.remove("ds-hint-show");
    void hint.offsetWidth;
    hint.classList.add("ds-hint-show");
}

// ---- Picking ----

function pick(el: HTMLElement, likeThis = false) {
    const { selector, matches } = selectorFor(el, likeThis);
    picked = { el, selector, name: nameFor(el), likeThis, matches };
    tab = "this";
    draw();
}

/** The picked part, found again if Discord redrew it. */
function target() {
    if (!picked) return undefined;
    if (!picked.el.isConnected) {
        const again = document.querySelector<HTMLElement>(picked.selector);
        if (again) picked.el = again;
    }
    return picked.el.isConnected ? picked.el : undefined;
}

function place(box: HTMLElement, r: DOMRect) {
    box.style.left = `${Math.round(r.left)}px`;
    box.style.top = `${Math.round(r.top)}px`;
    box.style.width = `${Math.round(r.width)}px`;
    box.style.height = `${Math.round(r.height)}px`;
}

function follow() {
    if (!editing) return;
    const t = target();
    if (frame) {
        if (t) {
            frame.style.display = "";
            const r = t.getBoundingClientRect();
            place(frame, r);
            // At the very top, the grip goes inside, where it can be reached.
            frame.classList.toggle("ds-frame-top", r.top < 24);
        } else frame.style.display = "none";
    }
    loop = requestAnimationFrame(follow);
}

// ---- Dragging and resizing ----

function startDrag(e: PointerEvent, how: "move" | "e" | "s" | "se") {
    const t = target();
    if (!t || !picked) return;
    e.preventDefault();
    e.stopPropagation();
    const r = rule() ?? { selector: picked.selector, name: picked.name };
    const rect = t.getBoundingClientRect();
    const base = { x: r.x ?? 0, y: r.y ?? 0, w: r.width ?? Math.round(rect.width), h: r.height ?? Math.round(rect.height) };
    const sx = e.clientX;
    const sy = e.clientY;
    const p = picked;
    model.beginLive();
    const move = (ev: PointerEvent) => {
        const dx = Math.round(ev.clientX - sx);
        const dy = Math.round(ev.clientY - sy);
        // Shift: in steps of 8, to line things up.
        const snap = (n: number) => (ev.shiftKey ? Math.round(n / 8) * 8 : n);
        if (how === "move") model.change(p.selector, p.name, { x: snap(base.x + dx), y: snap(base.y + dy) }, true);
        else model.change(p.selector, p.name, {
            ...(how !== "s" ? { width: Math.max(16, snap(base.w + dx)) } : {}),
            ...(how !== "e" ? { height: Math.max(16, snap(base.h + dy)) } : {})
        }, true);
    };
    const up = () => {
        window.removeEventListener("pointermove", move, true);
        window.removeEventListener("pointerup", up, true);
        draw();
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
}

// ---- The panel ----

function row(label: string, ...controls: Child[]) {
    return h("div", { class: "ds-row" }, h("span", { class: "ds-label" }, label), h("span", { class: "ds-controls" }, ...controls));
}

function btn(label: string, go: () => void, cls = "") {
    return h("button", { class: `ds-btn ${cls}`, type: "button", onclick: (e: Event) => { e.stopPropagation(); go(); } }, label);
}

function toggle(on: boolean, go: (v: boolean) => void) {
    return h("button", { class: `ds-toggle${on ? " ds-on" : ""}`, type: "button", onclick: () => go(!on) }, on ? "ON" : "OFF");
}

function color(value: string | undefined, go: (v: string | undefined) => void) {
    const input = h("input", { class: "ds-color", type: "color", value: value && /^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff" });
    input.addEventListener("pointerdown", () => model.beginLive());
    input.addEventListener("input", () => go(input.value));
    return [input, value ? btn("✕", () => go(undefined), "ds-small") : h("span", { class: "ds-none" }, "none")];
}

function slider(value: number | undefined, min: number, max: number, step: number, fallback: number, unit: string, go: (v: number | undefined) => void) {
    const out = h("span", { class: "ds-value" }, value === undefined ? "—" : `${value}${unit}`);
    const input = h("input", { class: "ds-slider", type: "range", min: String(min), max: String(max), step: String(step), value: String(value ?? fallback) });
    input.addEventListener("pointerdown", () => model.beginLive());
    input.addEventListener("input", () => {
        out.textContent = `${input.value}${unit}`;
        go(Number(input.value));
    });
    return [input, out, value !== undefined && btn("✕", () => go(undefined), "ds-small")];
}

function number(value: number | undefined, go: (v: number | undefined) => void, placeholder = "—") {
    const input = h("input", { class: "ds-number", type: "number", value: value === undefined ? "" : String(value), placeholder });
    input.addEventListener("change", () => go(input.value === "" ? undefined : Math.round(Number(input.value))));
    return input;
}

function select(value: string, options: { label: string; value: string; }[], go: (v: string) => void) {
    const s = h("select", { class: "ds-select" }, ...options.map(o => h("option", { value: o.value, selected: o.value === value }, o.label)));
    s.addEventListener("change", () => go(s.value));
    return s;
}

function thisTab() {
    if (!picked) return [h("p", { class: "ds-empty" }, "* Click anything in Discord to change it.", h("br", null), h("br", null), "Drag its frame to move it, its yellow corner to resize it. Right-click picks the part around it.")];
    const p = picked;
    const r = rule() ?? { selector: p.selector, name: p.name };
    const set = (patch: Partial<model.Rule>, live = false) => model.change(p.selector, p.name, patch, live);
    const setLive = (patch: Partial<model.Rule>) => set(patch, true);
    return [
        h("div", { class: "ds-picked" },
            h("div", { class: "ds-picked-name" }, `* ${p.name}`),
            h("div", { class: "ds-picked-count" }, p.matches > 1 ? `${p.matches} things look like this` : "Just this one")),
        h("div", { class: "ds-buttons" },
            btn(p.likeThis ? "JUST THIS ONE" : "EVERYTHING LIKE THIS", () => pick(p.el, !p.likeThis)),
            btn("▲ THE PART AROUND IT", () => {
                const up = pickable(p.el.parentElement);
                if (up) pick(up, p.likeThis);
            })),
        h("div", { class: "ds-section" }, "* SHOW"),
        row("Hidden", toggle(!!r.hidden, v => set({ hidden: v || undefined }))),
        row("See-through", ...slider(r.opacity === undefined ? undefined : Math.round(r.opacity * 100), 10, 100, 5, 100, "%", v => setLive({ opacity: v === undefined ? undefined : v / 100 }))),
        h("div", { class: "ds-section" }, "* COLORS"),
        row("Background", ...color(r.background, v => setLive({ background: v }))),
        row("Text", ...color(r.text, v => setLive({ text: v }))),
        row("Border", ...color(r.border, v => setLive({ border: v }))),
        r.border && row("Border width", ...slider(r.borderWidth, 1, 12, 1, 2, "px", v => setLive({ borderWidth: v }))),
        row("Picture", (() => {
            const i = h("input", { class: "ds-text", type: "text", placeholder: "https://... (a picture's link)", value: r.image ?? "" });
            i.addEventListener("change", () => set({ image: /^https:\/\/\S+$/.test(i.value.trim()) ? i.value.trim() : undefined }));
            return i;
        })()),
        h("div", { class: "ds-section" }, "* SHAPE"),
        row("Corners", ...slider(r.radius, 0, 48, 1, 8, "px", v => setLive({ radius: v }))),
        row("Padding", ...slider(r.padding, 0, 48, 1, 8, "px", v => setLive({ padding: v }))),
        row("Shadow", toggle(!!r.shadow, v => set({ shadow: v || undefined }))),
        h("div", { class: "ds-section" }, "* TEXT"),
        row("Font", select(r.font ?? "", FONTS, v => set({ font: v || undefined }))),
        row("Size", ...slider(r.fontSize, 8, 48, 1, 16, "px", v => setLive({ fontSize: v }))),
        row("Bold", toggle(!!r.bold, v => set({ bold: v || undefined }))),
        h("div", { class: "ds-section" }, "* PLACE"),
        row("Moved", number(r.x, v => set({ x: v }), "0"), number(r.y, v => set({ y: v }), "0"), (r.x || r.y) && btn("✕", () => set({ x: undefined, y: undefined }), "ds-small")),
        row("Size", number(r.width, v => set({ width: v }), "auto"), number(r.height, v => set({ height: v }), "auto"), (r.width || r.height) && btn("✕", () => set({ width: undefined, height: undefined }), "ds-small")),
        row("In its row", btn("◄ EARLIER", () => set({ order: (r.order ?? 0) - 1 })), btn("LATER ►", () => set({ order: (r.order ?? 0) + 1 })), r.order !== undefined && btn("✕", () => set({ order: undefined }), "ds-small")),
        h("div", { class: "ds-buttons" }, btn("PUT THIS BACK", () => model.resetPart(p.selector), "ds-danger"))
    ];
}

function everywhereTab() {
    const g = model.current().global;
    const set = (patch: Partial<model.Global>) => model.changeGlobal(patch);
    return [
        h("div", { class: "ds-section" }, "* ALL OF DISCORD"),
        row("Font", select(g.font ?? "", FONTS, v => set({ font: v || undefined }))),
        row("Text size", ...slider(g.fontSize, 75, 150, 5, 100, "%", v => set({ fontSize: v }))),
        row("Accent", ...color(g.accent, v => set({ accent: v }))),
        row("Backgrounds", ...color(g.background, v => set({ background: v }))),
        row("Text", ...color(g.text, v => set({ text: v }))),
        row("Square corners", toggle(!!g.square, v => set({ square: v }))),
        row("Compact messages", toggle(!!g.compact, v => set({ compact: v }))),
        h("div", { class: "ds-buttons" }, btn("PUT EVERYTHING BACK", () => {
            model.resetAll();
            say("* Everything is back the way Discord had it. (Ctrl+Z to undo.)");
        }, "ds-danger"))
    ];
}

function layoutsTab() {
    const s = model.layouts();
    const rules = model.current().rules;
    const nameInput = h("input", { class: "ds-text", type: "text", value: s.active });
    nameInput.addEventListener("change", () => {
        if (!model.renameLayout(nameInput.value)) nameInput.value = model.layouts().active;
    });
    return [
        h("div", { class: "ds-section" }, "* LAYOUTS"),
        ...Object.keys(s.layouts).map(name => h("div", {
            class: `ds-layout${name === s.active ? " ds-layout-on" : ""}`,
            onclick: () => model.switchTo(name)
        }, name === s.active ? `♥ ${name}` : `  ${name}`)),
        row("Name", nameInput),
        h("div", { class: "ds-buttons" },
            btn("NEW", () => model.newLayout(false)),
            btn("COPY", () => model.newLayout(true)),
            Object.keys(s.layouts).length > 1 && btn("DELETE", () => model.deleteLayout(), "ds-danger")),
        h("div", { class: "ds-section" }, `* CHANGES IN THIS LAYOUT (${rules.length})`),
        ...(rules.length ? rules.map(r => h("div", { class: "ds-change" },
            h("span", {
                class: "ds-change-name", onclick: () => {
                    const el = document.querySelector<HTMLElement>(r.selector);
                    if (el) pick(el, document.querySelectorAll(r.selector).length > 1);
                    else say("* That part isn't on screen right now.");
                }
            }, r.name),
            btn("✕", () => model.resetPart(r.selector), "ds-small"))) : [h("p", { class: "ds-empty" }, "* Nothing changed yet.")])
    ];
}

function draw() {
    if (!panel || !body) return;
    const tabs = panel.querySelector(".ds-tabs")!;
    tabs.querySelectorAll("button").forEach(b => b.classList.toggle("ds-on", b.dataset.tab === tab));
    const scroll = body.scrollTop;
    body.replaceChildren(...(tab === "this" ? thisTab() : tab === "everywhere" ? everywhereTab() : layoutsTab()).filter((n): n is HTMLElement => n instanceof Node));
    body.scrollTop = scroll;
    const undo = panel.querySelector<HTMLElement>(".ds-layout-name");
    if (undo) undo.textContent = model.layouts().active;
}

function buildUi() {
    root = h("div", { class: "ds-ui" });
    hoverBox = h("div", { class: "ds-hover" }, h("span", { class: "ds-hover-name" }));
    frame = h("div", { class: "ds-frame" },
        h("div", { class: "ds-grip", title: "Drag to move (Shift: in steps of 8)" }, "✥ MOVE"),
        h("div", { class: "ds-handle ds-e" }),
        h("div", { class: "ds-handle ds-s" }),
        h("div", { class: "ds-handle ds-se" }));
    frame.addEventListener("pointerdown", e => {
        const t = e.target as HTMLElement;
        if (t.classList.contains("ds-grip")) return startDrag(e, "move");
        if (t.classList.contains("ds-handle")) startDrag(e, t.classList.contains("ds-se") ? "se" : t.classList.contains("ds-e") ? "e" : "s");
    });
    const tabs = h("div", { class: "ds-tabs" },
        ...([["this", "THIS"], ["everywhere", "EVERYWHERE"], ["layouts", "LAYOUTS"]] as const).map(([id, label]) => {
            const b = h("button", { class: "ds-tab", type: "button", onclick: () => { tab = id; draw(); } }, label);
            b.dataset.tab = id;
            return b;
        }));
    body = h("div", { class: "ds-body" });
    const head = h("div", { class: "ds-head" }, h("span", null, "* DELTACORD STUDIO"), h("span", { class: "ds-layout-name" }, model.layouts().active));
    panel = h("div", { class: "ds-panel" }, head, tabs, body,
        h("div", { class: "ds-foot" },
            btn("UNDO", () => model.undoLast() || say("* Nothing to undo.")),
            btn("REDO", () => model.redoLast() || say("* Nothing to redo.")),
            btn("DONE", () => setEditing(false), "ds-done")));
    // The panel moves by its top line, and stays where you put it.
    head.addEventListener("pointerdown", e => {
        e.preventDefault();
        const r = panel!.getBoundingClientRect();
        const ox = e.clientX - r.left;
        const oy = e.clientY - r.top;
        const move = (ev: PointerEvent) => {
            panel!.style.left = `${Math.round(Math.max(0, Math.min(window.innerWidth - r.width, ev.clientX - ox)))}px`;
            panel!.style.top = `${Math.round(Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - oy)))}px`;
            panel!.style.right = "auto";
        };
        const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    });
    hint = h("div", { class: "ds-hint" });
    root.append(hoverBox, frame, panel, hint);
    document.body.append(root);
}

// ---- Discord doesn't react while editing ----

const inUi = (e: Event) => (e.target as Element | null)?.closest?.(".ds-ui");

function onMove(e: MouseEvent) {
    if (!hoverBox || inUi(e)) {
        if (hoverBox) hoverBox.style.display = "none";
        return;
    }
    // Under the frame: what's under the frame.
    const el = pickable(document.elementsFromPoint(e.clientX, e.clientY).find(n => !n.closest(".ds-ui")) ?? null);
    if (!el) return void (hoverBox.style.display = "none");
    hoverBox.style.display = "";
    place(hoverBox, el.getBoundingClientRect());
    hoverBox.firstElementChild!.textContent = nameFor(el);
}

function swallow(e: Event) {
    if (inUi(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
}

function onDown(e: PointerEvent) {
    if (inUi(e)) return;
    swallow(e);
    const el = pickable(document.elementsFromPoint(e.clientX, e.clientY).find(n => !n.closest(".ds-ui")) ?? null);
    if (!el) return;
    // Right-click: the part around the one under the mouse (or around what's picked, if that's it).
    if (e.button === 2) {
        const base = picked?.el.contains(el) ? picked.el : el;
        const up = pickable(base.parentElement);
        if (up) pick(up, picked?.likeThis ?? false);
        return;
    }
    if (e.button === 0) pick(el, picked?.likeThis ?? false);
}

function onKey(e: KeyboardEvent) {
    const typing = (e.target as HTMLElement | null)?.matches?.("input, select, textarea");
    if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (picked) {
            picked = undefined;
            draw();
        } else setEditing(false);
        return;
    }
    if (typing) return;
    if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.stopPropagation();
        if (!(e.shiftKey ? model.redoLast() : model.undoLast())) say(e.shiftKey ? "* Nothing to redo." : "* Nothing to undo.");
        return;
    }
    if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === "y") {
        e.preventDefault();
        e.stopPropagation();
        if (!model.redoLast()) say("* Nothing to redo.");
        return;
    }
    if (!picked) return;
    const r = rule();
    if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        e.stopPropagation();
        model.change(picked.selector, picked.name, { hidden: !r?.hidden || undefined });
        say(r?.hidden ? "* It's back." : "* Hidden. (Delete again to bring it back.)");
        return;
    }
    const step = e.shiftKey ? 10 : 1;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const a = arrows[e.key];
    if (a) {
        e.preventDefault();
        e.stopPropagation();
        model.change(picked.selector, picked.name, { x: (r?.x ?? 0) + a[0], y: (r?.y ?? 0) + a[1] });
    }
}

// Picking happens on pointerdown (which also stops Discord seeing the press); the rest is just swallowed.
const BLOCK = ["mousedown", "click", "dblclick", "mouseup", "contextmenu", "auxclick", "pointerup"] as const;

export function setEditing(on: boolean) {
    if (on === editing) return;
    editing = on;
    if (on) {
        buildUi();
        document.documentElement.classList.add("ds-editing");
        document.addEventListener("mousemove", onMove, true);
        document.addEventListener("pointerdown", onDown, true);
        for (const t of BLOCK) document.addEventListener(t, swallow, true);
        document.addEventListener("keydown", onKey, true);
        unsub = model.onChange(draw);
        draw();
        follow();
        say("* Click anything to change it. Esc when you're done.");
    } else {
        cancelAnimationFrame(loop);
        document.documentElement.classList.remove("ds-editing");
        document.removeEventListener("mousemove", onMove, true);
        document.removeEventListener("pointerdown", onDown, true);
        for (const t of BLOCK) document.removeEventListener(t, swallow, true);
        document.removeEventListener("keydown", onKey, true);
        unsub?.();
        unsub = undefined;
        picked = undefined;
        root?.remove();
        root = hoverBox = frame = panel = body = hint = undefined;
    }
    onModeChange?.(on);
}
