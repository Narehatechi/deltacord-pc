/*
 * Deltacord for Phoenix
 * Copyright (c) 2026 Narehatechi and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/** The app's icon: a pixel-art SOUL, drawn on whole pixels and written as a PNG by hand. */

import { deflateSync } from "zlib";

const HEART = [
    ".XX...XX.",
    "XXXX.XXXX",
    "XXXXXXXXX",
    "XXXXXXXXX",
    ".XXXXXXX.",
    "..XXXXX..",
    "...XXX...",
    "....X...."
];

const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});
function crc(buf: Buffer) {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
}

/** A [size]×[size] PNG of the SOUL, each heart pixel a whole square of screen pixels. */
export function heartPng(size: number, color: [number, number, number] = [255, 0, 0]) {
    const cols = HEART[0].length;
    const rows = HEART.length;
    const cell = Math.max(1, Math.floor(size / (cols + 1)));
    const ox = Math.floor((size - cols * cell) / 2);
    const oy = Math.floor((size - rows * cell) / 2);
    const raw = Buffer.alloc((size * 4 + 1) * size);
    for (let y = 0; y < size; y++) {
        raw[y * (size * 4 + 1)] = 0;
        for (let x = 0; x < size; x++) {
            const hx = Math.floor((x - ox) / cell);
            const hy = Math.floor((y - oy) / cell);
            const on = x >= ox && y >= oy && hx < cols && hy < rows && HEART[hy]?.[hx] === "X";
            const at = y * (size * 4 + 1) + 1 + x * 4;
            if (on) {
                raw[at] = color[0];
                raw[at + 1] = color[1];
                raw[at + 2] = color[2];
                raw[at + 3] = 255;
            }
        }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk("IHDR", ihdr),
        chunk("IDAT", deflateSync(raw)),
        chunk("IEND", Buffer.alloc(0))
    ]);
}
