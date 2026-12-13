/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * New messages type themselves out letter by letter, like Deltarune's dialogue (the same as Deltacord
 * on Android): one message at a time, a text sound for each letter, little pauses after punctuation,
 * and a quick flash as each one starts.
 *
 * How, without touching Discord's own drawing: while a message types, its text is hidden with a CSS
 * rule, and a copy of it sits in its place with the letters still to come drawn see-through. The copy
 * keeps the message's full size from the start, so the chat doesn't jump around. When it's done, the
 * copy goes and Discord's own text shows again. If Discord redraws the message meanwhile (your own
 * message getting its real id, say), the copy is simply made again.
 */

import { playVoice } from "./sounds";
import { settings } from "./settings";

/** The game runs at 30 frames a second; text moves in whole frames. */
const FRAME = 1000 / 30;
/** Frames per letter: normal is 20 letters a second; fast is one a frame (30). */
export const SPEEDS = { slowest: 3, slow: 2, normal: 1.5, fast: 1 } as const;
/** However late a tick runs, typing moves on at most this much: lag pauses it, never skips ahead. */
const MAX_STEP = 2 * FRAME;
/** Typing speed while catching up after you send a message (instead of jumping to the end). */
const RUSH = 4;
/** Only very long messages are squeezed, to finish within this. */
const MAX_DURATION = 20000;
/** A short beat before a message starts typing, like a text box opening. */
const OPEN_DELAY = 150;
const FLASH_MS = 350;
/** A message that never shows up on screen (scrolled away, say) is given up after this. */
const GIVE_UP = 3000;

interface Typing {
    nonce?: string;
    text: string;
    channelId: string;
    authorId?: string;
    own: boolean;
    /** When it started; null while it waits its turn. */
    start: number | null;
    elapsed: number;
    lastTick: number;
    times: number[];
    revealed: number;
    queuedAt: number;
}

interface Segment {
    kind: "text" | "media";
    text?: string;
    shown?: HTMLElement;
    rest?: HTMLElement;
    el?: HTMLElement;
}

interface Copy {
    el: HTMLElement;
    segments: Segment[];
    total: number;
    shown: number;
}

const typing = new Map<string, Typing>();
const copies = new Map<string, Copy>();
let ticker: ReturnType<typeof setInterval> | undefined;
let rush = false;
let rules: HTMLStyleElement | undefined;

/**
 * When each character appears, in frames like the game: a short pause after commas, a longer one after
 * . ! ? (each dot of "..." pauses), and after line breaks. Long messages are squeezed to finish in time.
 */
export function schedule(text: string, framesPerLetter: number): number[] {
    const times: number[] = [];
    let frames = 0;
    for (let i = 0; i < text.length; i++) {
        times.push(Math.round(frames * FRAME));
        const c = text[i];
        const next = text[i + 1];
        if (i === text.length - 1) break;
        let wait = framesPerLetter;
        const breaks = next === undefined || next === " " || next === "\n" || ".!?,".includes(next);
        if ((c === "." || c === "!" || c === "?") && breaks) wait = 10;
        else if ((c === "," || c === ";" || c === ":") && breaks) wait = 5;
        else if (c === "\n") wait = 8;
        frames += wait;
    }
    const total = times[times.length - 1] ?? 0;
    return total > MAX_DURATION ? times.map(x => Math.round((x * MAX_DURATION) / total)) : times;
}

/** Letters that make the text voice (spaces and punctuation are silent, like the game). */
export const voiced = (c: string) => /[A-Za-z0-9]/.test(c) || (c.charCodeAt(0) > 127 && !/\s/.test(c));

const revealedAt = (times: number[], elapsed: number) => {
    let n = 0;
    while (n < times.length && times[n] <= elapsed) n++;
    return n;
};

/** The CSS that hides typing messages' own text (their copy shows instead) and draws the flash. */
function updateRules() {
    const now = performance.now();
    const css: string[] = [];
    for (const [id, t] of typing) {
        if (!copies.has(id)) continue;
        css.push(`#message-content-${id} { display: none !important; }`);
        const flashing = settings.store.flash !== false && t.start !== null && now >= t.start && t.elapsed < FLASH_MS;
        if (flashing) css.push(`#chat-messages-${t.channelId}-${id} { background: rgb(255 255 255 / 0.19) !important; box-shadow: inset 3px 0 0 #fff !important; }`);
    }
    const text = css.join("\n");
    if (!rules) {
        rules = document.createElement("style");
        rules.id = "deltavoice-typing";
        document.head.append(rules);
    }
    if (rules.textContent !== text) rules.textContent = text;
}

/** Makes the see-through copy of a message's text. */
function makeCopy(original: HTMLElement): Copy {
    const el = original.cloneNode(true) as HTMLElement;
    for (const node of [el, ...el.querySelectorAll<HTMLElement>("[id]")]) node.removeAttribute("id");
    el.classList.add("dv-typing");
    el.setAttribute("aria-hidden", "true");
    const segments: Segment[] = [];
    const walk = (node: Node) => {
        for (const child of [...node.childNodes]) {
            if (child.nodeType === Node.TEXT_NODE) {
                const text = child.textContent ?? "";
                if (!text) continue;
                const shown = document.createElement("span");
                const rest = document.createElement("span");
                rest.className = "dv-rest";
                rest.textContent = text;
                const wrap = document.createElement("span");
                wrap.append(shown, rest);
                child.replaceWith(wrap);
                segments.push({ kind: "text", text, shown, rest });
            } else if (child instanceof HTMLElement) {
                // Emoji and other pictures count as one letter and appear with their turn.
                if (child.matches("img, video") || (child.matches("[class*='emoji']") && !child.textContent?.trim())) {
                    child.classList.add("dv-hidden");
                    segments.push({ kind: "media", el: child });
                } else {
                    walk(child);
                }
            }
        }
    };
    walk(el);
    const total = segments.reduce((n, s) => n + (s.kind === "text" ? s.text!.length : 1), 0);
    return { el, segments, total, shown: -1 };
}

function showUpTo(copy: Copy, count: number) {
    if (copy.shown === count) return;
    copy.shown = count;
    let left = count;
    for (const s of copy.segments) {
        if (s.kind === "text") {
            const k = Math.max(0, Math.min(s.text!.length, left));
            s.shown!.textContent = s.text!.slice(0, k);
            s.rest!.textContent = s.text!.slice(k);
            left -= s.text!.length;
        } else {
            s.el!.classList.toggle("dv-hidden", left <= 0);
            left -= 1;
        }
    }
}

/** Makes sure a typing message has its copy on screen (again, if Discord redrew the message). */
function ensureCopy(id: string): Copy | undefined {
    const original = document.getElementById(`message-content-${id}`);
    let copy = copies.get(id);
    if (copy?.el.isConnected && original && copy.el.previousElementSibling === original) return copy;
    copy?.el.remove();
    if (!original?.parentElement) {
        copies.delete(id);
        return undefined;
    }
    copy = makeCopy(original);
    original.after(copy.el);
    copies.set(id, copy);
    return copy;
}

function finish(id: string) {
    typing.delete(id);
    copies.get(id)?.el.remove();
    copies.delete(id);
}

/** Shows everything still typing straight away (like pressing the button to skip the text). */
export function finishAll() {
    for (const id of [...typing.keys()]) finish(id);
    rush = false;
    updateRules();
    stopTicker();
}

function stopTicker() {
    if (typing.size || !ticker) return;
    clearInterval(ticker);
    ticker = undefined;
}

function tick() {
    const now = performance.now();
    // One message types at a time, like dialogue: the next waits for the one before it.
    let active: [string, Typing] | undefined;
    for (const entry of typing) {
        if (entry[1].start !== null) {
            active = entry;
            break;
        }
    }
    if (!active) {
        const next = typing.entries().next().value as [string, Typing] | undefined;
        if (next) {
            // Only a real pile-up speeds up (a little), so it doesn't fall far behind the chat.
            const backlog = typing.size - 1;
            const hurry = backlog >= 8 ? 2 : backlog >= 4 ? 1.5 : 1;
            if (hurry > 1) next[1].times = next[1].times.map(x => x / hurry);
            next[1].start = now + OPEN_DELAY;
            active = next;
        }
    }
    if (active) {
        const [id, t] = active;
        if (t.own) rush = false;
        const copy = ensureCopy(id);
        if (!copy) {
            // Not on screen (yet): wait a little, then let it go.
            if (now - t.queuedAt > GIVE_UP) finish(id);
        } else {
            if (t.start !== null && now >= t.start) {
                if (t.lastTick) t.elapsed += Math.min(now - t.lastTick, MAX_STEP) * (rush ? RUSH : 1);
                t.lastTick = now;
            }
            const n = revealedAt(t.times, t.elapsed);
            if (n !== t.revealed) {
                if ([...t.text.slice(t.revealed, n)].some(voiced)) playVoice(t.authorId);
                t.revealed = n;
            }
            const fraction = t.times.length ? t.revealed / t.times.length : 1;
            showUpTo(copy, Math.round(copy.total * fraction));
            if (n >= t.times.length) finish(id);
        }
    }
    // Messages waiting their turn stay blank (their space kept), like on mobile; ones that never
    // appeared on screen are let go.
    let waiting = 0;
    for (const [id, t] of typing) {
        if (t.start !== null) continue;
        if (now - t.queuedAt > 60_000) {
            finish(id);
            continue;
        }
        if (waiting++ < 20) {
            const copy = ensureCopy(id);
            if (copy) showUpTo(copy, 0);
        }
    }
    if (!typing.size) rush = false;
    updateRules();
    stopTicker();
}

/** Messages already typed (or typing), so the same message never types twice. */
const typedIds = new Set<string>();
const recent = new Map<string, { id: string; at: number; }>();
const RECENT_MS = 20_000;

function remember(id: string, key: string) {
    typedIds.add(id);
    if (typedIds.size > 500) typedIds.delete(typedIds.values().next().value as string);
    recent.set(key, { id, at: Date.now() });
    for (const [k, v] of recent) if (Date.now() - v.at > RECENT_MS) recent.delete(k);
}

/** A message got its real id (your sent message, once the server has it): keep its progress. */
export function moveTyping(nonce: string, id: string): boolean {
    if (nonce === id) return typing.has(id);
    for (const [oldId, t] of typing) {
        if (t.nonce !== nonce && oldId !== nonce) continue;
        const entries = [...typing.entries()].map(([k, v]) => (k === oldId ? [id, v] : [k, v]) as [string, Typing]);
        typing.clear();
        for (const [k, v] of entries) typing.set(k, v);
        copies.get(oldId)?.el.remove();
        copies.delete(oldId);
        typedIds.add(id);
        return true;
    }
    return false;
}

export interface IncomingMessage {
    id: string;
    channel_id: string;
    content?: string;
    nonce?: string;
    author?: { id: string; };
}

export function startTyping(message: IncomingMessage, own: boolean) {
    const text = typeof message.content === "string" ? message.content : "";
    if (!message.id || !text.trim()) return;
    if (typing.has(message.id) || typedIds.has(message.id)) return;
    const key = `${message.channel_id}:${message.author?.id}:${text}`;
    const seen = recent.get(key);
    if (seen && Date.now() - seen.at < RECENT_MS) {
        // The same message again with a new id: carry on with the one already typing.
        moveTyping(seen.id, message.id);
        remember(message.id, key);
        return;
    }
    // Nobody's looking: don't type (or make sound) in the background.
    if (document.visibilityState !== "visible") return;
    remember(message.id, key);
    const speed = SPEEDS[settings.store.speed as keyof typeof SPEEDS] ?? SPEEDS.normal;
    typing.set(message.id, {
        nonce: message.nonce,
        text,
        channelId: message.channel_id,
        authorId: message.author?.id,
        own,
        start: null,
        elapsed: 0,
        lastTick: 0,
        times: schedule(text, speed),
        revealed: 0,
        queuedAt: performance.now()
    });
    ticker ??= setInterval(tick, Math.round(FRAME));
}

/** You sent a message: what's still typing hurries through instead of jumping to the end. */
export function hurry() {
    if (typing.size) rush = true;
}

export const isTyping = (id: string) => typing.has(id);
export const typingChannels = () => new Set([...typing.values()].map(t => t.channelId));

export function finishOne(id: string) {
    if (!typing.has(id)) return;
    finish(id);
    updateRules();
    stopTicker();
}

export function stopTyping() {
    finishAll();
    rules?.remove();
    rules = undefined;
    typedIds.clear();
    recent.clear();
}
