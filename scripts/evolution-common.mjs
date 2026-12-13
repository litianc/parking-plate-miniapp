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

async function readJsonResponseSafely(res) {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function fetchEvolutionPending({
  apiBase = DEFAULT_API_BASE,
  token,
  fetchImpl = fetch,
  timeoutMs = HTTP_TIMEOUT_MS,
} = {}) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new EvolutionConfigError('Evolution API token is required.');
  }
  const base = normalizeApiBase(apiBase);
  const url = `${base}/api/evolution/pending`;

  let res;
  try {
    res = await fetchImpl(url, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${token.trim()}`,
        accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new EvolutionConfigError(`Network error fetching ${url}: ${msg}`);
  }

  const data = await readJsonResponseSafely(res);
  if (!res.ok) {
    const code = data && typeof data.code === 'string' ? ` (${data.code})` : '';
    const message = data && typeof data.message === 'string' ? `: ${data.message}` : '';
    throw new EvolutionConfigError(
      `GET /api/evolution/pending failed with HTTP ${res.status}${code}${message}`,
    );
  }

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
  fetchImpl = fetch,
  timeoutMs = HTTP_TIMEOUT_MS,
} = {}) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new EvolutionConfigError('Evolution API token is required.');
  }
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

  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token.trim()}`,
        origin,
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new EvolutionConfigError(`Network error posting ${url}: ${msg}`);
  }

  const data = await readJsonResponseSafely(res);
  if (!res.ok || !data || data.ok !== true) {
    const code = data && typeof data.code === 'string' ? ` (${data.code})` : '';
    const message = data && typeof data.message === 'string' ? `: ${data.message}` : '';
    throw new EvolutionConfigError(
      `POST /api/evolution/sync failed with HTTP ${res.status}${code}${message}`,
    );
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
