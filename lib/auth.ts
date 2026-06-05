/**
 * Minimal single-password session auth.
 *
 * Edge-compatible: uses only Web Crypto (`crypto.subtle`), `TextEncoder`,
 * and `btoa`/`atob` — NO `node:crypto` — because it runs in both `proxy.ts`
 * (Edge runtime) and the login route (Node runtime).
 *
 * A session is a signed, expiring token stored in an httpOnly cookie:
 *   <base64url(JSON {exp})>.<base64url(HMAC-SHA256(AUTH_SECRET, payload))>
 * There is no server-side session store — validity is proven by the signature.
 */
const enc = new TextEncoder();
const dec = new TextDecoder();

export const SESSION_COOKIE = "hb_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

function bytesToB64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/** Sign a fresh session token that expires `ttlSeconds` from now. */
export async function createSessionToken(secret: string, ttlSeconds = SESSION_TTL_SECONDS): Promise<string> {
  const payload = bytesToB64url(
    enc.encode(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + ttlSeconds })),
  );
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(payload));
  return `${payload}.${bytesToB64url(new Uint8Array(sig))}`;
}

/** True only if the token's signature checks out AND it hasn't expired. */
export async function verifySessionToken(secret: string, token: string | undefined | null): Promise<boolean> {
  if (!secret || !token) return false;
  const dot = token.indexOf(".");
  if (dot < 1) return false;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), b64urlToBytes(sig), enc.encode(payload));
    if (!ok) return false;
    const { exp } = JSON.parse(dec.decode(b64urlToBytes(payload))) as { exp?: number };
    return typeof exp === "number" && exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

/**
 * Compare a submitted password to the configured one in constant time
 * (compares HMACs, so neither length nor content leaks through timing).
 */
export async function verifyPassword(input: string, expected: string): Promise<boolean> {
  if (!expected) return false;
  const key = await hmacKey("hb-pw-compare");
  const a = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(input)));
  const b = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(expected)));
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
