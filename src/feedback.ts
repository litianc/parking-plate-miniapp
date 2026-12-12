import {
  generateRandomToken,
  getBeijingDateKey,
  sanitizeMultilineText,
  sanitizeSingleLineText,
  signHmac,
  verifyHmac,
} from './security';
import {
  EVOLUTION_PLAN_STATUSES,
  EVOLUTION_RISK_TIERS,
  FEEDBACK_CATEGORIES,
  FEEDBACK_PAGE_CONTEXTS,
  type EvolutionPlanStatus,
  type EvolutionRiskTier,
  type FeedbackCategory,
  type FeedbackPageContext,
  type FeedbackSubmission,
  type PublicEvolutionBoard,
  type PublicEvolutionPlanItem,
  type StoredEvolutionBoard,
} from './types';

// NOTE: This module intentionally NEVER imports `Env` or references `MOVE_CAR_KV`.
// Every KV helper accepts ONLY `feedbackKv: KVNamespace` to enforce physical isolation at compile time.

export const FB_ITEM_PREFIX = 'fb:item:';
export const FB_PENDING_IDS_KEY = 'fb:pending_ids:v1';
export const FB_PUBLIC_BOARD_KEY = 'fb:public_board:v1';
export const FB_RL_DEV_PREFIX = 'fb:rl:dev:';
export const FB_RL_GLOBAL_PREFIX = 'fb:rl:global:';
export const FB_SIGNING_SECRET_KEY = 'fb:signing_secret:v1';

export const FEEDBACK_ITEM_TTL_SECONDS = 7_776_000; // 90 days
export const FEEDBACK_RATE_LIMIT_TTL_SECONDS = 172_800; // 48 hours
export const FEEDBACK_MIN_DWELL_MS = 3_000;
export const FEEDBACK_TICKET_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours
export const FEEDBACK_DEVICE_COOLDOWN_SECONDS = 60;
export const FEEDBACK_DEVICE_DAILY_LIMIT = 5;
export const FEEDBACK_GLOBAL_DAILY_LIMIT = 100;
export const MAX_PENDING_FEEDBACK_IDS = 200;
export const MAX_PUBLIC_BOARD_ITEMS = 100;
export const MAX_SYNC_BATCH_ITEMS = 50;

export const ALLOWED_GITHUB_REPO_URL_RE =
  /^https:\/\/github\.com\/litianc\/parking-plate-miniapp\/(issues|pull)\/\d+$/;

const CHINA_MOBILE_PHONE_RE = /(?<!\d)(1[3-9]\d)\d{4}(\d{4})(?!\d)/g;
const RAW_CHINA_MOBILE_CHECK_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/;
const SAFE_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;
const SAFE_FEEDBACK_ID_RE = /^fb_[A-Za-z0-9_-]{6,64}$/;

export interface ValidatedFeedbackInput {
  category: FeedbackCategory;
  pageContext: FeedbackPageContext;
  title: string;
  detail: string;
  nickname?: string;
}

export interface FeedbackRateState {
  dateKey: string;
  devCount: number;
  globalCount: number;
  pendingIds: string[];
}

export interface EvolutionFeedbackUpdateInput {
  feedbackId: string;
  status: 'triaged' | 'duplicate' | 'rejected';
  planId?: string;
  triageReason?: string;
}

export interface EvolutionPlanUpsertInput {
  id: string;
  category: FeedbackCategory;
  publicTitle: string;
  publicSummary: string;
  status: EvolutionPlanStatus;
  tier: EvolutionRiskTier;
  mergedCount: number;
  issueNumber?: number;
  issueUrl?: string;
  prNumber?: number;
  prUrl?: string;
  createdAt?: number;
  updatedAt?: number;
  shippedAt?: number;
}

export interface ValidatedEvolutionSyncPayload {
  updates: EvolutionFeedbackUpdateInput[];
  upsertPlans: EvolutionPlanUpsertInput[];
  removePlanIds: string[];
  lastTriagedAt: number;
}

export function isValidFeedbackCategory(value: unknown): value is FeedbackCategory {
  return typeof value === 'string' && (FEEDBACK_CATEGORIES as readonly string[]).includes(value);
}

export function isValidFeedbackPageContext(value: unknown): value is FeedbackPageContext {
  return typeof value === 'string' && (FEEDBACK_PAGE_CONTEXTS as readonly string[]).includes(value);
}

export function isValidEvolutionPlanStatus(value: unknown): value is EvolutionPlanStatus {
  return typeof value === 'string' && (EVOLUTION_PLAN_STATUSES as readonly string[]).includes(value);
}

export function isValidEvolutionRiskTier(value: unknown): value is EvolutionRiskTier {
  return typeof value === 'string' && (EVOLUTION_RISK_TIERS as readonly string[]).includes(value);
}

export function isAllowedGithubRepoUrl(url: unknown): url is string {
  return typeof url === 'string' && ALLOWED_GITHUB_REPO_URL_RE.test(url);
}

export function maskChinaMainlandPhones(input: string): string {
  return input.replace(CHINA_MOBILE_PHONE_RE, '$1****$2');
}

export function hasUnsafePublicText(raw: string): boolean {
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

async function getOrCreateFeedbackSigningSecret(feedbackKv: KVNamespace): Promise<string> {
  const existing = await feedbackKv.get(FB_SIGNING_SECRET_KEY);
  if (existing) {
    return existing;
  }
  const created = generateRandomToken(24);
  await feedbackKv.put(FB_SIGNING_SECRET_KEY, created);
  return created;
}

export async function issueFeedbackFormTicket(feedbackKv: KVNamespace, now = Date.now()): Promise<string> {
  const secret = await getOrCreateFeedbackSigningSecret(feedbackKv);
  const nonce = generateRandomToken(8);
  const ts = Math.floor(now);
  const sig = await signHmac(secret, `fb-ticket:${ts}:${nonce}`);
  return `${ts}.${nonce}.${sig}`;
}

export async function verifyFeedbackFormTicket(
  feedbackKv: KVNamespace,
  ticket: unknown,
  now = Date.now(),
): Promise<
  { ok: true } | { ok: false; reason: 'too_fast'; waitSeconds: number } | { ok: false; reason: 'invalid' }
> {
  if (typeof ticket !== 'string' || !ticket) {
    return { ok: false, reason: 'invalid' };
  }
  const parts = ticket.split('.');
  if (parts.length !== 3) {
    return { ok: false, reason: 'invalid' };
  }
  const [tsStr, nonce, sig] = parts;
  if (!tsStr || !nonce || !sig) {
    return { ok: false, reason: 'invalid' };
  }
  if (
    !/^\d{10,16}$/.test(tsStr) ||
    !/^[A-Za-z0-9_-]{6,32}$/.test(nonce) ||
    !/^[A-Za-z0-9_-]{16,128}$/.test(sig)
  ) {
    return { ok: false, reason: 'invalid' };
  }

  const issuedAt = Number(tsStr);
  if (!Number.isSafeInteger(issuedAt) || issuedAt <= 0 || issuedAt > now + 5000) {
    return { ok: false, reason: 'invalid' };
  }
  if (now - issuedAt > FEEDBACK_TICKET_MAX_AGE_MS) {
    return { ok: false, reason: 'invalid' };
  }

  const secret = await feedbackKv.get(FB_SIGNING_SECRET_KEY);
  if (!secret) {
    return { ok: false, reason: 'invalid' };
  }

  const valid = await verifyHmac(secret, `fb-ticket:${tsStr}:${nonce}`, sig);
  if (!valid) {
    return { ok: false, reason: 'invalid' };
  }

  const elapsedMs = now - issuedAt;
  if (elapsedMs < FEEDBACK_MIN_DWELL_MS) {
    const waitSeconds = Math.max(1, Math.ceil((FEEDBACK_MIN_DWELL_MS - elapsedMs) / 1000));
    return { ok: false, reason: 'too_fast', waitSeconds };
  }

  return { ok: true };
}

export function validateFeedbackSubmissionInput(
  body: Record<string, unknown>,
): { ok: true; data: ValidatedFeedbackInput } | { ok: false; message: string } {
  if (!isValidFeedbackCategory(body.category)) {
    return { ok: false, message: '请选择有效的反馈分类' };
  }

  let pageContext: FeedbackPageContext = 'other';
  if (body.pageContext !== undefined && body.pageContext !== '') {
    if (!isValidFeedbackPageContext(body.pageContext)) {
      return { ok: false, message: '无效的页面上下文选项' };
    }
    pageContext = body.pageContext;
  }

  if (typeof body.title !== 'string') {
    return { ok: false, message: '请填写反馈标题（4~80 字）' };
  }
  const cleanTitle = sanitizeSingleLineText(body.title, 81);
  if (cleanTitle.length < 4) {
    return { ok: false, message: '反馈标题至少需要 4 个字符' };
  }
  if (cleanTitle.length > 80) {
    return { ok: false, message: '反馈标题不能超过 80 个字符' };
  }

  if (typeof body.detail !== 'string') {
    return { ok: false, message: '请填写反馈详情（10~500 字）' };
  }
  const cleanDetail = sanitizeMultilineText(body.detail, 501);
  if (cleanDetail.length < 10) {
    return { ok: false, message: '反馈详情至少需要 10 个字符，便于我们理解场景' };
  }
  if (cleanDetail.length > 500) {
    return { ok: false, message: '反馈详情不能超过 500 个字符' };
  }

  let maskedNickname: string | undefined;
  if (body.nickname !== undefined && body.nickname !== null && body.nickname !== '') {
    if (typeof body.nickname !== 'string') {
      return { ok: false, message: '昵称格式无效' };
    }
    const cleanNick = sanitizeSingleLineText(body.nickname, 21);
    if (cleanNick.length > 20) {
      return { ok: false, message: '昵称不能超过 20 个字符' };
    }
    const masked = maskChinaMainlandPhones(cleanNick);
    if (masked) {
      maskedNickname = masked;
    }
  }

  return {
    ok: true,
    data: {
      category: body.category,
      pageContext,
      title: maskChinaMainlandPhones(cleanTitle),
      detail: maskChinaMainlandPhones(cleanDetail),
      ...(maskedNickname ? { nickname: maskedNickname } : {}),
    },
  };
}

export async function getPendingFeedbackIds(feedbackKv: KVNamespace): Promise<string[]> {
  const raw = await feedbackKv.get<unknown>(FB_PENDING_IDS_KEY, 'json');
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((item): item is string => typeof item === 'string' && SAFE_FEEDBACK_ID_RE.test(item));
}

export async function getStoredEvolutionBoard(feedbackKv: KVNamespace): Promise<StoredEvolutionBoard> {
  const raw = await feedbackKv.get<unknown>(FB_PUBLIC_BOARD_KEY, 'json');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { lastTriagedAt: null, items: [] };
  }
  const obj = raw as { lastTriagedAt?: unknown; items?: unknown };
  const lastTriagedAt =
    typeof obj.lastTriagedAt === 'number' && Number.isFinite(obj.lastTriagedAt) ? obj.lastTriagedAt : null;
  const items = Array.isArray(obj.items)
    ? obj.items.filter(
        (entry): entry is PublicEvolutionPlanItem =>
          Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry),
      )
    : [];
  return { lastTriagedAt, items };
}

export function toPublicEvolutionPlanItem(item: PublicEvolutionPlanItem): PublicEvolutionPlanItem {
  const issueUrl = isAllowedGithubRepoUrl(item.issueUrl) ? item.issueUrl : undefined;
  const prUrl = isAllowedGithubRepoUrl(item.prUrl) ? item.prUrl : undefined;
  return {
    id: item.id,
    category: item.category,
    publicTitle: item.publicTitle,
    publicSummary: item.publicSummary,
    status: item.status,
    tier: item.tier,
    mergedCount: item.mergedCount,
    ...(typeof item.issueNumber === 'number' && Number.isSafeInteger(item.issueNumber) && item.issueNumber > 0
      ? { issueNumber: item.issueNumber }
      : {}),
    ...(issueUrl ? { issueUrl } : {}),
    ...(typeof item.prNumber === 'number' && Number.isSafeInteger(item.prNumber) && item.prNumber > 0
      ? { prNumber: item.prNumber }
      : {}),
    ...(prUrl ? { prUrl } : {}),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    ...(typeof item.shippedAt === 'number' && Number.isFinite(item.shippedAt)
      ? { shippedAt: item.shippedAt }
      : {}),
  };
}

export function toPublicEvolutionBoard(
  board: StoredEvolutionBoard,
  options: {
    enabled: boolean;
    pendingCount: number;
    formTicket: string | null;
  },
): PublicEvolutionBoard {
  return {
    enabled: options.enabled,
    pendingCount: options.pendingCount,
    lastTriagedAt: board.lastTriagedAt,
    formTicket: options.formTicket,
    items: board.items.slice(0, MAX_PUBLIC_BOARD_ITEMS).map(toPublicEvolutionPlanItem),
  };
}

export function createDisabledEvolutionBoardPayload(): PublicEvolutionBoard {
  return {
    enabled: false,
    pendingCount: 0,
    lastTriagedAt: null,
    formTicket: null,
    items: [],
  };
}

/**
 * Concurrently fetches `fb:pending_ids:v1`, `fb:public_board:v1`, and `fb:signing_secret:v1`
 * (via `issueFeedbackFormTicket`) in parallel before projection through `toPublicEvolutionBoard`.
 */
export async function getPublicEvolutionBoardPayload(
  feedbackKv: KVNamespace,
  now = Date.now(),
): Promise<PublicEvolutionBoard> {
  const [pendingIds, board, formTicket] = await Promise.all([
    getPendingFeedbackIds(feedbackKv),
    getStoredEvolutionBoard(feedbackKv),
    issueFeedbackFormTicket(feedbackKv, now),
  ]);

  return toPublicEvolutionBoard(board, {
    enabled: true,
    pendingCount: pendingIds.length,
    formTicket,
  });
}

export async function checkFeedbackRateLimit(
  feedbackKv: KVNamespace,
  deviceHash: string,
  now = Date.now(),
): Promise<
  | { allowed: true; state: FeedbackRateState }
  | {
      allowed: false;
      status: 429;
      code: 'GLOBAL_DAILY_LIMIT' | 'PENDING_QUEUE_FULL' | 'DEVICE_COOLDOWN' | 'DEVICE_DAILY_LIMIT';
      message: string;
      retryAfter?: number;
    }
> {
  const dateKey = getBeijingDateKey(now);
  const devKey = `${FB_RL_DEV_PREFIX}${deviceHash}:${dateKey}`;
  const globalKey = `${FB_RL_GLOBAL_PREFIX}${dateKey}`;

  const [devRecord, globalRaw, pendingIds] = await Promise.all([
    feedbackKv.get<{ count?: unknown; lastAt?: unknown }>(devKey, 'json'),
    feedbackKv.get(globalKey),
    getPendingFeedbackIds(feedbackKv),
  ]);

  const globalCount = globalRaw && Number.isFinite(Number(globalRaw)) ? Math.max(0, Number(globalRaw)) : 0;
  if (globalCount >= FEEDBACK_GLOBAL_DAILY_LIMIT) {
    return {
      allowed: false,
      status: 429,
      code: 'GLOBAL_DAILY_LIMIT',
      message: `今日全站反馈接收已达每日保护上限（${FEEDBACK_GLOBAL_DAILY_LIMIT} 条），请明日再来反馈`,
    };
  }

  if (pendingIds.length >= MAX_PENDING_FEEDBACK_IDS) {
    return {
      allowed: false,
      status: 429,
      code: 'PENDING_QUEUE_FULL',
      message: '今日待分拣队列已满，请等待今晚 22:00 分拣释放额度后再提交',
    };
  }

  const devLastAt =
    devRecord && typeof devRecord.lastAt === 'number' && Number.isFinite(devRecord.lastAt)
      ? devRecord.lastAt
      : 0;
  if (devLastAt > 0 && now >= devLastAt) {
    const elapsedSec = Math.floor((now - devLastAt) / 1000);
    if (elapsedSec < FEEDBACK_DEVICE_COOLDOWN_SECONDS) {
      const retryAfter = FEEDBACK_DEVICE_COOLDOWN_SECONDS - elapsedSec;
      return {
        allowed: false,
        status: 429,
        code: 'DEVICE_COOLDOWN',
        retryAfter,
        message: `提交过于频繁，请 ${retryAfter} 秒后再试`,
      };
    }
  }

  const devCount =
    devRecord && typeof devRecord.count === 'number' && Number.isFinite(devRecord.count)
      ? Math.max(0, devRecord.count)
      : 0;
  if (devCount >= FEEDBACK_DEVICE_DAILY_LIMIT) {
    return {
      allowed: false,
      status: 429,
      code: 'DEVICE_DAILY_LIMIT',
      message: `当前设备今日反馈已达上限（${FEEDBACK_DEVICE_DAILY_LIMIT} 条），感谢您的建议`,
    };
  }

  return {
    allowed: true,
    state: {
      dateKey,
      devCount,
      globalCount,
      pendingIds,
    },
  };
}

export async function saveFeedbackSubmission(
  feedbackKv: KVNamespace,
  input: ValidatedFeedbackInput,
  deviceHash: string,
  rateState: FeedbackRateState,
  now = Date.now(),
): Promise<{ submission: FeedbackSubmission; pendingCount: number }> {
  const id = `fb_${generateRandomToken(12)}`;
  const submission: FeedbackSubmission = {
    id,
    category: input.category,
    pageContext: input.pageContext,
    title: input.title,
    detail: input.detail,
    ...(input.nickname ? { nickname: input.nickname } : {}),
    deviceHash,
    status: 'new',
    createdAt: now,
    updatedAt: now,
  };

  const nextPendingIds = [...rateState.pendingIds.filter((existing) => existing !== id), id].slice(
    -MAX_PENDING_FEEDBACK_IDS,
  );
  const devKey = `${FB_RL_DEV_PREFIX}${deviceHash}:${rateState.dateKey}`;
  const globalKey = `${FB_RL_GLOBAL_PREFIX}${rateState.dateKey}`;

  await Promise.all([
    feedbackKv.put(`${FB_ITEM_PREFIX}${id}`, JSON.stringify(submission), {
      expirationTtl: FEEDBACK_ITEM_TTL_SECONDS,
    }),
    feedbackKv.put(FB_PENDING_IDS_KEY, JSON.stringify(nextPendingIds)),
    feedbackKv.put(devKey, JSON.stringify({ count: rateState.devCount + 1, lastAt: now }), {
      expirationTtl: FEEDBACK_RATE_LIMIT_TTL_SECONDS,
    }),
    feedbackKv.put(globalKey, String(rateState.globalCount + 1), {
      expirationTtl: FEEDBACK_RATE_LIMIT_TTL_SECONDS,
    }),
  ]);

  return { submission, pendingCount: nextPendingIds.length };
}

export async function listPendingEvolutionData(feedbackKv: KVNamespace): Promise<{
  pending: FeedbackSubmission[];
  board: StoredEvolutionBoard;
}> {
  const [pendingIds, board] = await Promise.all([
    getPendingFeedbackIds(feedbackKv),
    getStoredEvolutionBoard(feedbackKv),
  ]);

  const items = await Promise.all(
    pendingIds.map((id) => feedbackKv.get<FeedbackSubmission>(`${FB_ITEM_PREFIX}${id}`, 'json')),
  );

  const pending = items.filter((item): item is FeedbackSubmission => Boolean(item && item.status === 'new'));

  return {
    pending,
    board: {
      lastTriagedAt: board.lastTriagedAt,
      items: board.items.map(toPublicEvolutionPlanItem),
    },
  };
}

function parseOptionalPositiveInt(
  val: unknown,
  fieldName: string,
): { ok: true; value?: number } | { ok: false; message: string } {
  if (val === undefined || val === null) {
    return { ok: true };
  }
  if (typeof val !== 'number' || !Number.isSafeInteger(val) || val <= 0) {
    return { ok: false, message: `${fieldName} 必须为正整数` };
  }
  return { ok: true, value: val };
}

function parseOptionalTimestamp(
  val: unknown,
  fieldName: string,
): { ok: true; value?: number } | { ok: false; message: string } {
  if (val === undefined || val === null) {
    return { ok: true };
  }
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) {
    return { ok: false, message: `${fieldName} 时间戳无效` };
  }
  return { ok: true, value: val };
}

export function validateEvolutionSyncPayload(
  body: Record<string, unknown>,
  now = Date.now(),
): { ok: true; data: ValidatedEvolutionSyncPayload } | { ok: false; message: string } {
  const updates: EvolutionFeedbackUpdateInput[] = [];
  if (body.updates !== undefined) {
    if (!Array.isArray(body.updates)) {
      return { ok: false, message: 'updates 必须为数组' };
    }
    if (body.updates.length > MAX_SYNC_BATCH_ITEMS) {
      return { ok: false, message: `单次 updates 最多允许 ${MAX_SYNC_BATCH_ITEMS} 条` };
    }
    for (const rawUpdate of body.updates) {
      if (!rawUpdate || typeof rawUpdate !== 'object' || Array.isArray(rawUpdate)) {
        return { ok: false, message: 'updates 项必须为对象' };
      }
      const u = rawUpdate as Record<string, unknown>;
      if (typeof u.feedbackId !== 'string' || !SAFE_FEEDBACK_ID_RE.test(u.feedbackId)) {
        return { ok: false, message: 'feedbackId 格式无效' };
      }
      if (u.status !== 'triaged' && u.status !== 'duplicate' && u.status !== 'rejected') {
        return { ok: false, message: 'feedback status 仅允许 triaged / duplicate / rejected' };
      }
      let planId: string | undefined;
      if (u.planId !== undefined && u.planId !== null && u.planId !== '') {
        if (typeof u.planId !== 'string' || !SAFE_ID_RE.test(u.planId)) {
          return { ok: false, message: 'planId 格式无效' };
        }
        planId = u.planId;
      }
      let triageReason: string | undefined;
      if (u.triageReason !== undefined && u.triageReason !== null && u.triageReason !== '') {
        if (typeof u.triageReason !== 'string') {
          return { ok: false, message: 'triageReason 必须为字符串' };
        }
        const cleaned = sanitizeSingleLineText(u.triageReason, 161);
        if (cleaned.length > 160) {
          return { ok: false, message: 'triageReason 不能超过 160 个字符' };
        }
        triageReason = maskChinaMainlandPhones(cleaned);
      }
      updates.push({
        feedbackId: u.feedbackId,
        status: u.status,
        ...(planId ? { planId } : {}),
        ...(triageReason ? { triageReason } : {}),
      });
    }
  }

  const upsertPlans: EvolutionPlanUpsertInput[] = [];
  if (body.upsertPlans !== undefined) {
    if (!Array.isArray(body.upsertPlans)) {
      return { ok: false, message: 'upsertPlans 必须为数组' };
    }
    if (body.upsertPlans.length > MAX_SYNC_BATCH_ITEMS) {
      return { ok: false, message: `单次 upsertPlans 最多允许 ${MAX_SYNC_BATCH_ITEMS} 条` };
    }
    for (const rawPlan of body.upsertPlans) {
      if (!rawPlan || typeof rawPlan !== 'object' || Array.isArray(rawPlan)) {
        return { ok: false, message: 'upsertPlans 项必须为对象' };
      }
      const p = rawPlan as Record<string, unknown>;
      if (typeof p.id !== 'string' || !SAFE_ID_RE.test(p.id)) {
        return { ok: false, message: 'plan id 格式无效' };
      }
      if (!isValidFeedbackCategory(p.category)) {
        return { ok: false, message: 'plan category 无效' };
      }
      if (typeof p.publicTitle !== 'string') {
        return { ok: false, message: 'publicTitle 必须为字符串' };
      }
      const publicTitle = sanitizeSingleLineText(p.publicTitle, 61);
      if (publicTitle.length < 1 || publicTitle.length > 60) {
        return { ok: false, message: 'publicTitle 长度必须为 1~60 个字符' };
      }
      if (hasUnsafePublicText(publicTitle)) {
        return { ok: false, message: 'publicTitle 禁止包含 URL、HTML 标签、Markdown 链接或手机号' };
      }

      if (typeof p.publicSummary !== 'string') {
        return { ok: false, message: 'publicSummary 必须为字符串' };
      }
      const publicSummary = sanitizeSingleLineText(p.publicSummary, 121);
      if (publicSummary.length < 1 || publicSummary.length > 120) {
        return { ok: false, message: 'publicSummary 长度必须为 1~120 个字符' };
      }
      if (hasUnsafePublicText(publicSummary)) {
        return { ok: false, message: 'publicSummary 禁止包含 URL、HTML 标签、Markdown 链接或手机号' };
      }

      if (!isValidEvolutionPlanStatus(p.status)) {
        return { ok: false, message: 'plan status 无效' };
      }
      if (!isValidEvolutionRiskTier(p.tier)) {
        return { ok: false, message: 'plan tier 无效' };
      }
      if (
        typeof p.mergedCount !== 'number' ||
        !Number.isSafeInteger(p.mergedCount) ||
        p.mergedCount < 1 ||
        p.mergedCount > 10_000
      ) {
        return { ok: false, message: 'mergedCount 必须为 1~10000 的整数' };
      }

      const issueNum = parseOptionalPositiveInt(p.issueNumber, 'issueNumber');
      if (!issueNum.ok) return issueNum;
      const prNum = parseOptionalPositiveInt(p.prNumber, 'prNumber');
      if (!prNum.ok) return prNum;

      let issueUrl: string | undefined;
      if (p.issueUrl !== undefined && p.issueUrl !== null && p.issueUrl !== '') {
        if (!isAllowedGithubRepoUrl(p.issueUrl)) {
          return { ok: false, message: 'issueUrl 必须严格匹配当前仓库 GitHub Issue/PR 地址' };
        }
        issueUrl = p.issueUrl;
      }

      let prUrl: string | undefined;
      if (p.prUrl !== undefined && p.prUrl !== null && p.prUrl !== '') {
        if (!isAllowedGithubRepoUrl(p.prUrl)) {
          return { ok: false, message: 'prUrl 必须严格匹配当前仓库 GitHub Issue/PR 地址' };
        }
        prUrl = p.prUrl;
      }

      const createdAtRes = parseOptionalTimestamp(p.createdAt, 'createdAt');
      if (!createdAtRes.ok) return createdAtRes;
      const updatedAtRes = parseOptionalTimestamp(p.updatedAt, 'updatedAt');
      if (!updatedAtRes.ok) return updatedAtRes;
      const shippedAtRes = parseOptionalTimestamp(p.shippedAt, 'shippedAt');
      if (!shippedAtRes.ok) return shippedAtRes;

      upsertPlans.push({
        id: p.id,
        category: p.category,
        publicTitle,
        publicSummary,
        status: p.status,
        tier: p.tier,
        mergedCount: p.mergedCount,
        ...(issueNum.value !== undefined ? { issueNumber: issueNum.value } : {}),
        ...(issueUrl ? { issueUrl } : {}),
        ...(prNum.value !== undefined ? { prNumber: prNum.value } : {}),
        ...(prUrl ? { prUrl } : {}),
        ...(createdAtRes.value !== undefined ? { createdAt: createdAtRes.value } : {}),
        ...(updatedAtRes.value !== undefined ? { updatedAt: updatedAtRes.value } : {}),
        ...(shippedAtRes.value !== undefined ? { shippedAt: shippedAtRes.value } : {}),
      });
    }
  }

  const removePlanIds: string[] = [];
  if (body.removePlanIds !== undefined) {
    if (!Array.isArray(body.removePlanIds)) {
      return { ok: false, message: 'removePlanIds 必须为数组' };
    }
    if (body.removePlanIds.length > MAX_SYNC_BATCH_ITEMS) {
      return { ok: false, message: `单次 removePlanIds 最多允许 ${MAX_SYNC_BATCH_ITEMS} 条` };
    }
    for (const rawId of body.removePlanIds) {
      if (typeof rawId !== 'string' || !SAFE_ID_RE.test(rawId)) {
        return { ok: false, message: 'removePlanIds 包含无效 ID' };
      }
      removePlanIds.push(rawId);
    }
  }

  const lastTriagedAtRes = parseOptionalTimestamp(body.lastTriagedAt, 'lastTriagedAt');
  if (!lastTriagedAtRes.ok) {
    return lastTriagedAtRes;
  }

  return {
    ok: true,
    data: {
      updates,
      upsertPlans,
      removePlanIds,
      lastTriagedAt: lastTriagedAtRes.value ?? now,
    },
  };
}

export async function applyEvolutionSync(
  feedbackKv: KVNamespace,
  payload: ValidatedEvolutionSyncPayload,
  now = Date.now(),
): Promise<{ pendingCount: number; boardCount: number; lastTriagedAt: number }> {
  const [pendingIds, board] = await Promise.all([
    getPendingFeedbackIds(feedbackKv),
    getStoredEvolutionBoard(feedbackKv),
  ]);

  const removedFeedbackIds = new Set<string>(payload.updates.map((u) => u.feedbackId));
  const uniqueUpdateIds = Array.from(removedFeedbackIds);
  const existingFeedbacks = await Promise.all(
    uniqueUpdateIds.map((id) => feedbackKv.get<FeedbackSubmission>(`${FB_ITEM_PREFIX}${id}`, 'json')),
  );
  const feedbackById = new Map<string, FeedbackSubmission>();
  for (let i = 0; i < uniqueUpdateIds.length; i++) {
    const id = uniqueUpdateIds[i];
    const item = existingFeedbacks[i];
    if (id && item) {
      feedbackById.set(id, item);
    }
  }

  const itemWrites: Promise<void>[] = [];
  for (const update of payload.updates) {
    const existing = feedbackById.get(update.feedbackId);
    if (!existing) {
      continue;
    }
    const nextItem: FeedbackSubmission = {
      ...existing,
      status: update.status,
      ...(update.planId ? { planId: update.planId } : {}),
      ...(update.triageReason ? { triageReason: update.triageReason } : {}),
      updatedAt: now,
    };
    if (!update.planId) {
      delete nextItem.planId;
    }
    feedbackById.set(update.feedbackId, nextItem);
    itemWrites.push(
      feedbackKv.put(`${FB_ITEM_PREFIX}${update.feedbackId}`, JSON.stringify(nextItem), {
        expirationTtl: FEEDBACK_ITEM_TTL_SECONDS,
      }),
    );
  }

  const nextPendingIds = pendingIds.filter((id) => !removedFeedbackIds.has(id));
  const pendingChanged = nextPendingIds.length !== pendingIds.length;

  const planMap = new Map<string, PublicEvolutionPlanItem>();
  for (const existingPlan of board.items) {
    planMap.set(existingPlan.id, toPublicEvolutionPlanItem(existingPlan));
  }

  for (const incoming of payload.upsertPlans) {
    const existing = planMap.get(incoming.id);
    const createdAt = incoming.createdAt ?? existing?.createdAt ?? now;
    const updatedAt = incoming.updatedAt ?? now;
    const shippedAt =
      incoming.status === 'shipped' ? (incoming.shippedAt ?? existing?.shippedAt ?? now) : undefined;
    const nextPlan: PublicEvolutionPlanItem = toPublicEvolutionPlanItem({
      id: incoming.id,
      category: incoming.category,
      publicTitle: incoming.publicTitle,
      publicSummary: incoming.publicSummary,
      status: incoming.status,
      tier: incoming.tier,
      mergedCount: incoming.mergedCount,
      ...(incoming.issueNumber !== undefined ? { issueNumber: incoming.issueNumber } : {}),
      ...(incoming.issueUrl ? { issueUrl: incoming.issueUrl } : {}),
      ...(incoming.prNumber !== undefined ? { prNumber: incoming.prNumber } : {}),
      ...(incoming.prUrl ? { prUrl: incoming.prUrl } : {}),
      createdAt,
      updatedAt,
      ...(shippedAt !== undefined ? { shippedAt } : {}),
    });
    planMap.set(nextPlan.id, nextPlan);
  }

  for (const removeId of payload.removePlanIds) {
    planMap.delete(removeId);
  }

  const nextItems = Array.from(planMap.values())
    .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt)
    .slice(0, MAX_PUBLIC_BOARD_ITEMS);

  const nextBoard: StoredEvolutionBoard = {
    lastTriagedAt: payload.lastTriagedAt,
    items: nextItems,
  };

  const writes: Promise<void>[] = [
    ...itemWrites,
    feedbackKv.put(FB_PUBLIC_BOARD_KEY, JSON.stringify(nextBoard)),
  ];
  if (pendingChanged) {
    writes.push(feedbackKv.put(FB_PENDING_IDS_KEY, JSON.stringify(nextPendingIds)));
  }

  await Promise.all(writes);

  return {
    pendingCount: nextPendingIds.length,
    boardCount: nextItems.length,
    lastTriagedAt: payload.lastTriagedAt,
  };
}
