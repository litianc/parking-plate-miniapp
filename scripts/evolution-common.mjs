import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const DEFAULT_API_BASE = 'https://car.litianc.cn';
export const DEFAULT_REPO = 'litianc/parking-plate-miniapp';
export const KEYCHAIN_SERVICE = 'maskmove-evolution-token';
export const KEYCHAIN_ACCOUNT = 'xyli';
export const FEISHU_OPEN_API_ORIGIN = 'https://open.feishu.cn';
export const FEISHU_KEYCHAIN_SERVICE = 'maskmove-feishu-app-secret';
export const FEISHU_DEFAULT_LARK_PROFILE = 'personal-maskmove';
export const HTTP_TIMEOUT_MS = 15_000;
export const DEFAULT_FETCH_RETRIES = 4;
export const DEFAULT_BACKOFF_BASE_MS = 1000;
export const DEFAULT_BACKOFF_MAX_MS = 8000;
export const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 502, 503, 504]);
export const MAX_SYNC_BODY_BYTES = 8000;
export const MAX_SYNC_BATCH_ITEMS = 50;

export const ALLOWED_GITHUB_REPO_URL_RE =
  /^https:\/\/github\.com\/litianc\/parking-plate-miniapp\/(issues|pull)\/\d+$/;
export const ALLOWED_GITHUB_ISSUE_URL_RE =
  /^https:\/\/github\.com\/litianc\/parking-plate-miniapp\/issues\/\d+$/;
export const ALLOWED_GITHUB_PR_URL_RE = /^https:\/\/github\.com\/litianc\/parking-plate-miniapp\/pull\/\d+$/;
export const SAFE_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;
export const SAFE_FEEDBACK_ID_RE = /^fb_[A-Za-z0-9_-]{6,64}$/;

export const FEEDBACK_CATEGORIES = ['bug', 'ux', 'feature', 'copy'];
export const FEEDBACK_PAGE_CONTEXTS = ['landing', 'demo', 'scan_flow', 'plate', 'other'];
export const EVOLUTION_PLAN_STATUSES = ['planned', 'in_progress', 'shipped', 'declined'];
export const EVOLUTION_RISK_TIERS = ['auto', 'human-review'];

const CHINA_MOBILE_PHONE_RE = /(?<!\d)(1[3-9]\d)\d{4}(\d{4})(?!\d)/g;
const RAW_CHINA_MOBILE_CHECK_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/;
const REPO_SLUG_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

export class EvolutionConfigError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'EvolutionConfigError';
  }
}

export function normalizeApiBase(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new EvolutionConfigError('API base URL must be a non-empty string.');
  }
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new EvolutionConfigError(`Invalid API base URL: ${raw}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new EvolutionConfigError(`Unsupported API base URL protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new EvolutionConfigError('API base URL must not contain embedded credentials.');
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

export function normalizeRepoSlug(raw) {
  if (typeof raw !== 'string' || !REPO_SLUG_RE.test(raw.trim())) {
    throw new EvolutionConfigError(`Invalid GitHub repository slug: ${String(raw)}`);
  }
  return raw.trim();
}

export function stripUnsafeControlAndBidiChars(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    const isAsciiControl =
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f;
    const isBidiOverride = (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
    if (!isAsciiControl && !isBidiOverride) {
      out += raw[i];
    }
  }
  return out;
}

export function sanitizeSingleLineText(input, maxLength) {
  if (typeof input !== 'string') return '';
  return stripUnsafeControlAndBidiChars(input)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function sanitizeMultilineText(input, maxLength) {
  if (typeof input !== 'string') return '';
  return stripUnsafeControlAndBidiChars(input)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim()
    .slice(0, maxLength);
}

export function maskChinaMainlandPhones(input) {
  return input.replace(CHINA_MOBILE_PHONE_RE, '$1****$2');
}

export function hasUnsafePublicText(raw) {
  if (/https?:\/\//i.test(raw) || /javascript:/i.test(raw) || /<script/i.test(raw)) {
    return true;
  }
  if (/<[^>]*>/.test(raw) || /<[a-z!/]/i.test(raw)) {
    return true;
  }
  if (/\[[^\]]*\]\([^)]*\)/.test(raw)) {
    return true;
  }
  if (RAW_CHINA_MOBILE_CHECK_RE.test(raw)) {
    return true;
  }
  return false;
}

export function resolveEvolutionToken({
  env = process.env,
  execFileSyncImpl = execFileSync,
  platform = process.platform,
} = {}) {
  const fromEnv = typeof env?.EVOLUTION_API_TOKEN === 'string' ? env.EVOLUTION_API_TOKEN.trim() : '';
  if (fromEnv) {
    return { token: fromEnv, source: 'env' };
  }

  if (platform === 'darwin') {
    try {
      const output = execFileSyncImpl(
        'security',
        ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT, '-w'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const token = typeof output === 'string' ? output.trim() : '';
      if (token) {
        return { token, source: 'keychain' };
      }
    } catch {
      throw new EvolutionConfigError(
        `Missing EVOLUTION_API_TOKEN and macOS Keychain lookup failed for service "${KEYCHAIN_SERVICE}" (account "${KEYCHAIN_ACCOUNT}").`,
      );
    }
  }

  throw new EvolutionConfigError(
    `Missing EVOLUTION_API_TOKEN (set env var or store secret in macOS Keychain service "${KEYCHAIN_SERVICE}").`,
  );
}

const RETRYABLE_ERROR_CODES = new Set([
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'EPIPE',
  'ENOTFOUND',
  'ERR_SOCKET_TIMEOUT',
]);

function parsePositiveIntOption(explicitValue, envValue, fallback, { min, max }) {
  if (explicitValue !== undefined) {
    if (
      typeof explicitValue === 'number' &&
      Number.isSafeInteger(explicitValue) &&
      explicitValue >= min &&
      explicitValue <= max
    ) {
      return explicitValue;
    }
    return fallback;
  }
  if (typeof envValue === 'string') {
    const trimmed = envValue.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isSafeInteger(parsed) && parsed >= min && parsed <= max) {
        return parsed;
      }
    }
  }
  return fallback;
}

function collectSecretsToRedact(init, env, extraSecrets = []) {
  const candidates = new Set();
  const addSecret = (val) => {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.length >= 4) {
        candidates.add(trimmed);
      }
    }
  };

  if (Array.isArray(extraSecrets)) {
    for (const secret of extraSecrets) {
      addSecret(secret);
    }
  }
  addSecret(env?.EVOLUTION_API_TOKEN);
  addSecret(env?.FEISHU_APP_SECRET);

  if (init?.headers) {
    try {
      const headers = new Headers(init.headers);
      const auth = headers.get('authorization');
      if (auth) {
        addSecret(auth);
        const bearerMatch = /^Bearer\s+(.+)$/i.exec(auth.trim());
        if (bearerMatch?.[1]) {
          addSecret(bearerMatch[1]);
        }
      }
    } catch {
      // Ignore malformed header objects during redaction collection
    }
  }

  return Array.from(candidates).sort((a, b) => b.length - a.length);
}

export function redactSecrets(text, secrets = []) {
  let clean = typeof text === 'string' ? text : String(text);
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length > 0) {
      clean = clean.split(secret).join('[REDACTED]');
    }
  }
  return clean
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer [REDACTED]')
    .replace(/\b(token|secret|authorization)\s*[:=]\s*[A-Za-z0-9._~+/=-]{6,}/gi, '$1=[REDACTED]');
}

function parseJsonSafely(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isRetryableNetworkError(err) {
  if (!err || typeof err !== 'object') {
    return /fetch failed|aborted|abort|timeout|timed out|etimedout|econnreset|und_err_|network/i.test(
      String(err),
    );
  }

  const cause = err.cause && typeof err.cause === 'object' ? err.cause : null;
  const names = [err.name, cause?.name].filter((v) => typeof v === 'string');
  if (names.some((name) => name === 'AbortError' || name === 'TimeoutError')) {
    return true;
  }

  const codes = [err.code, cause?.code].filter((v) => typeof v === 'string');
  if (codes.some((code) => code.startsWith('UND_ERR_') || RETRYABLE_ERROR_CODES.has(code))) {
    return true;
  }

  const combined = [err.message, cause?.message, ...names, ...codes]
    .filter((v) => typeof v === 'string' && v.length > 0)
    .join(' ');
  return /fetch failed|aborted|abort|timeout|timed out|etimedout|econnreset|und_err_|econnrefused|eai_again|socket|tls|network/i.test(
    combined,
  );
}

function computeBackoffMs(
  attemptIndex,
  { baseDelayMs = DEFAULT_BACKOFF_BASE_MS, maxDelayMs = DEFAULT_BACKOFF_MAX_MS } = {},
) {
  return Math.min(maxDelayMs, baseDelayMs * 2 ** (attemptIndex - 1));
}

function escapeCurlConfigValue(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

/**
 * Serializes URL, method, headers (including Authorization), and optional body for `curl --config -`
 * via stdin so credentials never appear in process argv (`ps`).
 */
export function buildCurlConfigInput(url, init = {}) {
  const lines = [`url = "${escapeCurlConfigValue(String(url))}"`];
  const method =
    typeof init?.method === 'string' && init.method.trim() ? init.method.trim().toUpperCase() : 'GET';
  lines.push(`request = "${escapeCurlConfigValue(method)}"`);

  if (init?.headers) {
    const headers = new Headers(init.headers);
    for (const [key, value] of headers.entries()) {
      const cleanKey = key.replace(/[\r\n]+/g, ' ').trim();
      const cleanValue = value.replace(/[\r\n]+/g, ' ').trim();
      if (cleanKey) {
        lines.push(`header = "${escapeCurlConfigValue(`${cleanKey}: ${cleanValue}`)}"`);
      }
    }
  }

  if (init?.body !== undefined && init?.body !== null) {
    const bodyText = typeof init.body === 'string' ? init.body : Buffer.from(init.body).toString('utf8');
    lines.push(`data-raw = "${escapeCurlConfigValue(bodyText)}"`);
  }

  return `${lines.join('\n')}\n`;
}

function executeCurlFallback(url, init, { timeoutMs, execFileSyncImpl, secrets }) {
  const connectTimeoutSec = Math.max(1, Math.ceil(timeoutMs / 1000));
  const maxTimeSec = Math.max(25, connectTimeoutSec + 10);
  const args = [
    '--silent',
    '--show-error',
    '--http1.1',
    '--ipv4',
    '--retry',
    '2',
    '--connect-timeout',
    String(connectTimeoutSec),
    '--max-time',
    String(maxTimeSec),
    '--write-out',
    '\n%{http_code}',
    '--config',
    '-',
  ];
  const configInput = buildCurlConfigInput(url, init);

  let stdout;
  try {
    stdout = execFileSyncImpl('curl', args, {
      input: configInput,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 4 * 1024 * 1024,
      timeout: (maxTimeSec * 3 + 15) * 1000,
    });
  } catch (err) {
    if (err && typeof err === 'object' && (err.code === 'ENOENT' || err.errno === 'ENOENT')) {
      return { unavailable: true };
    }
    const stderr =
      err && typeof err === 'object' && err.stderr
        ? typeof err.stderr === 'string'
          ? err.stderr
          : Buffer.from(err.stderr).toString('utf8')
        : '';
    const msg = stderr.trim() || (err instanceof Error ? err.message : String(err));
    throw new Error(redactSecrets(msg, secrets));
  }

  const rawOut = typeof stdout === 'string' ? stdout : String(stdout ?? '');
  const cleanOut = rawOut.endsWith('\n') ? rawOut.slice(0, -1).replace(/\r$/, '') : rawOut;
  const sepIdx = cleanOut.lastIndexOf('\n');
  const bodyText = sepIdx >= 0 ? cleanOut.slice(0, sepIdx) : '';
  const statusStr = (sepIdx >= 0 ? cleanOut.slice(sepIdx + 1) : cleanOut).trim();
  const status = Number.parseInt(statusStr, 10);
  if (!/^\d{3}$/.test(statusStr) || !Number.isSafeInteger(status) || status < 100) {
    throw new Error('curl fallback returned an invalid HTTP status code');
  }

  return {
    unavailable: false,
    status,
    text: bodyText,
    data: parseJsonSafely(bodyText),
  };
}

function headersToRecord(headers) {
  const out = {};
  if (!headers) return out;
  if (typeof headers.forEach === 'function') {
    headers.forEach((value, key) => {
      const lowerKey = String(key).toLowerCase();
      out[lowerKey] = out[lowerKey] !== undefined ? `${out[lowerKey]}, ${String(value)}` : String(value);
    });
    return out;
  }
  if (typeof headers === 'object') {
    for (const [key, value] of Object.entries(headers)) {
      if (value !== undefined && value !== null) {
        out[String(key).toLowerCase()] = String(value);
      }
    }
  }
  return out;
}

/**
 * Parses `curl --include` stdout (handling interim 1xx status blocks without scanning response body).
 */
export function parseCurlIncludeResponse(rawOutput) {
  const raw = typeof rawOutput === 'string' ? rawOutput : String(rawOutput ?? '');
  let cursor = 0;

  while (cursor < raw.length) {
    const separatorRe = /\r?\n\r?\n/g;
    separatorRe.lastIndex = cursor;
    const match = separatorRe.exec(raw);
    if (!match) {
      throw new Error('curl fallback returned malformed HTTP response headers');
    }

    const headerBlock = raw.slice(cursor, match.index);
    const lines = headerBlock.split(/\r?\n/);
    const statusLine = lines[0]?.trim() || '';
    const statusMatch = /^HTTP\/\d+(?:\.\d+)?\s+(\d{3})(?:\s.*)?$/i.exec(statusLine);
    if (!statusMatch) {
      throw new Error('curl fallback returned an invalid HTTP status line');
    }

    const status = Number.parseInt(statusMatch[1], 10);
    if (!Number.isSafeInteger(status) || status < 100) {
      throw new Error('curl fallback returned an invalid HTTP status code');
    }

    const headers = {};
    for (let i = 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (!line) continue;
      const colonIdx = line.indexOf(':');
      if (colonIdx <= 0) continue;
      const key = line.slice(0, colonIdx).trim().toLowerCase();
      const value = line.slice(colonIdx + 1).trim();
      if (key) {
        headers[key] = headers[key] !== undefined ? `${headers[key]}, ${value}` : value;
      }
    }

    const bodyStart = match.index + match[0].length;
    if (status >= 100 && status < 200) {
      cursor = bodyStart;
      continue;
    }

    return {
      status,
      headers,
      text: raw.slice(bodyStart),
    };
  }

  throw new Error('curl fallback returned an empty HTTP response');
}

function executeCurlHttpFallback(url, init, { timeoutMs, execFileSyncImpl, secrets }) {
  const connectTimeoutSec = Math.max(1, Math.ceil(timeoutMs / 1000));
  const maxTimeSec = Math.max(25, connectTimeoutSec + 10);
  const args = [
    '--silent',
    '--show-error',
    '--include',
    '--http1.1',
    '--ipv4',
    '--retry',
    '2',
    '--connect-timeout',
    String(connectTimeoutSec),
    '--max-time',
    String(maxTimeSec),
    '--config',
    '-',
  ];
  const configInput = buildCurlConfigInput(url, init);

  let stdout;
  try {
    stdout = execFileSyncImpl('curl', args, {
      input: configInput,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 4 * 1024 * 1024,
      timeout: (maxTimeSec * 3 + 15) * 1000,
    });
  } catch (err) {
    if (err && typeof err === 'object' && (err.code === 'ENOENT' || err.errno === 'ENOENT')) {
      return { unavailable: true };
    }
    const stderr =
      err && typeof err === 'object' && err.stderr
        ? typeof err.stderr === 'string'
          ? err.stderr
          : Buffer.from(err.stderr).toString('utf8')
        : '';
    const msg = stderr.trim() || (err instanceof Error ? err.message : String(err));
    throw new Error(redactSecrets(msg, secrets));
  }

  const parsed = parseCurlIncludeResponse(stdout);
  return {
    unavailable: false,
    status: parsed.status,
    headers: parsed.headers,
    text: parsed.text,
  };
}

/**
 * Executes a raw HTTP request (HTML/JSON/404 probe) with exponential backoff retries on transient
 * network failures / retryable HTTP statuses, preserving response headers and non-retryable
 * status codes (such as 200, 404, 500). Includes optional macOS `curl --http1.1 --ipv4` fallback.
 */
export async function fetchHttpWithRetry(url, init = {}, options = {}) {
  const {
    env = process.env,
    fetchImpl = fetch,
    maxAttempts: explicitMaxAttempts,
    timeoutMs: explicitTimeoutMs,
    baseDelayMs = DEFAULT_BACKOFF_BASE_MS,
    maxDelayMs = DEFAULT_BACKOFF_MAX_MS,
    sleepImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    logger = (msg) => console.error(msg),
    enableCurlFallback,
    execFileSyncImpl = execFileSync,
    label,
    redactSecrets: extraSecrets = [],
  } = options;

  const maxAttempts = parsePositiveIntOption(
    explicitMaxAttempts,
    env?.EVOLUTION_FETCH_RETRIES,
    DEFAULT_FETCH_RETRIES,
    { min: 1, max: 10 },
  );
  const timeoutMs = parsePositiveIntOption(
    explicitTimeoutMs,
    env?.EVOLUTION_FETCH_TIMEOUT_MS,
    HTTP_TIMEOUT_MS,
    { min: 100, max: 120_000 },
  );

  const method =
    typeof init?.method === 'string' && init.method.trim() ? init.method.trim().toUpperCase() : 'GET';
  const displayLabel = label || `${method} ${url}`;
  const secrets = collectSecretsToRedact(init, env, extraSecrets);
  const shouldTryCurlFallback =
    enableCurlFallback === true || (enableCurlFallback !== false && fetchImpl === fetch);

  const { signal: externalSignal, ...restInit } = init ?? {};
  let lastFailure = null;
  let lastHttpResponse = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const attemptSignal = externalSignal ?? AbortSignal.timeout(timeoutMs);
      const res = await fetchImpl(url, {
        ...restInit,
        signal: attemptSignal,
      });
      const text = await res.text();
      const headers = headersToRecord(res.headers);

      if (!RETRYABLE_HTTP_STATUSES.has(res.status)) {
        return {
          ok: Boolean(res.ok),
          status: res.status,
          headers,
          text,
          attempts: attempt,
          transport: 'fetch',
        };
      }

      lastHttpResponse = {
        ok: Boolean(res.ok),
        status: res.status,
        headers,
        text,
        attempts: attempt,
        transport: 'fetch',
      };
      lastFailure = { kind: 'http', status: res.status };
      if (attempt < maxAttempts) {
        const delayMs = computeBackoffMs(attempt, { baseDelayMs, maxDelayMs });
        logger(
          redactSecrets(
            `[evolution-http] ${displayLabel} returned HTTP ${res.status} (attempt ${attempt}/${maxAttempts}), retrying in ${delayMs}ms`,
            secrets,
          ),
        );
        await sleepImpl(delayMs);
      }
    } catch (err) {
      if (err instanceof EvolutionConfigError) {
        throw err;
      }

      const rawMsg = err instanceof Error ? err.message : String(err);
      const causeCode =
        err &&
        typeof err === 'object' &&
        err.cause &&
        typeof err.cause === 'object' &&
        typeof err.cause.code === 'string'
          ? err.cause.code
          : '';
      const detail = causeCode && !rawMsg.includes(causeCode) ? `${rawMsg} (${causeCode})` : rawMsg;
      const redactedDetail = redactSecrets(detail, secrets);

      if (!isRetryableNetworkError(err)) {
        const verb = method === 'POST' ? 'posting' : 'fetching';
        throw new EvolutionConfigError(
          redactSecrets(`Network error ${verb} ${url}: ${redactedDetail}`, secrets),
        );
      }

      lastHttpResponse = null;
      lastFailure = { kind: 'network', message: redactedDetail };
      if (attempt < maxAttempts) {
        const delayMs = computeBackoffMs(attempt, { baseDelayMs, maxDelayMs });
        const verb = method === 'POST' ? 'posting' : 'fetching';
        logger(
          redactSecrets(
            `[evolution-http] Network error ${verb} ${url} (attempt ${attempt}/${maxAttempts}): ${redactedDetail}; retrying in ${delayMs}ms`,
            secrets,
          ),
        );
        await sleepImpl(delayMs);
      }
    }
  }

  let curlNote = '';
  if (shouldTryCurlFallback) {
    logger(
      redactSecrets(
        `[evolution-http] ${displayLabel} failed after ${maxAttempts} fetch attempt(s); trying curl --http1.1 --ipv4 fallback`,
        secrets,
      ),
    );
    try {
      const curlRes = executeCurlHttpFallback(url, init, { timeoutMs, execFileSyncImpl, secrets });
      if (curlRes && !curlRes.unavailable) {
        return {
          ok: curlRes.status >= 200 && curlRes.status < 300,
          status: curlRes.status,
          headers: curlRes.headers,
          text: curlRes.text,
          attempts: maxAttempts + 1,
          transport: 'curl',
        };
      }
      if (curlRes?.unavailable) {
        curlNote = '; curl fallback unavailable';
      }
    } catch (curlErr) {
      if (curlErr instanceof EvolutionConfigError) {
        throw curlErr;
      }
      const curlMsg = redactSecrets(curlErr instanceof Error ? curlErr.message : String(curlErr), secrets);
      curlNote = `; curl fallback also failed: ${curlMsg}`;
    }
  }

  if (lastHttpResponse) {
    return lastHttpResponse;
  }

  const verb = method === 'POST' ? 'posting' : 'fetching';
  throw new EvolutionConfigError(
    redactSecrets(
      `Network error ${verb} ${url} after ${maxAttempts} attempt(s): ${lastFailure?.message || 'unknown error'}${curlNote}`,
      secrets,
    ),
  );
}

/**
 * Executes an HTTP request expecting JSON with exponential backoff retries on transient
 * network failures / retryable HTTP statuses, plus an optional macOS `curl --http1.1 --ipv4`
 * fallback when using the real host `fetch`. Never logs secrets or tokens.
 */
export async function fetchJsonWithRetry(url, init = {}, options = {}) {
  const {
    env = process.env,
    fetchImpl = fetch,
    maxAttempts: explicitMaxAttempts,
    timeoutMs: explicitTimeoutMs,
    baseDelayMs = DEFAULT_BACKOFF_BASE_MS,
    maxDelayMs = DEFAULT_BACKOFF_MAX_MS,
    sleepImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    logger = (msg) => console.error(msg),
    enableCurlFallback,
    execFileSyncImpl = execFileSync,
    label,
    redactSecrets: extraSecrets = [],
  } = options;

  const maxAttempts = parsePositiveIntOption(
    explicitMaxAttempts,
    env?.EVOLUTION_FETCH_RETRIES,
    DEFAULT_FETCH_RETRIES,
    { min: 1, max: 10 },
  );
  const timeoutMs = parsePositiveIntOption(
    explicitTimeoutMs,
    env?.EVOLUTION_FETCH_TIMEOUT_MS,
    HTTP_TIMEOUT_MS,
    { min: 100, max: 120_000 },
  );

  const method =
    typeof init?.method === 'string' && init.method.trim() ? init.method.trim().toUpperCase() : 'GET';
  const displayLabel = label || `${method} ${url}`;
  const secrets = collectSecretsToRedact(init, env, extraSecrets);
  const shouldTryCurlFallback =
    enableCurlFallback === true || (enableCurlFallback !== false && fetchImpl === fetch);

  const { signal: externalSignal, ...restInit } = init ?? {};
  let lastFailure = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const attemptSignal = externalSignal ?? AbortSignal.timeout(timeoutMs);
      const res = await fetchImpl(url, {
        ...restInit,
        signal: attemptSignal,
      });
      const text = await res.text();
      const data = parseJsonSafely(text);

      if (res.ok) {
        return {
          ok: true,
          status: res.status,
          data,
          text,
          attempts: attempt,
          transport: 'fetch',
        };
      }

      const code = data && typeof data.code === 'string' ? ` (${data.code})` : '';
      const message = data && typeof data.message === 'string' ? `: ${data.message}` : '';

      if (!RETRYABLE_HTTP_STATUSES.has(res.status)) {
        throw new EvolutionConfigError(
          redactSecrets(`${displayLabel} failed with HTTP ${res.status}${code}${message}`, secrets),
        );
      }

      lastFailure = { kind: 'http', status: res.status, code, message };
      if (attempt < maxAttempts) {
        const delayMs = computeBackoffMs(attempt, { baseDelayMs, maxDelayMs });
        logger(
          redactSecrets(
            `[evolution-http] ${displayLabel} returned HTTP ${res.status}${code}${message} (attempt ${attempt}/${maxAttempts}), retrying in ${delayMs}ms`,
            secrets,
          ),
        );
        await sleepImpl(delayMs);
      }
    } catch (err) {
      if (err instanceof EvolutionConfigError) {
        throw err;
      }

      const rawMsg = err instanceof Error ? err.message : String(err);
      const causeCode =
        err &&
        typeof err === 'object' &&
        err.cause &&
        typeof err.cause === 'object' &&
        typeof err.cause.code === 'string'
          ? err.cause.code
          : '';
      const detail = causeCode && !rawMsg.includes(causeCode) ? `${rawMsg} (${causeCode})` : rawMsg;
      const redactedDetail = redactSecrets(detail, secrets);

      if (!isRetryableNetworkError(err)) {
        const verb = method === 'POST' ? 'posting' : 'fetching';
        throw new EvolutionConfigError(
          redactSecrets(`Network error ${verb} ${url}: ${redactedDetail}`, secrets),
        );
      }

      lastFailure = { kind: 'network', message: redactedDetail };
      if (attempt < maxAttempts) {
        const delayMs = computeBackoffMs(attempt, { baseDelayMs, maxDelayMs });
        const verb = method === 'POST' ? 'posting' : 'fetching';
        logger(
          redactSecrets(
            `[evolution-http] Network error ${verb} ${url} (attempt ${attempt}/${maxAttempts}): ${redactedDetail}; retrying in ${delayMs}ms`,
            secrets,
          ),
        );
        await sleepImpl(delayMs);
      }
    }
  }

  let curlNote = '';
  if (shouldTryCurlFallback) {
    logger(
      redactSecrets(
        `[evolution-http] ${displayLabel} failed after ${maxAttempts} fetch attempt(s); trying curl --http1.1 --ipv4 fallback`,
        secrets,
      ),
    );
    try {
      const curlRes = executeCurlFallback(url, init, { timeoutMs, execFileSyncImpl, secrets });
      if (curlRes && !curlRes.unavailable) {
        if (curlRes.status >= 200 && curlRes.status < 300) {
          return {
            ok: true,
            status: curlRes.status,
            data: curlRes.data,
            text: curlRes.text,
            attempts: maxAttempts + 1,
            transport: 'curl',
          };
        }
        const curlCode =
          curlRes.data && typeof curlRes.data.code === 'string' ? ` (${curlRes.data.code})` : '';
        const curlMessage =
          curlRes.data && typeof curlRes.data.message === 'string' ? `: ${curlRes.data.message}` : '';
        throw new EvolutionConfigError(
          redactSecrets(
            `${displayLabel} failed with HTTP ${curlRes.status}${curlCode}${curlMessage} (via curl fallback after ${maxAttempts} fetch attempt(s))`,
            secrets,
          ),
        );
      }
      if (curlRes?.unavailable) {
        curlNote = '; curl fallback unavailable';
      }
    } catch (curlErr) {
      if (curlErr instanceof EvolutionConfigError) {
        throw curlErr;
      }
      const curlMsg = redactSecrets(curlErr instanceof Error ? curlErr.message : String(curlErr), secrets);
      curlNote = `; curl fallback also failed: ${curlMsg}`;
    }
  }

  if (lastFailure?.kind === 'http') {
    throw new EvolutionConfigError(
      redactSecrets(
        `${displayLabel} failed with HTTP ${lastFailure.status}${lastFailure.code}${lastFailure.message} after ${maxAttempts} attempt(s)${curlNote}`,
        secrets,
      ),
    );
  }

  const verb = method === 'POST' ? 'posting' : 'fetching';
  throw new EvolutionConfigError(
    redactSecrets(
      `Network error ${verb} ${url} after ${maxAttempts} attempt(s): ${lastFailure?.message || 'unknown error'}${curlNote}`,
      secrets,
    ),
  );
}

export async function fetchEvolutionPending({
  apiBase = DEFAULT_API_BASE,
  token,
  env = process.env,
  fetchImpl = fetch,
  timeoutMs,
  maxAttempts,
  baseDelayMs,
  maxDelayMs,
  sleepImpl,
  logger,
  enableCurlFallback,
  execFileSyncImpl = execFileSync,
} = {}) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new EvolutionConfigError('Evolution API token is required.');
  }
  const cleanToken = token.trim();
  const base = normalizeApiBase(apiBase);
  const url = `${base}/api/evolution/pending`;

  const { data } = await fetchJsonWithRetry(
    url,
    {
      method: 'GET',
      headers: {
        authorization: `Bearer ${cleanToken}`,
        accept: 'application/json',
      },
    },
    {
      env,
      fetchImpl,
      timeoutMs,
      maxAttempts,
      baseDelayMs,
      maxDelayMs,
      sleepImpl,
      logger,
      enableCurlFallback,
      execFileSyncImpl,
      label: 'GET /api/evolution/pending',
      redactSecrets: [cleanToken],
    },
  );

  if (
    !data ||
    data.ok !== true ||
    !Array.isArray(data.pending) ||
    !data.board ||
    typeof data.board !== 'object' ||
    !Array.isArray(data.board.items)
  ) {
    throw new EvolutionConfigError('GET /api/evolution/pending returned unexpected JSON schema.');
  }

  return {
    pending: data.pending,
    board: {
      lastTriagedAt:
        typeof data.board.lastTriagedAt === 'number' && Number.isFinite(data.board.lastTriagedAt)
          ? data.board.lastTriagedAt
          : null,
      items: data.board.items,
    },
  };
}

export async function postEvolutionSync({
  apiBase = DEFAULT_API_BASE,
  token,
  payload,
  env = process.env,
  fetchImpl = fetch,
  timeoutMs,
  maxAttempts,
  baseDelayMs,
  maxDelayMs,
  sleepImpl,
  logger,
  enableCurlFallback,
  execFileSyncImpl = execFileSync,
} = {}) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new EvolutionConfigError('Evolution API token is required.');
  }
  const cleanToken = token.trim();
  const base = normalizeApiBase(apiBase);
  const url = `${base}/api/evolution/sync`;
  const origin = new URL(base).origin;
  const body = JSON.stringify(payload);
  const bodyBytes = Buffer.byteLength(body, 'utf8');
  if (bodyBytes > MAX_SYNC_BODY_BYTES) {
    throw new Error(
      `Sync payload chunk size ${bodyBytes} bytes exceeds strict limit ${MAX_SYNC_BODY_BYTES} bytes.`,
    );
  }

  const { status, data } = await fetchJsonWithRetry(
    url,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${cleanToken}`,
        origin,
      },
      body,
    },
    {
      env,
      fetchImpl,
      timeoutMs,
      maxAttempts,
      baseDelayMs,
      maxDelayMs,
      sleepImpl,
      logger,
      enableCurlFallback,
      execFileSyncImpl,
      label: 'POST /api/evolution/sync',
      redactSecrets: [cleanToken],
    },
  );

  if (!data || data.ok !== true) {
    const code = data && typeof data.code === 'string' ? ` (${data.code})` : '';
    const message = data && typeof data.message === 'string' ? `: ${data.message}` : '';
    throw new EvolutionConfigError(`POST /api/evolution/sync failed with HTTP ${status}${code}${message}`);
  }

  return data;
}

export function fetchGithubIssues({
  repo = DEFAULT_REPO,
  label = 'source:user-feedback',
  limit = 50,
  execFileSyncImpl = execFileSync,
} = {}) {
  const cleanRepo = normalizeRepoSlug(repo);
  const args = ['issue', 'list', '-R', cleanRepo, '--state', 'all', '--limit', String(limit)];
  if (typeof label === 'string' && label.trim() !== '') {
    args.push('--label', label.trim());
  }
  args.push('--json', 'number,title,state,url,labels');

  let stdout;
  try {
    stdout = execFileSyncImpl('gh', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new EvolutionConfigError(`Failed to query GitHub issues via gh CLI: ${msg}`);
  }

  try {
    const parsed = JSON.parse(stdout);
    if (!Array.isArray(parsed)) {
      throw new Error('gh issue list did not return an array');
    }
    return parsed;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new EvolutionConfigError(`Invalid JSON from gh issue list: ${msg}`);
  }
}

export function fetchGithubPullRequests({
  repo = DEFAULT_REPO,
  limit = 50,
  execFileSyncImpl = execFileSync,
} = {}) {
  const cleanRepo = normalizeRepoSlug(repo);
  const args = [
    'pr',
    'list',
    '-R',
    cleanRepo,
    '--state',
    'all',
    '--limit',
    String(limit),
    '--json',
    'number,title,state,url,mergedAt,closingIssuesReferences',
  ];

  let stdout;
  try {
    stdout = execFileSyncImpl('gh', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new EvolutionConfigError(`Failed to query GitHub pull requests via gh CLI: ${msg}`);
  }

  try {
    const parsed = JSON.parse(stdout);
    if (!Array.isArray(parsed)) {
      throw new Error('gh pr list did not return an array');
    }
    return parsed;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new EvolutionConfigError(`Invalid JSON from gh pr list: ${msg}`);
  }
}

export function isExecutedAsCli(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}
