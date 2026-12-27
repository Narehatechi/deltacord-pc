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
        size: number;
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
        const f: Feed = { box, head, canvas, ctx: canvas.getContext("2d")!, kind, size: 0, height: 0, last: Date.now(), drawing: false, order: order++ };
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

    /** Stacks everything in the corner, on whole pixels: the stream (or hint) at the bottom, cameras above. */
    function layout() {
        const left = corner === "bottom-left";
        const margin = 24;
        const gap = 8;
        let bottom = window.innerHeight - margin;
        const big = [...feeds.values()].filter(f => f.kind !== "camera").sort((a, b) => a.order - b.order);
        for (const f of big) {
            const height = f.box.offsetHeight;
            const width = f.box.offsetWidth;
            f.box.style.left = `${left ? margin : window.innerWidth - margin - width}px`;
            f.box.style.top = `${bottom - height}px`;
            bottom -= height + gap;
        }
        const cams = [...feeds.values()].filter(f => f.kind === "camera").sort((a, b) => a.order - b.order);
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
            const height = Math.round(size * picture.height / picture.width);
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
                f.canvas.style.width = `${size}px`;
                f.canvas.style.height = `${height}px`;
                f.box.style.width = `${size + 8}px`;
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
            f.box.style.width = `${m.size + 8}px`;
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
        for (const [id, f] of feeds) if (f.kind !== "hint" && Date.now() - f.last > 3000) drop(id);
    }, 1000);
    window.addEventListener("resize", layout);
}
