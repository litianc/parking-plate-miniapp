import type { FeedbackSubmission } from './types';

// NOTE: This module intentionally NEVER imports `Env`, `src/store.ts`, or references `MOVE_CAR_KV`.
// All outbound calls strictly target the hardcoded official `https://open.feishu.cn` origin.

export const FEISHU_OPEN_API_ORIGIN = 'https://open.feishu.cn';
export const FEISHU_HTTP_TIMEOUT_MS = 5_000;

const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;
const SAFE_BITABLE_ID_RE = /^[A-Za-z0-9_-]{4,128}$/;
const FEISHU_INVALID_TOKEN_CODES = new Set([99991661, 99991663, 99991664]);

export interface FeishuBitableEnv {
  FEISHU_APP_ID?: string;
  FEISHU_APP_SECRET?: string;
  FEISHU_BITABLE_APP_TOKEN?: string;
  FEISHU_BITABLE_TABLE_ID?: string;
}

export type FeishuFeedbackSyncResult =
  | { ok: true; recordId?: string }
  | { ok: false; skipped: true }
  | { ok: false; skipped?: false; error: string };

interface CachedTenantToken {
  token: string;
  expiresAtMs: number;
}

const tokenCache = new Map<string, CachedTenantToken>();

/** Clears the isolate in-memory Feishu tenant_access_token cache (for tests). */
export function resetFeishuTokenCacheForTests(): void {
  tokenCache.clear();
}

/** Redacts URLs, credentials, and raw token values from error strings. */
export function redactFeishuErrorDetail(raw: string, secrets: readonly string[] = []): string {
  let clean = raw;
  for (const secret of secrets) {
    if (secret) {
      clean = clean.split(secret).join('[REDACTED]');
    }
  }
  return clean
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[REDACTED_URL]')
    .replace(
      /(token|secret|sign|key|hook|authorization|bearer)[\s=:/]+[A-Za-z0-9_\-.]{6,}/gi,
      '$1=[REDACTED]',
    )
    .slice(0, 160);
}

/** Maps a sanitized FeedbackSubmission to exact Bitable column fields without internal metadata. */
export function buildFeishuSubmissionFields(submission: FeedbackSubmission): Record<string, string | number> {
  return {
    feedbackId: submission.id,
    原始标题: submission.title,
    原始详情: submission.detail,
    分类: submission.category,
    页面模块: submission.pageContext,
    访客昵称: submission.nickname ?? '',
    提交时间: Math.trunc(submission.createdAt),
    当前状态: '待分拣',
  };
}

interface HttpPostResult {
  networkError?: string;
  status: number;
  ok: boolean;
  text: string;
  json: Record<string, unknown> | null;
}

function asJsonRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  return raw as Record<string, unknown>;
}

async function postFeishuJson(
  url: string,
  body: Record<string, unknown>,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
  timeoutMs = FEISHU_HTTP_TIMEOUT_MS,
): Promise<HttpPostResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = (await res.text()).slice(0, 512);
    let json: Record<string, unknown> | null = null;
    if (text) {
      try {
        json = asJsonRecord(JSON.parse(text) as unknown);
      } catch {
        json = null;
      }
    }
    return {
      status: res.status,
      ok: res.ok,
      text,
      json,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'network_error';
    return {
      networkError: msg,
      status: 0,
      ok: false,
      text: '',
      json: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

type TokenAcquireResult = { ok: true; token: string; fromCache: boolean } | { ok: false; error: string };

async function getFeishuTenantAccessToken(
  appId: string,
  appSecret: string,
  fetchImpl: typeof fetch,
  now: number,
): Promise<TokenAcquireResult> {
  const cached = tokenCache.get(appId);
  if (cached && now < cached.expiresAtMs - TOKEN_REFRESH_BUFFER_MS) {
    return { ok: true, token: cached.token, fromCache: true };
  }

  const res = await postFeishuJson(
    `${FEISHU_OPEN_API_ORIGIN}/open-apis/auth/v3/tenant_access_token/internal`,
    { app_id: appId, app_secret: appSecret },
    { 'content-type': 'application/json; charset=utf-8' },
    fetchImpl,
  );

  if (res.networkError) {
    return { ok: false, error: res.networkError };
  }

  const code = typeof res.json?.code === 'number' ? res.json.code : undefined;
  const msg = typeof res.json?.msg === 'string' ? res.json.msg : '';
  const token = typeof res.json?.tenant_access_token === 'string' ? res.json.tenant_access_token.trim() : '';

  if (!res.ok || (code !== undefined && code !== 0) || !token) {
    const codePart = code !== undefined ? `code=${code}` : `HTTP ${res.status}`;
    return { ok: false, error: `auth_failed:${codePart} ${msg || res.text}`.trim() };
  }

  const expire = typeof res.json?.expire === 'number' ? res.json.expire : undefined;
  if (expire !== undefined && Number.isFinite(expire) && expire > 0) {
    tokenCache.set(appId, {
      token,
      expiresAtMs: now + expire * 1000,
    });
  }

  return { ok: true, token, fromCache: false };
}

type InsertRecordResult =
  { ok: true; recordId?: string } | { ok: false; tokenInvalid: boolean; error: string };

async function insertFeishuBitableRecord(
  appToken: string,
  tableId: string,
  token: string,
  fields: Record<string, string | number>,
  fetchImpl: typeof fetch,
): Promise<InsertRecordResult> {
  const url = `${FEISHU_OPEN_API_ORIGIN}/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records`;
  const res = await postFeishuJson(
    url,
    { fields },
    {
      'content-type': 'application/json; charset=utf-8',
      authorization: `Bearer ${token}`,
    },
    fetchImpl,
  );

  if (res.networkError) {
    return { ok: false, tokenInvalid: false, error: res.networkError };
  }

  const code = typeof res.json?.code === 'number' ? res.json.code : undefined;
  const msg = typeof res.json?.msg === 'string' ? res.json.msg : '';

  if (res.status === 401 || (code !== undefined && FEISHU_INVALID_TOKEN_CODES.has(code))) {
    const codePart = code !== undefined ? `code=${code}` : `HTTP ${res.status}`;
    return { ok: false, tokenInvalid: true, error: `${codePart} ${msg}`.trim() };
  }

  if (!res.ok || (code !== undefined && code !== 0)) {
    const codePart = code !== undefined ? `code=${code}` : `HTTP ${res.status}`;
    return { ok: false, tokenInvalid: false, error: `${codePart} ${msg || res.text}`.trim() };
  }

  const dataObj = asJsonRecord(res.json?.data);
  const recordObj = asJsonRecord(dataObj?.record);
  const recordId = typeof recordObj?.record_id === 'string' ? recordObj.record_id : undefined;

  return { ok: true, ...(recordId ? { recordId } : {}) };
}

/**
 * Asynchronously pushes a newly submitted feedback item to Feishu Bitable.
 * Never throws, never accesses MOVE_CAR_KV, and never exposes secrets or deviceHash.
 */
export async function syncFeedbackSubmissionToFeishu(
  env: FeishuBitableEnv,
  submission: FeedbackSubmission,
  fetchImpl: typeof fetch = fetch,
  now = Date.now(),
): Promise<FeishuFeedbackSyncResult> {
  const appId = env.FEISHU_APP_ID?.trim() ?? '';
  const appSecret = env.FEISHU_APP_SECRET?.trim() ?? '';
  const appToken = env.FEISHU_BITABLE_APP_TOKEN?.trim() ?? '';
  const tableId = env.FEISHU_BITABLE_TABLE_ID?.trim() ?? '';

  if (!appId || !appSecret || !appToken || !tableId) {
    return { ok: false, skipped: true };
  }

  if (!SAFE_BITABLE_ID_RE.test(appToken) || !SAFE_BITABLE_ID_RE.test(tableId)) {
    return { ok: false, error: 'invalid_bitable_identifier' };
  }

  let activeToken = '';
  try {
    let tokenRes = await getFeishuTenantAccessToken(appId, appSecret, fetchImpl, now);
    if (!tokenRes.ok) {
      return { ok: false, error: redactFeishuErrorDetail(tokenRes.error, [appSecret]) };
    }
    activeToken = tokenRes.token;

    const fields = buildFeishuSubmissionFields(submission);
    let insertRes = await insertFeishuBitableRecord(appToken, tableId, activeToken, fields, fetchImpl);

    if (!insertRes.ok && insertRes.tokenInvalid && tokenRes.fromCache) {
      tokenCache.delete(appId);
      tokenRes = await getFeishuTenantAccessToken(appId, appSecret, fetchImpl, now);
      if (!tokenRes.ok) {
        return { ok: false, error: redactFeishuErrorDetail(tokenRes.error, [appSecret, activeToken]) };
      }
      activeToken = tokenRes.token;
      insertRes = await insertFeishuBitableRecord(appToken, tableId, activeToken, fields, fetchImpl);
    }

    if (!insertRes.ok) {
      return { ok: false, error: redactFeishuErrorDetail(insertRes.error, [appSecret, activeToken]) };
    }

    return { ok: true, ...(insertRes.recordId ? { recordId: insertRes.recordId } : {}) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'unexpected_error';
    return { ok: false, error: redactFeishuErrorDetail(msg, [appSecret, activeToken]) };
  }
}
