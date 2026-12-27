/*
 * Deltacord for Phoenix
 * Copyright (c) 2026 Narehatechi and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The local certificate authority. Phoenix talks to Discord over HTTPS, so to read and change that
 * traffic on this PC the proxy shows Phoenix certificates signed by a CA made here, on this PC, and
 * trusted only by you.
 *
 * The CA is name-constrained: it can only vouch for Discord's own domains (discord.com, discord.gg,
 * discordapp.com, discordapp.net). Even if someone stole its key, Windows would refuse it for your
 * bank, your email or any other site.
 *
 * Certificates are written by hand in DER (the format X.509 uses) so nothing extra is needed.
 */

import { createHash, createPrivateKey, generateKeyPairSync, KeyObject, randomBytes, sign, X509Certificate } from "crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";

export const DISCORD_DOMAINS = ["discord.com", "discord.gg", "discordapp.com", "discordapp.net"];

// ---- DER ----

function len(n: number) {
    if (n < 0x80) return Buffer.from([n]);
    const bytes: number[] = [];
    while (n > 0) {
        bytes.unshift(n & 0xff);
        n >>= 8;
    }
    return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const tlv = (tag: number, ...parts: Buffer[]) => {
    const body = Buffer.concat(parts);
    return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const seq = (...p: Buffer[]) => tlv(0x30, ...p);
const set = (...p: Buffer[]) => tlv(0x31, ...p);
const octets = (b: Buffer) => tlv(0x04, b);
const bits = (b: Buffer, unused = 0) => tlv(0x03, Buffer.from([unused]), b);
const bool = (v: boolean) => tlv(0x01, Buffer.from([v ? 0xff : 0]));
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, "utf8"));
const ia5 = (tag: number, s: string) => tlv(tag, Buffer.from(s, "ascii"));
const ctx = (n: number, ...p: Buffer[]) => tlv(0xa0 | n, ...p);

function int(b: Buffer) {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    b = b.subarray(i);
    return tlv(0x02, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
}

function oid(dotted: string) {
    const parts = dotted.split(".").map(Number);
    const out = [parts[0] * 40 + parts[1]];
    for (const p of parts.slice(2)) {
        const chunk: number[] = [p & 0x7f];
        let v = Math.floor(p / 128);
        while (v > 0) {
            chunk.unshift((v & 0x7f) | 0x80);
            v = Math.floor(v / 128);
        }
        out.push(...chunk);
    }
    return tlv(0x06, Buffer.from(out));
}

function time(d: Date) {
    const p = (n: number) => String(n).padStart(2, "0");
    const y = d.getUTCFullYear();
    const rest = `${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
    return y < 2050 ? tlv(0x17, Buffer.from(String(y).slice(2) + rest)) : tlv(0x18, Buffer.from(String(y) + rest));
}

const name = (common: string) => seq(
    set(seq(oid("2.5.4.10"), utf8("Deltacord"))),
    set(seq(oid("2.5.4.3"), utf8(common)))
);

const ECDSA_SHA256 = seq(oid("1.2.840.10045.4.3.2"));
const ext = (id: string, critical: boolean, value: Buffer) => critical ? seq(oid(id), bool(true), octets(value)) : seq(oid(id), octets(value));

/** The public key's bits, for key identifiers. */
function keyId(spki: Buffer) {
    // SubjectPublicKeyInfo is SEQ { algorithm, BIT STRING }: the hash is of the BIT STRING's contents.
    return createHash("sha1").update(spki.subarray(spki.length - 65)).digest();
}

function certificate(opts: { subject: string; issuer: string; spki: Buffer; signer: KeyObject; days: number; extensions: Buffer[]; }) {
    const now = Date.now();
    const serial = randomBytes(16);
    serial[0] &= 0x7f;
    const tbs = seq(
        ctx(0, int(Buffer.from([2]))),
        int(serial),
        ECDSA_SHA256,
        name(opts.issuer),
        seq(time(new Date(now - 24 * 3600e3)), time(new Date(now + opts.days * 24 * 3600e3))),
        name(opts.subject),
        opts.spki,
        ctx(3, seq(...opts.extensions))
    );
    const signature = sign("sha256", tbs, opts.signer);
    return seq(tbs, ECDSA_SHA256, bits(signature));
}

const pem = (der: Buffer) => `-----BEGIN CERTIFICATE-----\n${der.toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----\n`;

const CA_NAME = "Deltacord for Phoenix (this PC only)";

export interface Authority {
    certPem: string;
    certDer: Buffer;
    keyPem: string;
    /** The CA's SHA-1 thumbprint, which Windows' certificate store shows and certutil takes. */
    thumbprint: string;
}

/** Makes the CA the first time, then loads it from [dir]. */
export function loadAuthority(dir: string): Authority {
    mkdirSync(dir, { recursive: true });
    const certFile = join(dir, "deltacord-phoenix-ca.cer");
    const keyFile = join(dir, "deltacord-phoenix-ca.key");
    if (!existsSync(certFile) || !existsSync(keyFile)) {
        const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
        const spki = publicKey.export({ type: "spki", format: "der" });
        const permitted = DISCORD_DOMAINS.map(d => seq(ia5(0x82, d)));
        const der = certificate({
            subject: CA_NAME,
            issuer: CA_NAME,
            spki,
            signer: privateKey,
            days: 3650,
            extensions: [
                ext("2.5.29.19", true, seq(bool(true), int(Buffer.from([0])))),
                ext("2.5.29.15", true, bits(Buffer.from([0x06]), 1)),
                ext("2.5.29.14", false, octets(keyId(spki))),
                ext("2.5.29.30", true, seq(ctx(0, ...permitted)))
            ]
        });
        writeFileSync(certFile, der);
        writeFileSync(keyFile, privateKey.export({ type: "pkcs8", format: "pem" }) as string, { mode: 0o600 });
    }
    const certDer = readFileSync(certFile);
    const keyPem = readFileSync(keyFile, "utf8");
    const x = new X509Certificate(certDer);
    return { certDer, certPem: pem(certDer), keyPem, thumbprint: x.fingerprint.replace(/:/g, "") };
}

export interface Leaf { certPem: string; keyPem: string; }

/** Makes the certificates for Discord's hosts, one per host, signed by the CA. */
export function leafMaker(ca: Authority) {
    const caKey = createPrivateKey(ca.keyPem);
    const caX = new X509Certificate(ca.certDer);
    const caSpki = caX.publicKey.export({ type: "spki", format: "der" });
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const spki = publicKey.export({ type: "spki", format: "der" });
    const keyPem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    const made = new Map<string, Leaf>();

    return (host: string): Leaf => {
        host = host.toLowerCase();
        const have = made.get(host);
        if (have) return have;
        const der = certificate({
            subject: host,
            issuer: CA_NAME,
            spki,
            signer: caKey,
            days: 300,
            extensions: [
                ext("2.5.29.19", true, seq()),
                ext("2.5.29.15", true, bits(Buffer.from([0x80]), 7)),
                ext("2.5.29.37", false, seq(oid("1.3.6.1.5.5.7.3.1"))),
                ext("2.5.29.17", false, seq(ia5(0x82, host))),
                ext("2.5.29.14", false, octets(keyId(spki))),
                ext("2.5.29.35", false, seq(tlv(0x80, keyId(caSpki))))
            ]
        });
        const leaf = { certPem: pem(der) + ca.certPem, keyPem };
        made.set(host, leaf);
        return leaf;
    };
}

export const isDiscordHost = (host: string) => {
    host = host.toLowerCase().replace(/\.$/, "");
    return DISCORD_DOMAINS.some(d => host === d || host.endsWith("." + d));
};
