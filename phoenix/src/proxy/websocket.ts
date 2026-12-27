/*
 * Deltacord for Phoenix
 * Copyright (c) 2026 Narehatechi and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * WebSocket frames and the gateway's compression, written out by hand so the proxy can read
 * Discord's gateway and hand Phoenix the result in exactly the form it asked for.
 */

import { randomBytes } from "crypto";

export interface Frame {
    fin: boolean;
    opcode: number;
    payload: Buffer;
    /** The frame exactly as it came, to pass on untouched. */
    raw: Buffer;
}

/** Cuts a byte stream into WebSocket frames (masked or not). */
export class FrameReader {
    private buf: Buffer = Buffer.alloc(0);

    push(chunk: Buffer): Frame[] {
        this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
        const out: Frame[] = [];
        for (; ;) {
            const b = this.buf;
            if (b.length < 2) break;
            const fin = (b[0] & 0x80) !== 0;
            const opcode = b[0] & 0x0f;
            const masked = (b[1] & 0x80) !== 0;
            let size = b[1] & 0x7f;
            let at = 2;
            if (size === 126) {
                if (b.length < 4) break;
                size = b.readUInt16BE(2);
                at = 4;
            } else if (size === 127) {
                if (b.length < 10) break;
                size = Number(b.readBigUInt64BE(2));
                at = 10;
            }
            const maskAt = at;
            if (masked) at += 4;
            if (b.length < at + size) break;
            let payload = Buffer.from(b.subarray(at, at + size));
            if (masked) {
                const mask = b.subarray(maskAt, maskAt + 4);
                for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
            }
            out.push({ fin, opcode, payload, raw: Buffer.from(b.subarray(0, at + size)) });
            this.buf = b.subarray(at + size);
        }
        return out;
    }
}

/** One whole frame. Frames to the server must be masked; frames to the client must not. */
export function frame(opcode: number, payload: Buffer, mask: boolean) {
    const n = payload.length;
    const head = n < 126 ? Buffer.alloc(2) : n < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    if (n < 126) head[1] = n;
    else if (n < 65536) {
        head[1] = 126;
        head.writeUInt16BE(n, 2);
    } else {
        head[1] = 127;
        head.writeBigUInt64BE(BigInt(n), 2);
    }
    if (!mask) return Buffer.concat([head, payload]);
    head[1] |= 0x80;
    const key = randomBytes(4);
    const body = Buffer.from(payload);
    for (let i = 0; i < body.length; i++) body[i] ^= key[i & 3];
    return Buffer.concat([head, key, body]);
}

/**
 * The compression Phoenix asked the gateway for. The proxy asks Discord for none, reads the plain
 * JSON, and puts it back into this form. Both kinds are written with uncompressed blocks (stored
 * deflate blocks, raw zstd blocks): every decoder reads those, it costs no CPU, and the traffic
 * only goes from the proxy to Phoenix on this PC, so its size doesn't matter.
 */
export type Compression = "zstd-stream" | "zlib-stream" | "none";

export function encoder(kind: Compression) {
    let started = false;
    if (kind === "zstd-stream") {
        return (json: Buffer) => {
            const parts: Buffer[] = [];
            if (!started) {
                started = true;
                // Magic number, then a frame header: no content size, no checksum, a 128 KiB window.
                parts.push(Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x00, (17 - 10) << 3]));
            }
            // The frame never ends; each message is some more raw blocks (at most 128 KiB each).
            for (let at = 0; at < json.length || at === 0; at += 131072) {
                const piece = json.subarray(at, at + 131072);
                const head = Buffer.alloc(3);
                head.writeUIntLE(piece.length << 3, 0, 3);
                parts.push(head, piece);
                if (!json.length) break;
            }
            return Buffer.concat(parts);
        };
    }
    if (kind === "zlib-stream") {
        return (json: Buffer) => {
            const parts: Buffer[] = [];
            if (!started) {
                started = true;
                parts.push(Buffer.from([0x78, 0x01]));
            }
            for (let at = 0; at < json.length; at += 65535) {
                const piece = json.subarray(at, at + 65535);
                const head = Buffer.alloc(5);
                head[0] = 0;
                head.writeUInt16LE(piece.length, 1);
                head.writeUInt16LE(~piece.length & 0xffff, 3);
                parts.push(head, piece);
            }
            // An empty stored block: the 00 00 FF FF that ends every gateway message.
            parts.push(Buffer.from([0, 0, 0, 0xff, 0xff]));
            return Buffer.concat(parts);
        };
    }
    return (json: Buffer) => json;
}
