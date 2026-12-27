/*
 * Deltacord for Phoenix
 * Copyright (c) 2026 Narehatechi and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The local proxy. Phoenix is started with HTTPS_PROXY pointing here (127.0.0.1 only, so nothing
 * else on your network can use it). For Discord's own hosts it opens the HTTPS itself, so plugins
 * can read and change the API and the gateway; everything else (and Discord's voice servers) goes
 * straight through, untouched and unread.
 */

import { createServer, IncomingHttpHeaders, IncomingMessage, request as httpRequest, ServerResponse } from "http";
import { Agent, request as httpsRequest } from "https";
import { connect as netConnect, Socket } from "net";
import { connect as tlsConnect, createSecureContext, SecureContext, TLSSocket } from "tls";
import { URL } from "url";
import * as zlib from "zlib";

import { Authority, isDiscordHost, leafMaker } from "./ca";
import { Compression, encoder, frame, FrameReader } from "./websocket";

export interface RestCall {
    method: string;
    host: string;
    path: string;
    query: URLSearchParams;
}

/** What plugins can do. Each hook can leave things alone by returning undefined. */
export interface Hooks {
    /** A gateway event from Discord. Return a list to send instead (empty: drop it). */
    dispatch?(msg: GatewayMessage, conn: GatewayConnection): GatewayMessage[] | undefined;
    /** Something Phoenix sends the gateway (read only). */
    sent?(msg: GatewayMessage, conn: GatewayConnection): void;
    /** Whether this API answer should be read (and may be changed) by [rest]. */
    wantsRest?(call: RestCall): boolean;
    rest?(call: RestCall, body: unknown): unknown;
    /** Asked for a file before Discord is: return it to answer from here (deleted pictures). */
    file?(call: RestCall): { type: string; data: Buffer; } | undefined;
    /** Phoenix's sign-in headers, kept in memory to reply from the overlay. */
    headers?(headers: IncomingHttpHeaders): void;
    connections?(list: GatewayConnection[]): void;
}

export interface GatewayMessage { op: number; t?: string | null; s?: number | null; d?: any; }

export interface GatewayConnection {
    id: number;
    host: string;
    /** Sends a message to Discord as if Phoenix had. */
    send(msg: GatewayMessage): void;
    closed: boolean;
}

const upstreamAgent = new Agent({ keepAlive: true, maxSockets: 64 });

function decode(body: Buffer, encoding: string | undefined) {
    switch ((encoding ?? "").toLowerCase()) {
        case "gzip": return zlib.gunzipSync(body);
        case "deflate": return zlib.inflateSync(body);
        case "br": return zlib.brotliDecompressSync(body);
        case "zstd": return (zlib as any).zstdDecompressSync(body) as Buffer;
        default: return body;
    }
}

export interface ProxyLog { (line: string): void; }

export function startProxy(opts: {
    ca: Authority;
    port: number;
    hooks: () => Hooks[];
    log: ProxyLog;
    /** For tests: where "Discord" is, and the certificate it uses. */
    upstream?: { host: string; port: number; ca: string; };
}) {
    const target = (host: string) => opts.upstream
        ? { host: opts.upstream.host, port: opts.upstream.port, servername: host, ca: opts.upstream.ca }
        : { host, port: 443, servername: host };
    const leaf = leafMaker(opts.ca);
    const contexts = new Map<string, SecureContext>();
    const contextFor = (host: string) => {
        let c = contexts.get(host);
        if (!c) {
            const l = leaf(host);
            c = createSecureContext({ cert: l.certPem, key: l.keyPem });
            contexts.set(host, c);
        }
        return c;
    };
    const hooks = opts.hooks;
    let nextId = 1;
    const connections: GatewayConnection[] = [];
    const announce = () => {
        for (const h of hooks()) h.connections?.(connections.filter(c => !c.closed));
    };

    // ---- HTTPS requests to Discord, opened here ----
    const inner = createServer((req, res) => void handle(req, res).catch(e => {
        opts.log(`Request failed: ${e?.message ?? e}`);
        if (!res.headersSent) res.writeHead(502);
        res.end();
    }));
    inner.on("upgrade", (req, socket, head) => gateway(req, socket as Socket, head));
    inner.on("clientError", (_e, socket) => socket.destroy());

    async function handle(req: IncomingMessage, res: ServerResponse) {
        const host = String(req.headers.host ?? "").split(":")[0];
        const url = new URL(req.url ?? "/", `https://${host}`);
        const call: RestCall = { method: req.method ?? "GET", host, path: url.pathname, query: url.searchParams };
        if (req.headers.authorization) for (const h of hooks()) h.headers?.(req.headers);

        for (const h of hooks()) {
            const file = h.file?.(call);
            if (file) {
                req.resume();
                res.writeHead(200, { "content-type": file.type, "content-length": file.data.length, "cache-control": "no-store" });
                return void res.end(file.data);
            }
        }

        const readers = hooks().filter(h => h.wantsRest?.(call));
        const headers = { ...req.headers };
        delete headers["proxy-connection"];
        if (readers.length) headers["accept-encoding"] = "gzip, deflate, br";

        const up = httpsRequest({ ...target(host), method: call.method, path: url.pathname + url.search, headers, agent: opts.upstream ? undefined : upstreamAgent });
        req.pipe(up);
        up.on("error", e => {
            opts.log(`Discord didn't answer ${host}${url.pathname}: ${e.message}`);
            if (!res.headersSent) res.writeHead(502);
            res.end();
        });
        up.on("response", answer => {
            const type = String(answer.headers["content-type"] ?? "");
            if (!readers.length || !type.includes("json") || (answer.statusCode ?? 0) >= 300) {
                res.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
                return void answer.pipe(res);
            }
            const chunks: Buffer[] = [];
            answer.on("data", c => chunks.push(c));
            answer.on("end", () => {
                let out: Buffer;
                try {
                    let body: unknown = JSON.parse(decode(Buffer.concat(chunks), answer.headers["content-encoding"] as string).toString("utf8"));
                    for (const h of readers) {
                        try {
                            const changed = h.rest?.(call, body);
                            if (changed !== undefined) body = changed;
                        } catch (e: any) {
                            opts.log(`A plugin failed on ${url.pathname}: ${e?.message ?? e}`);
                        }
                    }
                    out = Buffer.from(JSON.stringify(body));
                } catch (e: any) {
                    opts.log(`Couldn't read ${url.pathname}: ${e?.message ?? e}`);
                    out = decode(Buffer.concat(chunks), answer.headers["content-encoding"] as string);
                }
                const h: Record<string, string | string[]> = {};
                for (const [k, v] of Object.entries(answer.headers)) {
                    if (v === undefined || ["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive"].includes(k)) continue;
                    h[k] = v;
                }
                h["content-length"] = String(out.length);
                res.writeHead(answer.statusCode ?? 200, h);
                res.end(out);
            });
            answer.on("error", () => res.destroy());
        });
    }

    // ---- The gateway ----
    function gateway(req: IncomingMessage, client: Socket, head: Buffer) {
        const host = String(req.headers.host ?? "").split(":")[0];
        const url = new URL(req.url ?? "/", `https://${host}`);
        const encoding = url.searchParams.get("encoding") ?? "json";
        const compress = (url.searchParams.get("compress") ?? "none") as Compression;
        // ETF (Discord's binary format) or an unknown compression: passed through as it is.
        const readable = encoding === "json" && ["zstd-stream", "zlib-stream", "none"].includes(compress);
        if (readable) url.searchParams.delete("compress");

        const lines = [`GET ${url.pathname}${url.search} HTTP/1.1`];
        for (let i = 0; i < req.rawHeaders.length; i += 2) {
            const k = req.rawHeaders[i];
            if (readable && k.toLowerCase() === "sec-websocket-extensions") continue;
            if (k.toLowerCase() === "proxy-connection") continue;
            lines.push(`${k}: ${req.rawHeaders[i + 1]}`);
        }
        const up = tlsConnect({ ...target(host), ALPNProtocols: ["http/1.1"] });
        up.write(lines.join("\r\n") + "\r\n\r\n");
        if (head.length) up.write(head);
        up.on("error", () => client.destroy());
        client.on("error", () => up.destroy());

        const conn: GatewayConnection = {
            id: nextId++,
            host,
            closed: false,
            send(msg) {
                if (conn.closed) return;
                up.write(frame(1, Buffer.from(JSON.stringify(msg)), true));
            }
        };

        let answered = false;
        let pending = Buffer.alloc(0);
        const fromDiscord = new FrameReader();
        const fromPhoenix = new FrameReader();
        const encode = encoder(compress);
        let parts: Buffer[] = [];
        let partOp = 0;

        const finish = () => {
            if (conn.closed) return;
            conn.closed = true;
            client.destroy();
            up.destroy();
            announce();
        };
        up.on("close", finish);
        client.on("close", finish);

        const deliverRaw = (json: Buffer) => {
            client.write(compress === "none" ? frame(1, json, false) : frame(2, encode(json), false));
        };
        const deliver = (msg: GatewayMessage) => deliverRaw(Buffer.from(JSON.stringify(msg)));

        const fromServer = (payload: Buffer, op: number) => {
            let text: string;
            try {
                // Per-message compression (asked for in IDENTIFY): each binary message is a whole zlib stream.
                text = op === 2 ? zlib.inflateSync(payload).toString("utf8") : payload.toString("utf8");
            } catch {
                text = payload.toString("utf8");
            }
            let msg: GatewayMessage;
            try {
                msg = JSON.parse(text);
            } catch {
                return deliverRaw(Buffer.from(text));
            }
            let out: GatewayMessage[] = [msg];
            if (msg.op === 0) {
                for (const h of hooks()) {
                    if (!h.dispatch) continue;
                    const next: GatewayMessage[] = [];
                    for (const m of out) {
                        try {
                            next.push(...(h.dispatch(m, conn) ?? [m]));
                        } catch (e: any) {
                            opts.log(`A plugin failed on ${m.t}: ${e?.message ?? e}`);
                            next.push(m);
                        }
                    }
                    out = next;
                }
            }
            for (const m of out) deliver(m);
        };

        up.on("data", (chunk: Buffer) => {
            if (!answered) {
                pending = Buffer.concat([pending, chunk]);
                const end = pending.indexOf("\r\n\r\n");
                if (end < 0) return;
                answered = true;
                const headText = pending.subarray(0, end).toString("latin1");
                client.write(pending.subarray(0, end + 4));
                chunk = pending.subarray(end + 4);
                if (!/^HTTP\/1\.1 101/.test(headText)) {
                    if (chunk.length) client.write(chunk);
                    return void up.pipe(client);
                }
                connections.push(conn);
                announce();
                if (!chunk.length) return;
            }
            if (!readable) return void client.write(chunk);
            for (const f of fromDiscord.push(chunk)) {
                if (f.opcode >= 8) {
                    client.write(f.raw);
                    continue;
                }
                if (f.opcode !== 0) {
                    parts = [];
                    partOp = f.opcode;
                }
                parts.push(f.payload);
                if (!f.fin) continue;
                const payload = Buffer.concat(parts);
                parts = [];
                fromServer(payload, partOp);
            }
        });

        client.on("data", (chunk: Buffer) => {
            if (!readable || !answered) return void up.write(chunk);
            // Passed on frame by frame, so messages from the overlay never land in the middle of one.
            for (const f of fromPhoenix.push(chunk)) {
                up.write(f.raw);
                if (f.opcode === 1 && f.fin) {
                    try {
                        const msg = JSON.parse(f.payload.toString("utf8"));
                        for (const h of hooks()) h.sent?.(msg, conn);
                    } catch {
                        // Not JSON.
                    }
                }
            }
        });
    }

    // ---- The proxy itself ----
    const server = createServer((req, res) => {
        // Plain-HTTP proxying (rare): passed through.
        try {
            const url = new URL(req.url ?? "");
            const up = httpRequest({ host: url.hostname, port: url.port || 80, path: url.pathname + url.search, method: req.method, headers: req.headers }, answer => {
                res.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
                answer.pipe(res);
            });
            up.on("error", () => {
                if (!res.headersSent) res.writeHead(502);
                res.end();
            });
            req.pipe(up);
        } catch {
            res.writeHead(400);
            res.end();
        }
    });

    server.on("connect", (req: IncomingMessage, socket: Socket, head: Buffer) => {
        const [host, portText] = String(req.url ?? "").split(":");
        const port = Number(portText) || 443;
        socket.on("error", () => { });
        if (isDiscordHost(host) && port === 443) {
            socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
            if (head.length) socket.unshift(head);
            const tls = new TLSSocket(socket, {
                isServer: true,
                secureContext: contextFor(host),
                SNICallback: (name, cb) => cb(null, contextFor(isDiscordHost(name) ? name : host)),
                ALPNProtocols: ["http/1.1"]
            });
            tls.on("error", () => socket.destroy());
            inner.emit("connection", tls);
            return;
        }
        // Not Discord (or Discord's voice servers): a plain tunnel, never opened.
        const up = netConnect(port, host, () => {
            socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
            if (head.length) up.write(head);
            up.pipe(socket);
            socket.pipe(up);
        });
        up.on("error", () => socket.destroy());
        socket.on("close", () => up.destroy());
    });

    return new Promise<{ close(): void; port: number; }>((resolve, reject) => {
        server.once("error", reject);
        server.listen(opts.port, "127.0.0.1", () => {
            const a = server.address();
            resolve({ port: typeof a === "object" && a ? a.port : opts.port, close: () => server.close() });
        });
    });
}
