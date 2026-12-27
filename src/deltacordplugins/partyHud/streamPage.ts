/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The stream corner of Deltacord's overlay: a Deltarune box in the bottom-right corner showing the
 * stream (or camera) you're watching in Discord. Discord's window sends it the picture, frame by
 * frame. Self-contained: it's shipped into the overlay page as source.
 */

export function streamPage() {
    const w = window as unknown as Record<string, unknown>;
    const box = document.createElement("div");
    box.className = "ov-stream dc-stream-hidden";
    const head = document.createElement("div");
    head.className = "ov-stream-head";
    const canvas = document.createElement("canvas");
    canvas.className = "ov-stream-picture";
    const hint = document.createElement("div");
    hint.className = "ov-stream-hint";
    box.append(head, canvas, hint);
    (document.querySelector(".dc-ov-layer") ?? document.body).append(box);
    const ctx = canvas.getContext("2d")!;

    let lastFrame = 0;
    let hintTimer: ReturnType<typeof setTimeout> | undefined;
    let drawing = false;

    const place = (size: number, height: number, corner: string) => {
        // On whole pixels, 24px from the corner (the bottom-left one if the party is in the bottom-right).
        const left = corner === "bottom-left";
        box.style.width = `${size + 8}px`;
        box.style.left = left ? "24px" : `${window.innerWidth - size - 8 - 24}px`;
        box.style.top = `${window.innerHeight - height - 24}px`;
    };

    const show = (on: boolean) => box.classList.toggle("dc-stream-hidden", !on);

    w.dcStream = async (m: any) => {
        if (!m) return;
        if (m.type === "off") {
            show(false);
            return;
        }
        if (m.type === "hint") {
            canvas.style.display = "none";
            head.textContent = `* ${m.name}`;
            hint.textContent = m.text;
            hint.style.display = "";
            show(true);
            requestAnimationFrame(() => place(m.size, box.offsetHeight, m.corner));
            clearTimeout(hintTimer);
            hintTimer = setTimeout(() => {
                if (Date.now() - lastFrame > 1500) show(false);
            }, 8000);
            return;
        }
        if (m.type !== "frame" || drawing) return;
        drawing = true;
        try {
            const bytes = Uint8Array.from(atob(m.data), c => c.charCodeAt(0));
            const picture = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
            const size = m.size as number;
            const height = Math.round(size * picture.height / picture.width);
            if (canvas.width !== picture.width || canvas.height !== picture.height) {
                canvas.width = picture.width;
                canvas.height = picture.height;
            }
            canvas.style.width = `${size}px`;
            canvas.style.height = `${height}px`;
            ctx.drawImage(picture, 0, 0);
            picture.close();
            canvas.style.display = "";
            hint.style.display = "none";
            head.textContent = `* ${m.name}`;
            lastFrame = Date.now();
            show(true);
            place(size, box.offsetHeight, m.corner);
        } catch {
            // A broken frame is skipped.
        } finally {
            drawing = false;
        }
    };

    // The stream stopped coming (you stopped watching, or Discord stopped drawing it).
    setInterval(() => {
        if (lastFrame && Date.now() - lastFrame > 3000 && canvas.style.display !== "none" && !box.classList.contains("dc-stream-hidden")) show(false);
    }, 1000);
}
