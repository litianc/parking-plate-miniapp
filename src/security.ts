import type { BlockedDeviceRecord, CarSettings, Env } from './types';

export const ADMIN_COOKIE_NAME = 'i8_admin_session';
export const THIRTY_DAYS_SECONDS = 30 * 24 * 60 * 60;
export const MAX_JSON_BODY_BYTES = 8 * 1024; // 8 KB strict ceiling against memory DoS
export const MAX_ADMIN_LOGIN_FAILURES = 5;
export const ADMIN_LOGIN_LOCKOUT_SECONDS = 15 * 60; // 15 minutes
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

const encoder = new TextEncoder();

function stripUnsafeControlAndBidiChars(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    const isAsciiControl =
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f;
    const isBidiOverride = (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
    if (!isAsciiControl && !isBidiOverride) {
      out += raw[i]!;
    }
  }
  return out;
}

export function sanitizeSingleLineText(input: unknown, maxLength: number): string {
  if (typeof input !== 'string') return '';
  return stripUnsafeControlAndBidiChars(input)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function sanitizeMultilineText(input: unknown, maxLength: number): string {
  if (typeof input !== 'string') return '';
  return stripUnsafeControlAndBidiChars(input)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim()
    .slice(0, maxLength);
}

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
    'SameSite=Strict',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isHttps) {
    attrs.push('Secure');
  }
  return attrs.join('; ');
}

export function buildClearAdminCookie(requestUrl: string): string {
  const isHttps = requestUrl.startsWith('https://');
  const attrs = [`${ADMIN_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0'];
  if (isHttps) {
    attrs.push('Secure');
  }
  return attrs.join('; ');
}

export async function isAdminAuthorized(request: Request, env: Env): Promise<boolean> {
  const configured = env.ADMIN_PASSWORD?.trim();
  if (!configured) {
    return false;
  }
  const token = parseCookie(request.headers.get('cookie'), ADMIN_COOKIE_NAME);
  return verifyAdminSessionToken(token, configured);
}

/**
 * Protects all state-mutating endpoints against Cross-Site Request Forgery (CSRF).
 */
export function verifySameOriginRequest(
  request: Request,
  env: Env,
): { ok: true } | { ok: false; status: 403; code: 'CSRF_BLOCKED'; message: string } {
  const secFetchSite = request.headers.get('sec-fetch-site');
  if (secFetchSite && secFetchSite.toLowerCase() === 'cross-site') {
    return {
      ok: false,
      status: 403,
      code: 'CSRF_BLOCKED',
      message: '拒绝跨站请求 (Sec-Fetch-Site)',
    };
  }

  const allowedHosts = new Set<string>();
  try {
    allowedHosts.add(new URL(request.url).host.toLowerCase());
  } catch {
    // ignore malformed URL
  }
  if (env.PUBLIC_BASE_URL?.trim()) {
    try {
      allowedHosts.add(new URL(env.PUBLIC_BASE_URL.trim()).host.toLowerCase());
    } catch {
      // ignore malformed PUBLIC_BASE_URL
    }
  }

  const origin = request.headers.get('origin');
  if (origin) {
    if (origin === 'null') {
      return { ok: false, status: 403, code: 'CSRF_BLOCKED', message: '拒绝匿名沙箱来源请求' };
    }
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (!allowedHosts.has(originHost)) {
        return { ok: false, status: 403, code: 'CSRF_BLOCKED', message: '请求来源域名不匹配' };
      }
    } catch {
      return { ok: false, status: 403, code: 'CSRF_BLOCKED', message: '无效的 Origin 请求头' };
    }
    return { ok: true };
  }

  const referer = request.headers.get('referer');
  if (referer) {
    try {
      const refHost = new URL(referer).host.toLowerCase();
      if (!allowedHosts.has(refHost)) {
        return { ok: false, status: 403, code: 'CSRF_BLOCKED', message: 'Referer 来源域名不匹配' };
      }
    } catch {
      return { ok: false, status: 403, code: 'CSRF_BLOCKED', message: '无效的 Referer 请求头' };
    }
  }

  return { ok: true };
}

export type BoundedJsonResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      status: 400 | 413 | 415;
      code: 'BAD_JSON' | 'PAYLOAD_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE';
      message: string;
    };

/**
 * Enforces `Content-Type: application/json` and streams body up to `maxBytes`
 * to prevent unbounded memory consumption or HTML form CSRF.
 */
export async function readBoundedJsonBody<T extends Record<string, unknown>>(
  request: Request,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<BoundedJsonResult<T>> {
  const contentType = request.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return {
      ok: false,
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: '请求头 Content-Type 必须为 application/json',
    };
  }

  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLen = Number(contentLengthHeader);
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      return {
        ok: false,
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: `请求体超过最大安全限制 (${maxBytes} bytes)`,
      };
    }
  }

  if (!request.body) {
    return {
      ok: false,
      status: 400,
      code: 'BAD_JSON',
      message: '请求体不能为空',
    };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel();
          return {
            ok: false,
            status: 413,
            code: 'PAYLOAD_TOO_LARGE',
            message: `请求体超过最大安全限制 (${maxBytes} bytes)`,
          };
        }
        chunks.push(value);
      }
    }
  } catch {
    return {
      ok: false,
      status: 400,
      code: 'BAD_JSON',
      message: '读取请求流失败',
    };
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(merged);
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {
        ok: false,
        status: 400,
        code: 'BAD_JSON',
        message: 'JSON 顶层结构必须为对象',
      };
    }
    return { ok: true, data: parsed as T };
  } catch {
    return {
      ok: false,
      status: 400,
      code: 'BAD_JSON',
      message: '无效的 JSON 格式',
    };
  }
}

export async function checkAdminLoginAllowed(
  kv: KVNamespace,
  deviceHash: string,
): Promise<{ allowed: true } | { allowed: false; retryAfter: number; message: string }> {
  const raw = await kv.get(`login_fail:${deviceHash}`);
  const count = raw ? Number(raw) : 0;
  if (Number.isFinite(count) && count >= MAX_ADMIN_LOGIN_FAILURES) {
    return {
      allowed: false,
      retryAfter: ADMIN_LOGIN_LOCKOUT_SECONDS,
      message: '管理口令连续错误次数过多，已临时锁定 15 分钟后再试',
    };
  }
  return { allowed: true };
}

export async function recordAdminLoginFailure(kv: KVNamespace, deviceHash: string): Promise<number> {
  const key = `login_fail:${deviceHash}`;
  const raw = await kv.get(key);
  const next = (raw ? Number(raw) || 0 : 0) + 1;
  await kv.put(key, String(next), { expirationTtl: ADMIN_LOGIN_LOCKOUT_SECONDS });
  return next;
}

export async function clearAdminLoginFailures(kv: KVNamespace, deviceHash: string): Promise<void> {
  await kv.delete(`login_fail:${deviceHash}`);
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

export async function isDeviceBlocked(
  kv: KVNamespace,
  deviceHash: string,
  now = Date.now(),
): Promise<boolean> {
  const blocked = await kv.get<BlockedDeviceRecord>(`block:${deviceHash}`, 'json');
  return Boolean(blocked && blocked.expiresAt > now);
}

export async function checkDeviceAllowed(
  kv: KVNamespace,
  deviceHash: string,
  settings: CarSettings,
  now = Date.now(),
): Promise<
  | { allowed: true }
  | {
      allowed: false;
      status: number;
      code: 'BLOCKED' | 'COOLDOWN' | 'DAILY_LIMIT';
      message: string;
      retryAfter?: number;
    }
> {
  if (await isDeviceBlocked(kv, deviceHash, now)) {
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
    deviceHash: sanitizeSingleLineText(deviceHash, 64),
    reason: sanitizeSingleLineText(reason, 120) || '车主手动拉黑',
    requestId,
    blockedAt: now,
    expiresAt: now + THIRTY_DAYS_SECONDS * 1000,
  };
  await kv.put(`block:${record.deviceHash}`, JSON.stringify(record), {
    expirationTtl: THIRTY_DAYS_SECONDS,
  });
  return record;
}

export async function unblockDevice(kv: KVNamespace, deviceHash: string): Promise<void> {
  await kv.delete(`block:${sanitizeSingleLineText(deviceHash, 64)}`);
}

export async function listBlockedDevices(kv: KVNamespace, now = Date.now()): Promise<BlockedDeviceRecord[]> {
  const list = await kv.list({ prefix: 'block:' });
  const records = await Promise.all(list.keys.map((k) => kv.get<BlockedDeviceRecord>(k.name, 'json')));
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
