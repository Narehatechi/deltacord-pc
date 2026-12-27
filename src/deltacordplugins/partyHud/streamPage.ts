/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The video corner of Deltacord's overlay: the stream you're watching in a big Deltarune box in the
 * bottom-right corner, and everyone's cameras as small boxes in a row above it. Discord's window
 * sends the pictures, frame by frame. Self-contained: it's shipped into the overlay page as source.
 */

export function streamPage() {
    const w = window as unknown as Record<string, unknown>;
    const layer = document.querySelector(".dc-ov-layer") ?? document.body;

    interface Feed {
        box: HTMLDivElement;
        head: HTMLDivElement;
        canvas: HTMLCanvasElement;
        ctx: CanvasRenderingContext2D;
        kind: "stream" | "camera" | "hint";
        /** The width Discord's side asked for, and height ÷ width of the picture. */
        size: number;
        aspect: number;
        height: number;
        last: number;
        drawing: boolean;
        order: number;
    }
    const feeds = new Map<string, Feed>();
    let corner = "bottom-right";
    let order = 0;

    function make(id: string, kind: Feed["kind"]): Feed {
        const box = document.createElement("div");
        box.className = `ov-stream ov-video-${kind} dc-stream-hidden`;
        const head = document.createElement("div");
        head.className = "ov-stream-head";
        const canvas = document.createElement("canvas");
        canvas.className = "ov-stream-picture";
        box.append(head, canvas);
        layer.append(box);
        const f: Feed = { box, head, canvas, ctx: canvas.getContext("2d")!, kind, size: 0, aspect: 9 / 16, height: 0, last: Date.now(), drawing: false, order: order++ };
        feeds.set(id, f);
        // Faded in on the next frame, so it slides up instead of popping in.
        requestAnimationFrame(() => requestAnimationFrame(() => box.classList.remove("dc-stream-hidden")));
        return f;
    }

    function drop(id: string) {
        const f = feeds.get(id);
        if (!f) return;
        feeds.delete(id);
        f.box.classList.add("dc-stream-hidden");
        setTimeout(() => f.box.remove(), 260);
        layout();
    }

    const L = () => (w.dcLayoutNow as (() => any) | undefined)?.() ?? {};

    /** How wide a picture is shown: as dragged in MOVE THINGS, or as Discord's side asked. */
    function widthOf(f: Feed) {
        const l = L();
        if (f.kind === "camera") return l.cameras?.w ?? f.size;
        return l.stream?.w ?? f.size;
    }

    function sizeUp(f: Feed) {
        if (f.kind === "hint") {
            f.box.style.width = `${widthOf(f) + 8}px`;
            return;
        }
        const width = widthOf(f);
        const height = Math.round(width * f.aspect);
        f.canvas.style.width = `${width}px`;
        f.canvas.style.height = `${height}px`;
        f.box.style.width = `${width + 8}px`;
    }

    /** Stacks everything in the corner (or where it was dragged), on whole pixels: the stream (or hint) at the bottom, cameras above. */
    function layout() {
        const l = L();
        const left = corner === "bottom-left";
        const margin = 24;
        const gap = 8;
        for (const f of feeds.values()) sizeUp(f);
        let bottom = window.innerHeight - margin;
        const big = [...feeds.values()].filter(f => f.kind !== "camera").sort((a, b) => a.order - b.order);
        let first = true;
        for (const f of big) {
            const height = f.box.offsetHeight;
            const width = f.box.offsetWidth;
            if (first && l.stream) {
                f.box.style.left = `${Math.round(Math.min(window.innerWidth - width, l.stream.x))}px`;
                f.box.style.top = `${Math.round(Math.min(window.innerHeight - height, l.stream.y))}px`;
                bottom = Math.round(Math.min(window.innerHeight - height, l.stream.y)) - gap;
            } else {
                f.box.style.left = `${left ? margin : window.innerWidth - margin - width}px`;
                f.box.style.top = `${bottom - height}px`;
                bottom -= height + gap;
            }
            first = false;
        }
        const cams = [...feeds.values()].filter(f => f.kind === "camera").sort((a, b) => a.order - b.order);
        if (l.cameras) {
            // From where they were dragged, left to right, then a row below.
            let x = l.cameras.x;
            let y = l.cameras.y;
            let rowHeight = 0;
            for (const f of cams) {
                const width = f.box.offsetWidth;
                if (x + width > window.innerWidth && x > l.cameras.x) {
                    x = l.cameras.x;
                    y += rowHeight + gap;
                    rowHeight = 0;
                }
                f.box.style.left = `${Math.round(x)}px`;
                f.box.style.top = `${Math.round(y)}px`;
                x += width + gap;
                rowHeight = Math.max(rowHeight, f.box.offsetHeight);
            }
            return;
        }
        let x = left ? margin : window.innerWidth - margin;
        let rowHeight = 0;
        for (const f of cams) {
            const width = f.box.offsetWidth;
            const height = f.box.offsetHeight;
            const room = left ? window.innerWidth - margin - x : x - margin;
            if (room < width && rowHeight) {
                // A new row above.
                bottom -= rowHeight + gap;
                x = left ? margin : window.innerWidth - margin;
                rowHeight = 0;
            }
            f.box.style.left = `${left ? x : x - width}px`;
            f.box.style.top = `${bottom - height}px`;
            x += left ? width + gap : -(width + gap);
            rowHeight = Math.max(rowHeight, height);
        }
    }

    async function frame(m: any) {
        const kind = m.kind === "camera" ? "camera" : "stream";
        const f = feeds.get(m.id) ?? make(m.id, kind);
        if (f.drawing) return;
        f.drawing = true;
        try {
            const bytes = Uint8Array.from(atob(m.data), c => c.charCodeAt(0));
            const picture = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
            const size = m.size as number;
            f.aspect = picture.height / picture.width;
            const height = Math.round(widthOf(f) * f.aspect);
            if (f.canvas.width !== picture.width || f.canvas.height !== picture.height) {
                f.canvas.width = picture.width;
                f.canvas.height = picture.height;
            }
            f.ctx.drawImage(picture, 0, 0);
            picture.close();
            f.head.textContent = `* ${m.name}`;
            f.last = Date.now();
            if (f.size !== size || f.height !== height) {
                f.size = size;
                f.height = height;
                layout();
            }
        } catch {
            // A broken frame is skipped.
        } finally {
            f.drawing = false;
        }
    }

    w.dcStream = (m: any) => {
        if (!m) return;
        if (m.corner && m.corner !== corner) {
            corner = m.corner;
            layout();
        }
        if (m.type === "off") {
            for (const id of [...feeds.keys()]) drop(id);
            return;
        }
        if (m.type === "gone") return drop(m.id);
        if (m.type === "hint") {
            const id = "hint";
            const f = feeds.get(id) ?? make(id, "hint");
            f.head.textContent = `* ${m.name}`;
            f.canvas.replaceWith(Object.assign(document.createElement("div"), { className: "ov-stream-hint", textContent: m.text }));
            f.size = m.size;
            f.last = Date.now();
            layout();
            setTimeout(() => {
                if (feeds.get(id) === f) drop(id);
            }, 8000);
            return;
        }
        if (m.type === "frame") {
            // A real picture replaces the hint.
            if (feeds.has("hint") && m.kind !== "camera") drop("hint");
            void frame(m);
        }
    };

    // A picture that stopped coming (you stopped watching, the camera went off).
    setInterval(() => {
        for (const [id, f] of feeds) if (f.kind !== "hint" && !id.startsWith("sample") && Date.now() - f.last > 3000) drop(id);
    }, 1000);

    w.dcStreamRelayout = layout;

    // Stand-ins while arranging (MOVE THINGS), for whatever isn't showing.
    function standIn(id: string, kind: "stream" | "camera", name: string, size: number, aspect: number) {
        const f = make(id, kind);
        f.size = size;
        f.aspect = aspect;
        f.canvas.width = 16;
        f.canvas.height = Math.round(16 * aspect);
        f.ctx.fillStyle = "#333";
        f.ctx.fillRect(0, 0, f.canvas.width, f.canvas.height);
        f.head.textContent = `* ${name}`;
    }
    w.dcStreamSamples = (on: boolean) => {
        if (on) {
            const kinds = new Set([...feeds.values()].map(f => f.kind));
            if (!kinds.has("stream") && !kinds.has("hint")) standIn("sample-stream", "stream", "A stream", 480, 9 / 16);
            if (!kinds.has("camera")) {
                standIn("sample-cam1", "camera", "A camera", 192, 3 / 4);
                standIn("sample-cam2", "camera", "Another", 192, 3 / 4);
            }
        } else {
            for (const id of [...feeds.keys()]) if (id.startsWith("sample")) drop(id);
        }
        layout();
    };
    window.addEventListener("resize", layout);
}
