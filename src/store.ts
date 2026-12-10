import { generateRandomToken, signHmac, verifyHmac } from './security';
import type { CarSettings, Env, MoveRequestRecord, PublicRequestStatus } from './types';

const SETTINGS_KEY = 'settings:v1';
const SERVER_SECRET_KEY = 'internal:signing_secret:v1';
const RECENT_IDS_KEY = 'requests:recent_ids:v1';
const REQUEST_TTL_SECONDS = 14 * 24 * 60 * 60;
const MAX_RECENT_REQUESTS = 30;

export async function getInternalSigningSecret(kv: KVNamespace): Promise<string> {
  const existing = await kv.get(SERVER_SECRET_KEY);
  if (existing) {
    return existing;
  }
  const created = generateRandomToken(24);
  await kv.put(SERVER_SECRET_KEY, created);
  return created;
}

export async function createDelayTicket(
  kv: KVNamespace,
  plateToken: string,
  now = Date.now(),
): Promise<string> {
  const secret = await getInternalSigningSecret(kv);
  const payload = `${plateToken}:${now}`;
  const sig = await signHmac(secret, payload);
  return `${now}.${sig}`;
}

export async function verifyDelayTicket(
  kv: KVNamespace,
  plateToken: string,
  ticket: string | undefined,
  requiredSeconds: number,
  now = Date.now(),
): Promise<{ ok: true } | { ok: false; waitSeconds: number }> {
  if (requiredSeconds <= 0) {
    return { ok: true };
  }
  if (!ticket) {
    return { ok: false, waitSeconds: requiredSeconds };
  }
  const dotIdx = ticket.indexOf('.');
  if (dotIdx === -1) {
    return { ok: false, waitSeconds: requiredSeconds };
  }
  const tsStr = ticket.slice(0, dotIdx);
  const sig = ticket.slice(dotIdx + 1);
  const issuedAt = Number(tsStr);
  if (!Number.isFinite(issuedAt) || issuedAt <= 0 || issuedAt > now + 5000) {
    return { ok: false, waitSeconds: requiredSeconds };
  }
  // Expire tickets older than 2 hours
  if (now - issuedAt > 2 * 60 * 60 * 1000) {
    return { ok: false, waitSeconds: requiredSeconds };
  }

  const secret = await getInternalSigningSecret(kv);
  const valid = await verifyHmac(secret, `${plateToken}:${tsStr}`, sig);
  if (!valid) {
    return { ok: false, waitSeconds: requiredSeconds };
  }

  // Allow 1.5s tolerance for client/server timer drift
  const requiredMs = Math.max(0, requiredSeconds * 1000 - 1500);
  const elapsedMs = now - issuedAt;
  if (elapsedMs < requiredMs) {
    const waitSeconds = Math.max(1, Math.ceil((requiredSeconds * 1000 - elapsedMs) / 1000));
    return { ok: false, waitSeconds };
  }

  return { ok: true };
}

export async function getOrInitSettings(env: Env, now = Date.now()): Promise<CarSettings> {
  const existing = await env.MOVE_CAR_KV.get<CarSettings>(SETTINGS_KEY, 'json');
  if (existing && existing.plateToken) {
    return existing;
  }

  const defaultToken = env.DEFAULT_PLATE_TOKEN?.trim() || `i8_${generateRandomToken(16)}`;
  const initial: CarSettings = {
    carTitle: '理想 i8 · 临时停靠',
    maskedPlate: '京A·Q***8',
    showPlate: true,
    slogan: '临时停靠给您添麻烦了，扫码免关注直连通知，收到马上下来挪车',
    ownerMode: 'active',
    cooldownSeconds: 60,
    noLocDelaySeconds: 25,
    dailyLimit: 12,
    plateToken: defaultToken,
    updatedAt: now,
  };

  await env.MOVE_CAR_KV.put(SETTINGS_KEY, JSON.stringify(initial));
  return initial;
}

export async function saveSettings(kv: KVNamespace, settings: CarSettings): Promise<CarSettings> {
  await kv.put(SETTINGS_KEY, JSON.stringify(settings));
  return settings;
}

export async function rotatePlateToken(
  kv: KVNamespace,
  current: CarSettings,
  now = Date.now(),
): Promise<CarSettings> {
  let nextToken = `i8_${generateRandomToken(16)}`;
  while (nextToken === current.plateToken) {
    nextToken = `i8_${generateRandomToken(16)}`;
  }
  const updated: CarSettings = {
    ...current,
    plateToken: nextToken,
    updatedAt: now,
  };
  await kv.put(SETTINGS_KEY, JSON.stringify(updated));
  return updated;
}

export async function saveRequestRecord(kv: KVNamespace, record: MoveRequestRecord): Promise<void> {
  await kv.put(`req:${record.id}`, JSON.stringify(record), {
    expirationTtl: REQUEST_TTL_SECONDS,
  });

  const ids = (await kv.get<string[]>(RECENT_IDS_KEY, 'json')) || [];
  const deduped = [record.id, ...ids.filter((id) => id !== record.id)].slice(0, MAX_RECENT_REQUESTS);
  await kv.put(RECENT_IDS_KEY, JSON.stringify(deduped));
}

export async function updateRequestRecord(kv: KVNamespace, record: MoveRequestRecord): Promise<void> {
  await kv.put(`req:${record.id}`, JSON.stringify(record), {
    expirationTtl: REQUEST_TTL_SECONDS,
  });
}

export async function getRequestRecord(
  kv: KVNamespace,
  requestId: string,
): Promise<MoveRequestRecord | null> {
  if (!requestId || !/^[A-Za-z0-9_-]{6,64}$/.test(requestId)) {
    return null;
  }
  return kv.get<MoveRequestRecord>(`req:${requestId}`, 'json');
}

export async function listRecentRequests(kv: KVNamespace, limit = 20): Promise<MoveRequestRecord[]> {
  const ids = (await kv.get<string[]>(RECENT_IDS_KEY, 'json')) || [];
  const slice = ids.slice(0, limit);
  const records = await Promise.all(slice.map((id) => kv.get<MoveRequestRecord>(`req:${id}`, 'json')));
  return records.filter((r): r is MoveRequestRecord => Boolean(r));
}

export function toPublicRequestStatus(record: MoveRequestRecord): PublicRequestStatus {
  return {
    id: record.id,
    status: record.status,
    scenario: record.scenario,
    scenarioLabel: record.scenarioLabel,
    claimedBy: record.claimedBy,
    eta: record.eta,
    ownerReply: record.ownerReply,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    claimedAt: record.claimedAt,
    completedAt: record.completedAt,
  };
}
