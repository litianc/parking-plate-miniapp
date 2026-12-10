import type { BlockedDeviceRecord, CarSettings, Env } from './types';

export const ADMIN_COOKIE_NAME = 'i8_admin_session';
export const THIRTY_DAYS_SECONDS = 30 * 24 * 60 * 60;
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

const encoder = new TextEncoder();

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromBase64Url(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function generateRandomToken(byteLength = 18): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export async function sha256Bytes(input: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return new Uint8Array(digest);
}

export async function sha256Hex(input: string): Promise<string> {
  return toHex(await sha256Bytes(input));
}

export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export async function constantTimeEqualStrings(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  return constantTimeEqualBytes(ha, hb);
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(`parking-plate-hmac:${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export async function signHmac(secret: string, payload: string): Promise<string> {
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return toBase64Url(new Uint8Array(sig));
}

export async function verifyHmac(secret: string, payload: string, signatureB64Url: string): Promise<boolean> {
  const expected = await signHmac(secret, payload);
  return constantTimeEqualStrings(expected, signatureB64Url);
}

export async function createAdminSessionToken(adminPassword: string, now = Date.now()): Promise<string> {
  const payloadObj = {
    role: 'admin',
    iat: Math.floor(now / 1000),
    exp: Math.floor(now / 1000) + SESSION_TTL_SECONDS,
    nonce: generateRandomToken(8),
  };
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payloadObj)));
  const sig = await signHmac(adminPassword, payloadB64);
  return `${payloadB64}.${sig}`;
}

export async function verifyAdminSessionToken(
  token: string | undefined,
  adminPassword: string | undefined,
  now = Date.now(),
): Promise<boolean> {
  if (!token || !adminPassword) {
    return false;
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return false;
  }
  const [payloadB64, sig] = parts;
  if (!payloadB64 || !sig) {
    return false;
  }
  const validSig = await verifyHmac(adminPassword, payloadB64, sig);
  if (!validSig) {
    return false;
  }
  const rawBytes = fromBase64Url(payloadB64);
  if (!rawBytes) {
    return false;
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as {
      role?: string;
      exp?: number;
    };
    if (parsed.role !== 'admin' || typeof parsed.exp !== 'number') {
      return false;
    }
    return parsed.exp > Math.floor(now / 1000);
  } catch {
    return false;
  }
}

export function parseCookie(header: string | null, name: string): string | undefined {
  if (!header) {
    return undefined;
  }
  const cookies = header.split(';');
  for (const part of cookies) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

export function buildAdminSessionCookie(token: string, requestUrl: string): string {
  const isHttps = requestUrl.startsWith('https://');
  const attrs = [
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isHttps) {
    attrs.push('Secure');
  }
  return attrs.join('; ');
}

export function buildClearAdminCookie(requestUrl: string): string {
  const isHttps = requestUrl.startsWith('https://');
  const attrs = [
    `${ADMIN_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttps) {
    attrs.push('Secure');
  }
  return attrs.join('; ');
}

export async function isAdminAuthorized(request: Request, env: Env): Promise<boolean> {
  if (!env.ADMIN_PASSWORD) {
    return false;
  }
  const token = parseCookie(request.headers.get('cookie'), ADMIN_COOKIE_NAME);
  return verifyAdminSessionToken(token, env.ADMIN_PASSWORD);
}

export async function computeDeviceHash(request: Request): Promise<string> {
  const ip =
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'local-ip';
  const ua = request.headers.get('user-agent') || 'unknown-ua';
  const full = await sha256Hex(`i8-device:${ip}|${ua}`);
  return full.slice(0, 24);
}

export function getBeijingDateKey(now = Date.now()): string {
  const beijingMs = now + 8 * 60 * 60 * 1000;
  const d = new Date(beijingMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export async function checkDeviceAllowed(
  kv: KVNamespace,
  deviceHash: string,
  settings: CarSettings,
  now = Date.now(),
): Promise<
  | { allowed: true }
  | { allowed: false; status: number; code: 'BLOCKED' | 'COOLDOWN' | 'DAILY_LIMIT'; message: string; retryAfter?: number }
> {
  const blocked = await kv.get<BlockedDeviceRecord>(`block:${deviceHash}`, 'json');
  if (blocked && blocked.expiresAt > now) {
    return {
      allowed: false,
      status: 403,
      code: 'BLOCKED',
      message: '该设备已被车主限制发送提醒，如有误判请联系现场物业协助。',
    };
  }

  const cooldownSeconds = Math.max(10, settings.cooldownSeconds);
  const lastRaw = await kv.get(`cooldown:${deviceHash}`);
  if (lastRaw) {
    const lastMs = Number(lastRaw);
    if (Number.isFinite(lastMs)) {
      const elapsedSec = Math.floor((now - lastMs) / 1000);
      if (elapsedSec < cooldownSeconds) {
        const retryAfter = cooldownSeconds - elapsedSec;
        return {
          allowed: false,
          status: 429,
          code: 'COOLDOWN',
          retryAfter,
          message: `通知已发送过，请 ${retryAfter} 秒后再试（避免重复打扰车主）。`,
        };
      }
    }
  }

  const dateKey = getBeijingDateKey(now);
  const dailyKey = `daily:${deviceHash}:${dateKey}`;
  const countRaw = await kv.get(dailyKey);
  const count = countRaw ? Number(countRaw) : 0;
  if (Number.isFinite(count) && count >= settings.dailyLimit) {
    return {
      allowed: false,
      status: 429,
      code: 'DAILY_LIMIT',
      message: `今日通知次数已达上限（${settings.dailyLimit} 次），请等待车主回复或联系物业。`,
    };
  }

  return { allowed: true };
}

export async function recordDeviceSend(
  kv: KVNamespace,
  deviceHash: string,
  settings: CarSettings,
  now = Date.now(),
): Promise<void> {
  const cooldownTtl = Math.max(60, settings.cooldownSeconds);
  const dateKey = getBeijingDateKey(now);
  const dailyKey = `daily:${deviceHash}:${dateKey}`;
  const currentRaw = await kv.get(dailyKey);
  const nextCount = (currentRaw ? Number(currentRaw) || 0 : 0) + 1;

  await Promise.all([
    kv.put(`cooldown:${deviceHash}`, String(now), { expirationTtl: cooldownTtl }),
    kv.put(dailyKey, String(nextCount), { expirationTtl: 48 * 60 * 60 }),
  ]);
}

export async function blockDevice(
  kv: KVNamespace,
  deviceHash: string,
  reason: string,
  requestId?: string,
  now = Date.now(),
): Promise<BlockedDeviceRecord> {
  const record: BlockedDeviceRecord = {
    deviceHash,
    reason: reason.slice(0, 120) || '车主手动拉黑',
    requestId,
    blockedAt: now,
    expiresAt: now + THIRTY_DAYS_SECONDS * 1000,
  };
  await kv.put(`block:${deviceHash}`, JSON.stringify(record), {
    expirationTtl: THIRTY_DAYS_SECONDS,
  });
  return record;
}

export async function unblockDevice(kv: KVNamespace, deviceHash: string): Promise<void> {
  await kv.delete(`block:${deviceHash}`);
}

export async function listBlockedDevices(kv: KVNamespace, now = Date.now()): Promise<BlockedDeviceRecord[]> {
  const list = await kv.list({ prefix: 'block:' });
  const records = await Promise.all(
    list.keys.map((k) => kv.get<BlockedDeviceRecord>(k.name, 'json')),
  );
  return records
    .filter((r): r is BlockedDeviceRecord => Boolean(r && r.expiresAt > now))
    .sort((a, b) => b.blockedAt - a.blockedAt);
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
