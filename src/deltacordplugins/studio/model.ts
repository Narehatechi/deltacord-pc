/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Deltacord Studio's layouts: what's been changed, kept as rules ("this part of Discord: moved this
 * far, this size, these colors, hidden...") plus a few changes for the whole app. Everything is turned
 * into one stylesheet on top of Discord and the Deltacord theme, so nothing of Discord's own is touched
 * and turning Studio off puts everything back.
 */

import * as DataStore from "@api/DataStore";

export interface Rule {
    /** What it applies to (a CSS selector made by pick.ts). */
    selector: string;
    /** What it's called in the editor. */
    name: string;
    hidden?: boolean;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    order?: number;
    background?: string;
    text?: string;
    border?: string;
    borderWidth?: number;
    radius?: number;
    font?: string;
    fontSize?: number;
    bold?: boolean;
    opacity?: number;
    padding?: number;
    shadow?: boolean;
    image?: string;
}

export interface Global {
    font?: string;
    fontSize?: number;
    accent?: string;
    square?: boolean;
    background?: string;
    text?: string;
    compact?: boolean;
}

export interface Layout {
    name: string;
    rules: Rule[];
    global: Global;
}

export interface Saved {
    active: string;
    layouts: Record<string, Layout>;
}

const KEY = "DeltacordStudio_layouts";
/** The last stylesheet, so Discord starts already looking right instead of flashing back to normal. */
const QUICK = "DeltacordStudio_css";

let saved: Saved = { active: "My layout", layouts: { "My layout": { name: "My layout", rules: [], global: {} } } };
const listeners = new Set<() => void>();
let undo: string[] = [];
let redo: string[] = [];

export const current = (): Layout => saved.layouts[saved.active] ?? Object.values(saved.layouts)[0];
export const layouts = () => saved;
export const onChange = (fn: () => void) => {
    listeners.add(fn);
    return () => void listeners.delete(fn);
};

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function changed(save = true) {
    listeners.forEach(fn => fn());
    if (!save) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void DataStore.set(KEY, saved), 400);
}

export async function load() {
    const s = await DataStore.get<Saved>(KEY);
    if (s?.layouts && Object.keys(s.layouts).length) saved = s;
    if (!saved.layouts[saved.active]) saved.active = Object.keys(saved.layouts)[0];
    changed(false);
}

export function quickCss() {
    try {
        return localStorage.getItem(QUICK) ?? "";
    } catch {
        return "";
    }
}

export function rememberCss(css: string) {
    try {
        localStorage.setItem(QUICK, css);
    } catch {
        // Only the start-up flash comes back.
    }
}

// ---- Changing things (every change can be undone) ----

function snapshot() {
    undo.push(JSON.stringify(current()));
    if (undo.length > 100) undo.shift();
    redo = [];
}

/** Changes one part, making its rule if there isn't one. [live] changes (while dragging) aren't separate undo steps. */
export function change(selector: string, name: string, patch: Partial<Rule>, live = false) {
    if (!live) snapshot();
    const layout = current();
    let rule = layout.rules.find(r => r.selector === selector);
    if (!rule) layout.rules.push(rule = { selector, name });
    Object.assign(rule, patch);
    for (const [k, v] of Object.entries(patch)) if (v === undefined || v === "" || Number.isNaN(v)) delete (rule as any)[k];
    // Nothing left to change: the rule goes.
    if (Object.keys(rule).every(k => k === "selector" || k === "name")) layout.rules = layout.rules.filter(r => r !== rule);
    changed();
}

/** Starts a drag or resize: one undo step for the whole movement. */
export const beginLive = () => snapshot();

export function resetPart(selector: string) {
    snapshot();
    current().rules = current().rules.filter(r => r.selector !== selector);
    changed();
}

export function changeGlobal(patch: Partial<Global>) {
    snapshot();
    const g = current().global;
    Object.assign(g, patch);
    for (const [k, v] of Object.entries(patch)) if (v === undefined || v === "" || v === false) delete (g as any)[k];
    changed();
}

export function resetAll() {
    snapshot();
    const l = current();
    l.rules = [];
    l.global = {};
    changed();
}

export function undoLast() {
    const prev = undo.pop();
    if (!prev) return false;
    redo.push(JSON.stringify(current()));
    saved.layouts[saved.active] = JSON.parse(prev);
    changed();
    return true;
}

export function redoLast() {
    const next = redo.pop();
    if (!next) return false;
    undo.push(JSON.stringify(current()));
    saved.layouts[saved.active] = JSON.parse(next);
    changed();
    return true;
}

// ---- Layouts ----

export function switchTo(name: string) {
    if (!saved.layouts[name]) return;
    saved.active = name;
    undo = [];
    redo = [];
    changed();
}

function freeName(base: string) {
    let name = base;
    for (let i = 2; saved.layouts[name]; i++) name = `${base} ${i}`;
    return name;
}

export function newLayout(copy: boolean) {
    const name = freeName(copy ? `${current().name} copy` : "New layout");
    saved.layouts[name] = copy ? { ...JSON.parse(JSON.stringify(current())), name } : { name, rules: [], global: {} };
    switchTo(name);
    return name;
}

export function renameLayout(to: string) {
    to = to.trim().slice(0, 40);
    const from = saved.active;
    if (!to || to === from || saved.layouts[to]) return false;
    saved.layouts[to] = { ...saved.layouts[from], name: to };
    delete saved.layouts[from];
    saved.active = to;
    changed();
    return true;
}

export function deleteLayout() {
    if (Object.keys(saved.layouts).length <= 1) return false;
    delete saved.layouts[saved.active];
    saved.active = Object.keys(saved.layouts)[0];
    undo = [];
    redo = [];
    changed();
    return true;
}

// ---- The stylesheet ----

const safe = (v: string) => v.replace(/[;{}<>\\]/g, "");
const imp = (prop: string, value: string | number | undefined, unit = "") =>
    value === undefined || value === "" ? "" : `${prop}: ${typeof value === "string" ? safe(value) : value + unit} !important;`;

/** Discord colors text through its own variables, so a color has to be set on those too. */
const TEXT_VARS = ["--text-normal", "--text-default", "--text-primary", "--text-secondary", "--header-primary", "--header-secondary", "--interactive-normal", "--channels-default", "--text-muted"];
const BG_VARS = ["--background-primary", "--background-secondary", "--background-secondary-alt", "--background-tertiary", "--background-base-low", "--background-base-lower", "--background-base-lowest", "--bg-base-primary", "--bg-base-secondary", "--bg-base-tertiary"];

/**
 * [editing]: hidden parts stay pickable (faded, striped), so they can be brought back.
 */
export function toCss(layout: Layout, editing: boolean) {
    const out: string[] = [];
    const g = layout.global;
    if (g.font) out.push(`body, body *:not(code):not(pre):not(pre *):not([class*="icon" i]):not(svg *) { font-family: ${safe(g.font)} !important; }`);
    if (g.fontSize) out.push(`html { font-size: ${g.fontSize}% !important; }`);
    if (g.accent) out.push(`:root, .theme-dark, .theme-light { --brand-500: ${safe(g.accent)} !important; --brand-experiment: ${safe(g.accent)} !important; --brand-560: ${safe(g.accent)} !important; --control-brand-foreground: ${safe(g.accent)} !important; --text-link: ${safe(g.accent)} !important; }`);
    if (g.background) out.push(`:root, .theme-dark, .theme-light { ${BG_VARS.map(v => `${v}: ${safe(g.background!)} !important;`).join(" ")} }`);
    if (g.text) out.push(`:root, .theme-dark, .theme-light { ${TEXT_VARS.map(v => `${v}: ${safe(g.text!)} !important;`).join(" ")} }`);
    if (g.square) out.push(`[class]:not([class*="avatar" i]):not([class*="avatar" i] *):not(img):not([class*="status" i]):not([class*="dot" i]) { border-radius: 0 !important; }`);
    if (g.compact) out.push(`[class*="message_"][class*="cozy"] { padding-top: 0 !important; padding-bottom: 0 !important; } [class*="groupStart_"] { margin-top: 4px !important; }`);

    for (const r of layout.rules) {
        const props: string[] = [];
        if (r.hidden) {
            if (editing) out.push(`${r.selector} { opacity: 0.35 !important; outline: 2px dashed #ff4040 !important; outline-offset: -2px; }`);
            else {
                out.push(`${r.selector} { display: none !important; }`);
                continue;
            }
        }
        if (r.x || r.y) props.push(`translate: ${r.x ?? 0}px ${r.y ?? 0}px !important;`, "position: relative;", "z-index: 5;");
        if (r.width) props.push(imp("width", r.width, "px"), imp("min-width", r.width, "px"), imp("max-width", r.width, "px"), "flex: none !important;");
        if (r.height) props.push(imp("height", r.height, "px"), imp("min-height", r.height, "px"), imp("max-height", r.height, "px"));
        if (r.order !== undefined) props.push(imp("order", r.order));
        if (r.background) props.push(imp("background", r.background), ...BG_VARS.map(v => `${v}: ${safe(r.background!)} !important;`));
        if (r.image) props.push(`background-image: url("${safe(r.image).replace(/"/g, "")}") !important;`, "background-size: cover !important;", "background-position: center !important;");
        if (r.text) props.push(imp("color", r.text), ...TEXT_VARS.map(v => `${v}: ${safe(r.text!)} !important;`));
        if (r.border) props.push(`border: ${r.borderWidth ?? 2}px solid ${safe(r.border)} !important;`);
        else if (r.borderWidth === 0) props.push("border: none !important;");
        if (r.radius !== undefined) props.push(imp("border-radius", r.radius, "px"), "overflow: hidden;");
        if (r.font) props.push(`font-family: ${safe(r.font)} !important;`);
        if (r.fontSize) props.push(imp("font-size", r.fontSize, "px"));
        if (r.bold) props.push("font-weight: 700 !important;");
        if (r.opacity !== undefined && !r.hidden) props.push(imp("opacity", r.opacity));
        if (r.padding !== undefined) props.push(imp("padding", r.padding, "px"));
        if (r.shadow) props.push("box-shadow: 0 8px 24px rgb(0 0 0 / 45%) !important;");
        if (props.length) out.push(`${r.selector} { ${props.filter(Boolean).join(" ")} }`);
        // Text inside gets the font and size too (Discord sets them on the children).
        if (r.font || r.fontSize) out.push(`${r.selector} *:not(svg *) { ${r.font ? `font-family: ${safe(r.font)} !important;` : ""} ${r.fontSize ? `font-size: inherit !important;` : ""} }`);
    }
    return out.join("\n");
}
