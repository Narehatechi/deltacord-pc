/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The pictures, GIFs and stickers in a message, for the overlay's chat and popups. Works on Discord's
 * own message records and on raw gateway messages (Deltacord for Phoenix), whichever spelling.
 */

export interface Media {
    kind: "image" | "video";
    url: string;
    width: number;
    height: number;
}

const pick = (o: any, ...keys: string[]) => {
    for (const k of keys) if (o?.[k]) return o[k];
    return undefined;
};

/** Up to four, with their sizes (guessed when Discord doesn't say). */
export function mediaOf(m: any): { media: Media[]; spoilers: number; onlyLink: boolean; } {
    const media: Media[] = [];
    let spoilers = 0;
    for (const a of m?.attachments ?? []) {
        const type = String(pick(a, "content_type", "contentType") ?? "");
        const name = String(a.filename ?? "");
        if (name.startsWith("SPOILER_") || a.spoiler) {
            spoilers++;
            continue;
        }
        const width = Number(a.width) || 320;
        const height = Number(a.height) || 240;
        if (type.startsWith("image/") || /\.(png|jpe?g|gif|webp|avif)$/i.test(name)) {
            // GIFs straight from the CDN so they move; other pictures through Discord's resizer, small.
            const gif = type === "image/gif" || /\.gif$/i.test(name);
            const proxy = pick(a, "proxy_url", "proxyURL", "url");
            const url = gif ? pick(a, "url", "proxy_url", "proxyURL") : `${proxy}${String(proxy).includes("?") ? "&" : "?"}width=${Math.min(width, 480)}&height=${Math.round(Math.min(width, 480) * height / width)}`;
            media.push({ kind: "image", url, width, height });
        } else if (type.startsWith("video/") && (a.size ?? 0) < 25 * 1024 * 1024) {
            media.push({ kind: "video", url: pick(a, "proxy_url", "proxyURL", "url"), width, height });
        }
    }
    let onlyLink = false;
    const text = String(m?.content ?? "").trim();
    for (const e of m?.embeds ?? []) {
        const type = e.type;
        const video = e.video;
        const image = e.image ?? (type === "image" || type === "gifv" ? e.thumbnail : undefined);
        // Tenor and GIPHY GIFs are little looping videos.
        if (type === "gifv" && video) {
            const url = pick(video, "proxy_url", "proxyURL", "url");
            if (url) media.push({ kind: "video", url, width: Number(video.width) || 320, height: Number(video.height) || 240 });
        } else if (image) {
            const url = pick(image, "proxy_url", "proxyURL", "url");
            if (url) media.push({ kind: "image", url, width: Number(image.width) || 320, height: Number(image.height) || 240 });
        } else continue;
        const link = e.url;
        if (link && text === link) onlyLink = true;
    }
    for (const s of pick(m, "sticker_items", "stickerItems", "stickers") ?? []) {
        // Lottie (format 3) can't be drawn as a picture.
        const format = Number(pick(s, "format_type", "formatType"));
        if (format === 3) continue;
        media.push({ kind: "image", url: `https://media.discordapp.net/stickers/${s.id}.${format === 4 ? "gif" : "png"}?size=160`, width: 80, height: 80 });
    }
    return { media: media.slice(0, 4), spoilers, onlyLink };
}
