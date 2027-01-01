// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { scrypt, timingSafeEqual } from "node:crypto";

export function base64url(bytes: Uint8Array): string {
	return btoa(String.fromCharCode(...bytes))
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");
}

/** 256 random bits. Used for session cookies and emailed links. */
export function randomToken(): string {
	return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

/** Tokens are stored only as hashes, so a database leak does not leak logins. */
export async function hashToken(token: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
	return base64url(new Uint8Array(digest));
}

export function newId(prefix: string): string {
	return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
}

// ── Passwords ──────────────────────────────────────────────────────

// An OWASP-recommended scrypt setting. N is kept at 2^14 (16 MB) because a
// Worker isolate has 128 MB shared between concurrent requests.
const SCRYPT = { N: 16384, r: 8, p: 5 };
const KEY_LENGTH = 32;

function derive(password: string, salt: Uint8Array, params: typeof SCRYPT): Promise<Uint8Array> {
	return new Promise((resolve, reject) => {
		scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, { ...params, maxmem: 64 * 1024 * 1024 }, (err, key) =>
			err ? reject(err) : resolve(new Uint8Array(key)),
		);
	});
}

const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16));
const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export async function hashPassword(password: string): Promise<string> {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const key = await derive(password, salt, SCRYPT);
	return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${toHex(salt)}$${toHex(key)}`;
}

/**
 * Check a password. With no stored hash it still does the full work, so the
 * response time does not reveal whether an account exists.
 */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
	if (!stored) {
		await derive(password, new Uint8Array(16), SCRYPT);
		return false;
	}
	const [scheme, N, r, p, salt, expected] = stored.split("$");
	if (scheme !== "scrypt" || !salt || !expected) return false;
	const key = await derive(password, fromHex(salt), { N: Number(N), r: Number(r), p: Number(p) });
	const want = fromHex(expected);
	return want.length === key.length && timingSafeEqual(key, want);
}
