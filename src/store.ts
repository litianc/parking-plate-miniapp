import { generateRandomToken, getBeijingDateKey, signHmac, verifyHmac } from './security';
import {
  PUSHPLUS_ESCALATION_MODES,
  PUSHPLUS_FREE_CHANNELS,
  type CarSettings,
  type Env,
  type MoveRequestRecord,
  type PublicRequestStatus,
  type PushPlusEscalationMode,
  type PushPlusFreeChannel,
} from './types';

const SETTINGS_KEY = 'settings:v1';
const SERVER_SECRET_KEY = 'internal:signing_secret:v1';
const RECENT_IDS_KEY = 'requests:recent_ids:v1';
const REQUEST_TTL_SECONDS = 14 * 24 * 60 * 60;
const MAX_RECENT_REQUESTS = 30;
export const MAX_DAILY_PAID_ESCALATIONS = 8;

export function sanitizePushPlusChannels(raw: unknown): PushPlusFreeChannel[] {
  if (!Array.isArray(raw)) {
    return ['wechat'];
  }
  const allowed = new Set<string>(PUSHPLUS_FREE_CHANNELS);
  const filtered: PushPlusFreeChannel[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && allowed.has(item) && !filtered.includes(item as PushPlusFreeChannel)) {
      filtered.push(item as PushPlusFreeChannel);
    }
  }
  return filtered.length > 0 ? filtered : ['wechat'];
}

export function sanitizeEscalationMode(raw: unknown): PushPlusEscalationMode {
  if (typeof raw === 'string' && (PUSHPLUS_ESCALATION_MODES as readonly string[]).includes(raw)) {
    return raw as PushPlusEscalationMode;
  }
  return 'voice';
}

export function normalizeSettings(raw: CarSettings): CarSettings {
  const urgeSec =
    typeof raw.urgeAfterSeconds === 'number' && Number.isFinite(raw.urgeAfterSeconds)
      ? Math.min(300, Math.max(15, Math.round(raw.urgeAfterSeconds)))
      : 30;
  const fallbackSec =
    typeof raw.fallbackAfterUrgeSeconds === 'number' && Number.isFinite(raw.fallbackAfterUrgeSeconds)
      ? Math.min(1800, Math.max(30, Math.round(raw.fallbackAfterUrgeSeconds)))
      : 60;
  return {
    ...raw,
    pushplusChannels: sanitizePushPlusChannels(raw.pushplusChannels),
    urgeAfterSeconds: urgeSec,
    escalationMode: sanitizeEscalationMode(raw.escalationMode),
    fallbackPhoneEnabled: typeof raw.fallbackPhoneEnabled === 'boolean' ? raw.fallbackPhoneEnabled : true,
    fallbackAfterUrgeSeconds: fallbackSec,
  };
}

export async function consumeDailyPaidEscalationQuota(kv: KVNamespace, now = Date.now()): Promise<boolean> {
  const key = `urge_paid_daily:${getBeijingDateKey(now)}`;
  const raw = await kv.get(key);
  const count = raw ? Number(raw) : 0;
  if (Number.isFinite(count) && count >= MAX_DAILY_PAID_ESCALATIONS) {
    return false;
  }
  const nextCount = (Number.isFinite(count) ? count : 0) + 1;
  await kv.put(key, String(nextCount), { expirationTtl: 48 * 60 * 60 });
  return true;
}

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
    return normalizeSettings(existing);
  }

  const defaultToken = env.DEFAULT_PLATE_TOKEN?.trim() || `i8_${generateRandomToken(16)}`;
  const initial: CarSettings = {
    carTitle: '理想 i8 · 临时停靠',
    maskedPlate: '京A·Q***8',
    showPlate: true,
    slogan: '临时停靠给您添麻烦了，扫码免关注直连通知，收到马上下来挪车',
    ownerMode: 'active',
    cooldownSeconds: 60,
    noLocDelaySeconds: 0,
    dailyLimit: 12,
    pushplusChannels: ['wechat'],
    urgeAfterSeconds: 30,
    escalationMode: 'voice',
    fallbackPhoneEnabled: true,
    fallbackAfterUrgeSeconds: 60,
    plateToken: defaultToken,
    updatedAt: now,
  };

  await env.MOVE_CAR_KV.put(SETTINGS_KEY, JSON.stringify(initial));
  return initial;
}

export async function saveSettings(kv: KVNamespace, settings: CarSettings): Promise<CarSettings> {
  const normalized = normalizeSettings(settings);
  await kv.put(SETTINGS_KEY, JSON.stringify(normalized));
  return normalized;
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

export function toPublicRequestStatus(
  record: MoveRequestRecord,
  options?: {
    contactConfigured?: boolean;
    fallbackAvailable?: boolean;
    fallbackAfterUrgeSeconds?: number;
  },
): PublicRequestStatus {
  const hasShareableContact =
    Boolean(options?.contactConfigured) || Boolean(record.sharedContactOverride?.trim());
  const contactShared =
    Boolean(record.contactSharedByOwner) && hasShareableContact && record.status === 'claimed';
  const fallbackUnlockAt =
    options?.fallbackAvailable && record.status === 'pending' && typeof record.urgedAt === 'number'
      ? record.urgedAt + (options.fallbackAfterUrgeSeconds ?? 60) * 1000
      : undefined;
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
    ...(record.urgedAt ? { urgedAt: record.urgedAt } : {}),
    ...(contactShared ? { contactShared: true } : {}),
    ...(fallbackUnlockAt ? { fallbackUnlockAt } : {}),
  };
}
