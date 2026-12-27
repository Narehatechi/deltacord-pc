/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The video corner of Deltacord's overlay: the stream you're watching in a big Deltarune box in the
 * bottom-right corner, and everyone's cameras as small boxes in a row above it (or wherever they were
 * dragged in MOVE THINGS). The video comes live from Discord's window over a WebRTC connection on
 * this PC, so it plays as smoothly as in Discord. Self-contained: shipped into the overlay page as source.
 */

export function streamPage() {
    const w = window as unknown as Record<string, any>;
    const layer = (document.querySelector(".dc-ov-layer") ?? document.body) as HTMLElement;
    const send = (action: unknown) => console.log("dc-overlay:" + JSON.stringify(action));

    interface Feed {
        box: HTMLDivElement;
        head: HTMLDivElement;
        video: HTMLVideoElement;
        kind: "stream" | "camera" | "hint";
        /** The width Discord's side asked for, and height ÷ width of the picture. */
        size: number;
        aspect: number;
        order: number;
        pc?: RTCPeerConnection;
    }
    const feeds = new Map<string, Feed>();
    let corner = "bottom-right";
    let order = 0;

    function make(id: string, kind: Feed["kind"]): Feed {
        const box = document.createElement("div");
        box.className = `ov-stream ov-video-${kind} dc-stream-hidden`;
        const head = document.createElement("div");
        head.className = "ov-stream-head";
        const video = document.createElement("video");
        video.className = "ov-stream-picture";
        video.muted = true;
        video.autoplay = true;
        video.playsInline = true;
        box.append(head, video);
        layer.append(box);
        const f: Feed = { box, head, video, kind, size: kind === "camera" ? 144 : 320, aspect: kind === "camera" ? 3 / 4 : 9 / 16, order: order++ };
        feeds.set(id, f);
        video.addEventListener("resize", () => {
            if (!video.videoWidth || !video.videoHeight) return;
            const aspect = video.videoHeight / video.videoWidth;
            if (Math.abs(aspect - f.aspect) > 0.01) {
                f.aspect = aspect;
                layout();
            }
        });
        return f;
    }

    function drop(id: string) {
        const f = feeds.get(id);
        if (!f) return;
        feeds.delete(id);
        f.pc?.close();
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
        const width = widthOf(f);
        f.box.style.width = `${width + 4}px`;
        if (f.kind === "hint") return;
        f.video.style.width = `${width}px`;
        f.video.style.height = `${Math.round(width * f.aspect)}px`;
    }

    /** Stacks everything in the corner (or where it was dragged), on whole pixels: the stream at the bottom, cameras above. */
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
                const top = Math.round(Math.min(window.innerHeight - height, l.stream.y));
                f.box.style.left = `${Math.round(Math.min(window.innerWidth - width, l.stream.x))}px`;
                f.box.style.top = `${top}px`;
                bottom = top - gap;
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

    const shownSoon = (f: Feed) => requestAnimationFrame(() => requestAnimationFrame(() => f.box.classList.remove("dc-stream-hidden")));

    /** Discord's window offers a video; the answer goes back through the overlay's console line. */
    async function offer(m: any) {
        const old = feeds.get(m.id);
        old?.pc?.close();
        const f = old ?? make(m.id, m.kind === "camera" ? "camera" : "stream");
        f.head.textContent = `* ${m.name}`;
        f.size = m.size;
        const pc = new RTCPeerConnection({ iceServers: [] });
        f.pc = pc;
        pc.ontrack = e => {
            f.video.srcObject = e.streams[0] ?? new MediaStream([e.track]);
            void f.video.play().catch(() => { });
        };
        pc.onconnectionstatechange = () => {
            if (pc.connectionState === "failed" && f.pc === pc) send({ type: "rtc-retry", id: m.id });
        };
        try {
            await pc.setRemoteDescription({ type: "offer", sdp: m.sdp });
            await pc.setLocalDescription(await pc.createAnswer());
            // The whole answer at once (every way to connect included): it's all on this PC, so it's quick.
            await new Promise<void>(done => {
                if (pc.iceGatheringState === "complete") return done();
                const t = setTimeout(done, 1500);
                pc.addEventListener("icegatheringstatechange", () => {
                    if (pc.iceGatheringState !== "complete") return;
                    clearTimeout(t);
                    done();
                });
            });
            if (f.pc !== pc) return;
            send({ type: "rtc-answer", id: m.id, sdp: pc.localDescription?.sdp });
        } catch {
            send({ type: "rtc-retry", id: m.id });
        }
        layout();
        shownSoon(f);
    }

    w.dcStream = (m: any) => {
        if (!m) return;
        if (m.corner && m.corner !== corner) {
            corner = m.corner;
            layout();
        }
        switch (m.type) {
            case "off":
                for (const id of [...feeds.keys()]) if (!id.startsWith("sample")) drop(id);
                return;
            case "gone":
                return drop(m.id);
            case "offer":
                if (feeds.has("hint") && m.kind !== "camera") drop("hint");
                return void offer(m);
            case "meta": {
                const f = feeds.get(m.id);
                if (!f) return;
                f.head.textContent = `* ${m.name}`;
                if (f.size !== m.size) {
                    f.size = m.size;
                    layout();
                }
                return;
            }
            case "hint": {
                const id = "hint";
                const f = feeds.get(id) ?? make(id, "hint");
                f.head.textContent = `* ${m.name}`;
                if (f.video.isConnected) f.video.replaceWith(Object.assign(document.createElement("div"), { className: "ov-stream-hint", textContent: m.text }));
                f.size = m.size;
                layout();
                shownSoon(f);
                setTimeout(() => {
                    if (feeds.get(id) === f) drop(id);
                }, 8000);
            }
        }
    };

    w.dcStreamRelayout = layout;
    window.addEventListener("resize", layout);

    // Stand-ins while arranging (MOVE THINGS), for whatever isn't showing.
    function standIn(id: string, kind: "stream" | "camera", name: string) {
        const f = make(id, kind);
        f.head.textContent = `* ${name}`;
        f.video.style.background = "#333";
        shownSoon(f);
    }
    w.dcStreamSamples = (on: boolean) => {
        if (on) {
            const kinds = new Set([...feeds.values()].map(f => f.kind));
            if (!kinds.has("stream") && !kinds.has("hint")) standIn("sample-stream", "stream", "A stream");
            if (!kinds.has("camera")) {
                standIn("sample-cam1", "camera", "A camera");
                standIn("sample-cam2", "camera", "Another");
            }
        } else {
            for (const id of [...feeds.keys()]) if (id.startsWith("sample")) drop(id);
        }
        layout();
    };
}
