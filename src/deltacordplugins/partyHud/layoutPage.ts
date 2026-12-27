/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Arranging Deltacord's overlay: everything in it (the party, the join/leave line, message popups,
 * the chat, the call menu, the stream and the cameras) can be dragged anywhere and resized from its
 * corner. Positions are whole pixels; the party only grows to sizes Determination Mono is sharp at,
 * and boxes grow in steps of 16px. Self-contained: it's shipped into the overlay page as source.
 */

export interface OverlayLayout {
    party?: { x: number; y: number; scale?: number; };
    line?: { cx: number; y: number; };
    notes?: { x: number; y: number; w?: number; };
    chat?: { x: number; y: number; w?: number; h?: number; };
    menu?: { x: number; y: number; };
    stream?: { x: number; y: number; w?: number; };
    cameras?: { x: number; y: number; w?: number; };
}

export function layoutPage() {
    const w = window as unknown as Record<string, any>;
    const layer = (document.querySelector(".dc-ov-layer") ?? document.body) as HTMLElement;
    const send = (action: unknown) => console.log("dc-overlay:" + JSON.stringify(action));
    const el = (tag: string, cls?: string, text?: string) => {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text !== undefined) n.textContent = text;
        return n;
    };

    let saved: OverlayLayout = {};
    let draft: OverlayLayout | null = null;
    const now = () => draft ?? saved;
    w.dcLayoutNow = now;
    const apply = () => {
        w.dcApplyLayout?.();
        w.dcStreamRelayout?.();
    };
    w.dcSetLayout = (l: OverlayLayout | undefined) => {
        const next = l && typeof l === "object" ? l : {};
        if (JSON.stringify(next) === JSON.stringify(saved)) return;
        saved = next;
        if (!draft) apply();
    };

    const round16 = (n: number) => Math.round(n / 16) * 16;
    const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

    interface Target {
        key: keyof OverlayLayout;
        label: string;
        find(): HTMLElement[];
        /** Resizing: from the size when the drag started and how far it moved. */
        resize?(start: DOMRect, dx: number, dy: number, base: any): Partial<Record<string, number>>;
    }

    const all = (sel: string) => [...layer.querySelectorAll<HTMLElement>(sel)].filter(n => !n.classList.contains("ov-closing"));
    const TARGETS: Target[] = [
        {
            key: "party", label: "PARTY", find: () => all(".dc-party").filter(n => !n.closest(".ph-stage")),
            resize(start, dx, _dy, base) {
                // Only the sizes the font is sharp at.
                const scales: number[] = w.dcPartyScales?.() ?? [1, 2, 3];
                const from = base.scale ?? 1;
                const want = from * (start.width + dx) / Math.max(1, start.width);
                return { scale: scales.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a), scales[0]) };
            }
        },
        { key: "line", label: "JOIN/LEAVE LINE", find: () => all(".dc-ov-say") },
        {
            key: "notes", label: "MESSAGES", find: () => all(".ov-notes"),
            resize: (s, dx) => ({ w: clamp(round16(s.width + dx), 160, 640) })
        },
        {
            key: "chat", label: "CHAT", find: () => all(".ov-chat"),
            resize: (s, dx, dy) => ({ w: clamp(round16(s.width + dx), 192, 960), h: clamp(round16(s.height + dy), 128, 960) })
        },
        { key: "menu", label: "MENU", find: () => all(".ov-menu") },
        {
            key: "stream", label: "STREAM", find: () => all(".ov-video-stream, .ov-video-hint"),
            resize: (s, dx) => ({ w: clamp(round16(s.width - 4 + dx), 128, 1280) })
        },
        {
            key: "cameras", label: "CAMERAS", find: () => all(".ov-video-camera"),
            resize: (s, dx, _dy, base) => {
                const count = Math.max(1, all(".ov-video-camera").length);
                const one = (base.w ?? (s.width - 8 * (count - 1)) / count - 4);
                return { w: clamp(round16(one + dx / count), 64, 480) };
            }
        }
    ];

    const rectOf = (nodes: HTMLElement[]) => {
        const rs = nodes.map(n => n.getBoundingClientRect()).filter(r => r.width && r.height);
        if (!rs.length) return undefined;
        const left = Math.min(...rs.map(r => r.left));
        const top = Math.min(...rs.map(r => r.top));
        const right = Math.max(...rs.map(r => r.right));
        const bottom = Math.max(...rs.map(r => r.bottom));
        return new DOMRect(left, top, right - left, bottom - top);
    };

    // ---- Arranging ----
    let editing = false;
    let frames = new Map<string, HTMLElement>();
    let bar: HTMLElement | undefined;
    let loop = 0;

    function frameFor(t: Target) {
        let f = frames.get(t.key);
        if (f) return f;
        f = el("div", "ov-arrange-frame");
        f.append(el("div", "ov-arrange-label", t.label));
        if (t.resize) f.append(el("div", "ov-arrange-handle"));
        f.addEventListener("pointerdown", e => startDrag(e, t, (e.target as HTMLElement).classList.contains("ov-arrange-handle")));
        layer.append(f);
        frames.set(t.key, f);
        return f;
    }

    function sync() {
        for (const t of TARGETS) {
            const r = rectOf(t.find());
            const f = frameFor(t);
            if (!r) {
                f.style.display = "none";
                continue;
            }
            f.style.display = "";
            f.style.left = `${Math.round(r.left) - 4}px`;
            f.style.top = `${Math.round(r.top) - 4}px`;
            f.style.width = `${Math.round(r.width) + 8}px`;
            f.style.height = `${Math.round(r.height) + 8}px`;
        }
        if (editing) loop = requestAnimationFrame(sync);
    }

    function startDrag(e: PointerEvent, t: Target, resizing: boolean) {
        e.preventDefault();
        e.stopPropagation();
        const start = rectOf(t.find());
        if (!start || !draft) return;
        const f = frames.get(t.key)!;
        f.setPointerCapture(e.pointerId);
        f.classList.add("ov-arrange-active");
        const base: any = { ...(draft[t.key] ?? {}) };
        // Where it is now becomes where it's kept, so the first drag starts from what you see.
        if (t.key === "line") {
            base.cx ??= Math.round(start.left + start.width / 2);
            base.y ??= Math.round(start.top);
        } else {
            base.x ??= Math.round(start.left);
            base.y ??= Math.round(start.top);
        }
        const sx = e.clientX;
        const sy = e.clientY;
        const move = (ev: PointerEvent) => {
            const dx = Math.round(ev.clientX - sx);
            const dy = Math.round(ev.clientY - sy);
            const next: any = { ...base };
            if (resizing && t.resize) Object.assign(next, t.resize(start, dx, dy, base));
            else if (t.key === "line") {
                next.cx = clamp(base.cx + dx, 0, window.innerWidth);
                next.y = clamp(base.y + dy, 0, window.innerHeight - 16);
            } else {
                next.x = clamp(base.x + dx, 0, Math.max(0, window.innerWidth - start.width));
                next.y = clamp(base.y + dy, 0, Math.max(0, window.innerHeight - start.height));
            }
            draft = { ...draft, [t.key]: next };
            apply();
        };
        const up = () => {
            f.classList.remove("ov-arrange-active");
            f.removeEventListener("pointermove", move);
            f.removeEventListener("pointerup", up);
            f.removeEventListener("pointercancel", up);
        };
        f.addEventListener("pointermove", move);
        f.addEventListener("pointerup", up);
        f.addEventListener("pointercancel", up);
    }

    function finish(keep: boolean) {
        if (!editing) return;
        editing = false;
        cancelAnimationFrame(loop);
        if (keep && draft) {
            saved = draft;
            send({ type: "layout", layout: draft });
        }
        draft = null;
        for (const f of frames.values()) f.remove();
        frames = new Map();
        bar?.remove();
        bar = undefined;
        layer.classList.remove("ov-arranging");
        w.dcArrangeSamples?.(false);
        w.dcStreamSamples?.(false);
        apply();
    }

    w.dcArrange = (on: boolean) => {
        if (!on) return finish(true);
        if (editing) return;
        editing = true;
        draft = JSON.parse(JSON.stringify(saved));
        layer.classList.add("ov-arranging");
        // Stand-ins for whatever isn't showing right now, so everything can be placed.
        w.dcArrangeSamples?.(true);
        w.dcStreamSamples?.(true);
        bar = el("div", "ov-panel ov-arrange-bar");
        const barHead = el("div", "ov-panel-head ov-arrange-grip", "* Drag things to move them. Drag a yellow corner to resize.");
        bar.append(barHead);
        // The bar itself moves too, if it's in the way.
        barHead.addEventListener("pointerdown", e => {
            const b = bar!;
            const sx = e.clientX - b.offsetLeft;
            const sy = e.clientY - b.offsetTop;
            barHead.setPointerCapture(e.pointerId);
            const move = (ev: PointerEvent) => {
                b.style.left = `${Math.round(clamp(ev.clientX - sx, 0, window.innerWidth - b.offsetWidth))}px`;
                b.style.top = `${Math.round(clamp(ev.clientY - sy, 0, window.innerHeight - b.offsetHeight))}px`;
            };
            const up = () => {
                barHead.removeEventListener("pointermove", move);
                barHead.removeEventListener("pointerup", up);
            };
            barHead.addEventListener("pointermove", move);
            barHead.addEventListener("pointerup", up);
        });
        const row = el("div", "ov-arrange-buttons");
        const button = (label: string, go: () => void) => {
            const b = el("div", "ov-item ov-arrange-button", label);
            b.addEventListener("click", go);
            row.append(b);
        };
        button("DONE", () => {
            finish(true);
            send({ type: "close" });
        });
        button("PUT BACK", () => {
            draft = {};
            apply();
        });
        button("CANCEL", () => {
            finish(false);
            send({ type: "close" });
        });
        bar.append(row, el("div", "ov-hint", "Enter done · Esc cancel"));
        layer.append(bar);
        // In the bottom middle, out of the way of the usual places.
        bar.style.left = `${Math.round((window.innerWidth - bar.offsetWidth) / 2)}px`;
        bar.style.top = `${Math.round(window.innerHeight - bar.offsetHeight - 24)}px`;
        apply();
        sync();
    };
    w.dcArranging = () => editing;

    document.addEventListener("keydown", e => {
        if (!editing) return;
        if (e.key === "Enter") {
            e.preventDefault();
            e.stopImmediatePropagation();
            finish(true);
            send({ type: "close" });
        } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopImmediatePropagation();
            finish(false);
            send({ type: "close" });
        }
    }, true);
}
