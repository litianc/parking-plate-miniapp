import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  ALLOWED_GITHUB_ISSUE_URL_RE,
  ALLOWED_GITHUB_PR_URL_RE,
  FEISHU_DEFAULT_LARK_PROFILE,
  FEISHU_KEYCHAIN_SERVICE,
  FEISHU_OPEN_API_ORIGIN,
  FEEDBACK_CATEGORIES,
  FEEDBACK_PAGE_CONTEXTS,
  KEYCHAIN_ACCOUNT,
  maskChinaMainlandPhones,
  sanitizeMultilineText,
  sanitizeSingleLineText,
} from './evolution-common.mjs';

export const FEISHU_HTTP_TIMEOUT_MS = 10_000;
export const FEISHU_STATUS_OPTIONS = ['待分拣', '已立项', '重复合并', '开发中', '已上线', '垃圾拦截'];

const SAFE_BITABLE_ID_RE = /^[A-Za-z0-9_-]{4,128}$/;
const DEFAULT_BITABLE_CONFIG_REL_PATH = ['.config', 'maskmove', 'feishu-bitable.json'];

function trimNonEmpty(val) {
  return typeof val === 'string' ? val.trim() : '';
}

function readJsonFileSafely(filePath, existsSyncImpl, readFileSyncImpl) {
  try {
    if (!filePath || !existsSyncImpl(filePath)) {
      return null;
    }
    const raw = readFileSyncImpl(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function findLarkProfileEntry(larkConfig, profileName) {
  if (!larkConfig || typeof larkConfig !== 'object') {
    return null;
  }
  if (Array.isArray(larkConfig.apps)) {
    const matched = larkConfig.apps.find(
      (entry) => entry && typeof entry === 'object' && trimNonEmpty(entry.name) === profileName,
    );
    if (matched) return matched;
  }
  if (larkConfig.profiles && typeof larkConfig.profiles === 'object' && !Array.isArray(larkConfig.profiles)) {
    const profileEntry = larkConfig.profiles[profileName];
    if (profileEntry && typeof profileEntry === 'object') {
      return profileEntry;
    }
  }
  return null;
}

export function redactFeishuCliError(raw, secrets = []) {
  let clean = typeof raw === 'string' ? raw : String(raw);
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length > 0) {
      clean = clean.split(secret).join('[REDACTED]');
    }
  }
  return clean
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[REDACTED_URL]')
    .replace(
      /(token|secret|sign|key|hook|authorization|bearer)[\s=:/]+[A-Za-z0-9_\-.]{6,}/gi,
      '$1=[REDACTED]',
    )
    .slice(0, 200);
}

/**
 * Resolves Feishu Bitable credentials without ever logging or printing secret values.
 * Priority:
 * 1. Explicit env vars (FEISHU_APP_ID / FEISHU_APP_SECRET / FEISHU_BITABLE_APP_TOKEN / FEISHU_BITABLE_TABLE_ID)
 * 2. Fallback appId/appSecret: ~/.lark-cli/config.json profile + macOS Keychain (maskmove-feishu-app-secret)
 * 3. Fallback appToken/tableId: ~/.config/maskmove/feishu-bitable.json (or FEISHU_BITABLE_CONFIG)
 */
export function resolveFeishuBitableConfig({
  env = process.env,
  homedirImpl = homedir,
  readFileSyncImpl = readFileSync,
  existsSyncImpl = existsSync,
  execFileSyncImpl = execFileSync,
  platform = process.platform,
} = {}) {
  let appId = trimNonEmpty(env?.FEISHU_APP_ID);
  let appSecret = trimNonEmpty(env?.FEISHU_APP_SECRET);
  let appToken = trimNonEmpty(env?.FEISHU_BITABLE_APP_TOKEN);
  let tableId = trimNonEmpty(env?.FEISHU_BITABLE_TABLE_ID);

  const sources = {
    appId: appId ? 'env' : null,
    appSecret: appSecret ? 'env' : null,
    appToken: appToken ? 'env' : null,
    tableId: tableId ? 'env' : null,
  };

  if (!appId || !appSecret) {
    const larkConfigPath =
      trimNonEmpty(env?.FEISHU_LARK_CONFIG_PATH) || join(homedirImpl(), '.lark-cli', 'config.json');
    const larkConfig = readJsonFileSafely(larkConfigPath, existsSyncImpl, readFileSyncImpl);
    const profileName = trimNonEmpty(env?.FEISHU_LARK_PROFILE) || FEISHU_DEFAULT_LARK_PROFILE;
    const entry = findLarkProfileEntry(larkConfig, profileName);
    if (entry) {
      if (!appId && typeof entry.appId === 'string' && entry.appId.trim()) {
        appId = entry.appId.trim();
        sources.appId = 'lark-cli';
      }
      // Note: real lark-cli stores appSecret as { source: 'keychain', id }; only accept plain strings here.
      if (!appSecret && typeof entry.appSecret === 'string' && entry.appSecret.trim()) {
        appSecret = entry.appSecret.trim();
        sources.appSecret = 'lark-cli';
      }
    }

    if (!appSecret && platform === 'darwin') {
      const account = trimNonEmpty(env?.FEISHU_KEYCHAIN_ACCOUNT) || KEYCHAIN_ACCOUNT;
      try {
        const output = execFileSyncImpl(
          'security',
          ['find-generic-password', '-s', FEISHU_KEYCHAIN_SERVICE, '-a', account, '-w'],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
        );
        const secret = trimNonEmpty(output);
        if (secret) {
          appSecret = secret;
          sources.appSecret = 'keychain';
        }
      } catch {
        // Gracefully fall through to unconfigured state when Keychain entry is absent
      }
    }
  }

  if (!appToken || !tableId || !appId) {
    const bitableConfigPath =
      trimNonEmpty(env?.FEISHU_BITABLE_CONFIG) || join(homedirImpl(), ...DEFAULT_BITABLE_CONFIG_REL_PATH);
    const bitableConfig = readJsonFileSafely(bitableConfigPath, existsSyncImpl, readFileSyncImpl);
    if (bitableConfig) {
      if (!appToken) {
        const candidate = trimNonEmpty(bitableConfig.appToken ?? bitableConfig.FEISHU_BITABLE_APP_TOKEN);
        if (candidate) {
          appToken = candidate;
          sources.appToken = 'config';
        }
      }
      if (!tableId) {
        const candidate = trimNonEmpty(bitableConfig.tableId ?? bitableConfig.FEISHU_BITABLE_TABLE_ID);
        if (candidate) {
          tableId = candidate;
          sources.tableId = 'config';
        }
      }
      if (!appId) {
        const candidate = trimNonEmpty(bitableConfig.appId ?? bitableConfig.FEISHU_APP_ID);
        if (candidate) {
          appId = candidate;
          sources.appId = 'config';
        }
      }
    }
  }

  const missing = [];
  if (!appId) missing.push('FEISHU_APP_ID');
  if (!appSecret) missing.push('FEISHU_APP_SECRET');
  if (!appToken) missing.push('FEISHU_BITABLE_APP_TOKEN');
  if (!tableId) missing.push('FEISHU_BITABLE_TABLE_ID');

  if (missing.length > 0) {
    return {
      configured: false,
      missing,
    };
  }

  if (!SAFE_BITABLE_ID_RE.test(appToken) || !SAFE_BITABLE_ID_RE.test(tableId)) {
    return {
      configured: false,
      missing: [],
      invalid: 'invalid_bitable_identifier',
    };
  }

  return {
    configured: true,
    appId,
    appSecret,
    appToken,
    tableId,
    sources,
  };
}

export function mapPlanStatusToFeishu(planStatus) {
  switch (planStatus) {
    case 'planned':
      return '已立项';
    case 'in_progress':
      return '开发中';
    case 'shipped':
      return '已上线';
    case 'declined':
      return '垃圾拦截';
    default:
      return '已立项';
  }
}

export function mapTriageStatusToFeishu(updateStatus, planStatus) {
  if (updateStatus === 'rejected') {
    return '垃圾拦截';
  }
  if (updateStatus === 'duplicate') {
    return '重复合并';
  }
  if (updateStatus === 'triaged') {
    return mapPlanStatusToFeishu(planStatus);
  }
  return '待分拣';
}

export function formatFeishuTier(tier) {
  if (tier === 'auto') return 'tier:auto';
  if (tier === 'human-review') return 'tier:human-review';
  return undefined;
}

export function formatFeishuIssueUrl(issueNumber, issueUrl) {
  if (typeof issueUrl !== 'string' || !ALLOWED_GITHUB_ISSUE_URL_RE.test(issueUrl)) {
    return undefined;
  }
  const resolvedNum =
    typeof issueNumber === 'number' && Number.isSafeInteger(issueNumber) && issueNumber > 0
      ? issueNumber
      : Number(issueUrl.slice(issueUrl.lastIndexOf('/') + 1));
  return {
    text: `#${resolvedNum}`,
    link: issueUrl,
  };
}

export function formatFeishuPrUrl(prNumber, prUrl) {
  if (typeof prUrl !== 'string' || !ALLOWED_GITHUB_PR_URL_RE.test(prUrl)) {
    return undefined;
  }
  const resolvedNum =
    typeof prNumber === 'number' && Number.isSafeInteger(prNumber) && prNumber > 0
      ? prNumber
      : Number(prUrl.slice(prUrl.lastIndexOf('/') + 1));
  return {
    text: `PR #${resolvedNum}`,
    link: prUrl,
  };
}

export function buildFeishuNote({ updateStatus, plan, triageReason } = {}) {
  const parts = [];
  if (plan?.status === 'declined') {
    parts.push('计划已婉拒/关闭（declined）');
  }
  if (typeof triageReason === 'string' && triageReason.trim()) {
    parts.push(triageReason.trim());
  }
  if (parts.length === 0) {
    if (updateStatus === 'duplicate') {
      parts.push('重复建议已归并');
    } else if (updateStatus === 'rejected') {
      parts.push('已拦截归档');
    } else if (plan?.status === 'shipped') {
      parts.push('已合入上线');
    } else if (plan?.status === 'in_progress') {
      parts.push('开发中');
    } else {
      parts.push('已立项同步');
    }
  }
  return maskChinaMainlandPhones(sanitizeSingleLineText(parts.join('；'), 240));
}

function buildPlanLinkedFields(plan) {
  const tierLabel = formatFeishuTier(plan?.tier);
  const publicTitle =
    typeof plan?.publicTitle === 'string' && plan.publicTitle.trim()
      ? maskChinaMainlandPhones(sanitizeSingleLineText(plan.publicTitle, 60))
      : undefined;
  const githubIssue = formatFeishuIssueUrl(plan?.issueNumber, plan?.issueUrl);
  const githubPr = formatFeishuPrUrl(plan?.prNumber, plan?.prUrl);

  return {
    ...(tierLabel ? { 风险分级: tierLabel } : {}),
    ...(publicTitle ? { 公开计划标题: publicTitle } : {}),
    ...(githubIssue ? { 'GitHub Issue': githubIssue } : {}),
    ...(githubPr ? { 'GitHub PR': githubPr } : {}),
  };
}

function buildCreateSubmissionFields(submission, fallbackPlan, feedbackId) {
  const rawTitle = submission?.title ?? fallbackPlan?.publicTitle ?? feedbackId;
  const rawDetail = submission?.detail ?? fallbackPlan?.publicSummary ?? '';
  const rawCategory = submission?.category ?? fallbackPlan?.category;
  const category = FEEDBACK_CATEGORIES.includes(rawCategory) ? rawCategory : 'feature';
  const pageContext = FEEDBACK_PAGE_CONTEXTS.includes(submission?.pageContext)
    ? submission.pageContext
    : 'other';
  const nickname =
    typeof submission?.nickname === 'string' && submission.nickname.trim()
      ? maskChinaMainlandPhones(sanitizeSingleLineText(submission.nickname, 40))
      : '';
  const createdAt =
    typeof submission?.createdAt === 'number' && Number.isFinite(submission.createdAt)
      ? Math.trunc(submission.createdAt)
      : Date.now();

  return {
    feedbackId,
    原始标题: maskChinaMainlandPhones(sanitizeSingleLineText(rawTitle, 120)),
    原始详情: maskChinaMainlandPhones(sanitizeMultilineText(rawDetail, 600)),
    分类: category,
    页面模块: pageContext,
    访客昵称: nickname,
    提交时间: createdAt,
  };
}

/**
 * Pure deterministic planner building Feishu Bitable record upsert payloads
 * for triaged / duplicate / rejected feedback items. Never includes `deviceHash`.
 */
export function buildFeishuUpsertActions({
  pendingSnapshot = [],
  boardSnapshot = [],
  updates = [],
  upsertPlans = [],
} = {}) {
  const pendingById = new Map();
  if (Array.isArray(pendingSnapshot)) {
    for (const sub of pendingSnapshot) {
      if (sub && typeof sub === 'object' && typeof sub.id === 'string') {
        pendingById.set(sub.id, sub);
      }
    }
  }

  const planById = new Map();
  if (Array.isArray(boardSnapshot)) {
    for (const plan of boardSnapshot) {
      if (plan && typeof plan === 'object' && typeof plan.id === 'string') {
        planById.set(plan.id, plan);
      }
    }
  }
  if (Array.isArray(upsertPlans)) {
    for (const plan of upsertPlans) {
      if (plan && typeof plan === 'object' && typeof plan.id === 'string') {
        planById.set(plan.id, plan);
      }
    }
  }

  const actions = [];
  if (!Array.isArray(updates)) {
    return actions;
  }

  for (const upd of updates) {
    if (!upd || typeof upd !== 'object' || typeof upd.feedbackId !== 'string') {
      continue;
    }
    const plan = upd.status === 'rejected' || !upd.planId ? undefined : planById.get(upd.planId);
    const feishuStatus = mapTriageStatusToFeishu(upd.status, plan?.status);
    const noteText = buildFeishuNote({
      updateStatus: upd.status,
      plan,
      triageReason: upd.triageReason,
    });

    const updateFields = {
      当前状态: feishuStatus,
      ...(plan ? buildPlanLinkedFields(plan) : {}),
      处理备注: noteText,
    };

    const submission = pendingById.get(upd.feedbackId);
    const createFields = {
      ...buildCreateSubmissionFields(submission, plan, upd.feedbackId),
      ...updateFields,
    };

    actions.push({
      feedbackId: upd.feedbackId,
      updateStatus: upd.status,
      planId: upd.planId ?? null,
      feishuStatus,
      updateFields,
      createFields,
    });
  }

  return actions;
}

/**
 * Pure deterministic planner for existing board plans whose status, Issue, or PR drifted
 * (e.g. PR opened -> `开发中`, PR merged -> `已上线`, Issue closed wontfix -> `垃圾拦截`).
 */
export function buildFeishuPlanStatusSyncActions({ boardSnapshot = [], upsertPlans = [] } = {}) {
  const boardById = new Map();
  if (Array.isArray(boardSnapshot)) {
    for (const item of boardSnapshot) {
      if (item && typeof item === 'object' && typeof item.id === 'string') {
        boardById.set(item.id, item);
      }
    }
  }

  const actions = [];
  if (!Array.isArray(upsertPlans)) {
    return actions;
  }

  for (const plan of upsertPlans) {
    if (!plan || typeof plan !== 'object' || typeof plan.id !== 'string') {
      continue;
    }
    const existing = boardById.get(plan.id);
    if (!existing || typeof existing.publicTitle !== 'string' || !existing.publicTitle.trim()) {
      continue;
    }

    const changed =
      existing.status !== plan.status ||
      existing.tier !== plan.tier ||
      existing.publicTitle !== plan.publicTitle ||
      existing.issueUrl !== plan.issueUrl ||
      existing.prUrl !== plan.prUrl ||
      existing.issueNumber !== plan.issueNumber ||
      existing.prNumber !== plan.prNumber;

    if (!changed) {
      continue;
    }

    const feishuStatus = mapPlanStatusToFeishu(plan.status);
    const linkedFields = buildPlanLinkedFields(plan);
    const declinedNote =
      plan.status === 'declined' ? buildFeishuNote({ updateStatus: 'triaged', plan }) : undefined;

    const duplicateUpdateFields = {
      ...linkedFields,
      ...(declinedNote ? { 处理备注: declinedNote } : {}),
    };

    const updateFields = {
      当前状态: feishuStatus,
      ...duplicateUpdateFields,
    };

    actions.push({
      planId: plan.id,
      matchPublicTitle: existing.publicTitle,
      nextPublicTitle: plan.publicTitle,
      feishuStatus,
      updateFields,
      duplicateUpdateFields,
    });
  }

  return actions;
}

async function requestFeishuJson(url, { method = 'POST', headers = {}, body, fetchImpl, timeoutMs }) {
  const res = await fetchImpl(url, {
    method,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = (await res.text()).slice(0, 1024);
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  const code = typeof json?.code === 'number' ? json.code : undefined;
  const msg = typeof json?.msg === 'string' ? json.msg : '';
  if (!res.ok || (code !== undefined && code !== 0)) {
    const codePart = code !== undefined ? `code=${code}` : `HTTP ${res.status}`;
    throw new Error(`${codePart} ${msg || text}`.trim());
  }
  return json;
}

async function fetchTenantAccessToken({ appId, appSecret, fetchImpl, timeoutMs }) {
  const url = `${FEISHU_OPEN_API_ORIGIN}/open-apis/auth/v3/tenant_access_token/internal`;
  const data = await requestFeishuJson(url, {
    method: 'POST',
    body: { app_id: appId, app_secret: appSecret },
    fetchImpl,
    timeoutMs,
  });
  const token = typeof data?.tenant_access_token === 'string' ? data.tenant_access_token.trim() : '';
  if (!token) {
    throw new Error('Feishu auth response missing tenant_access_token');
  }
  return token;
}

async function searchFeishuRecords({
  appToken,
  tableId,
  token,
  fieldName,
  value,
  pageSize = 5,
  fetchImpl,
  timeoutMs,
}) {
  const url = `${FEISHU_OPEN_API_ORIGIN}/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records/search`;
  const data = await requestFeishuJson(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: {
      filter: {
        conjunction: 'and',
        conditions: [
          {
            field_name: fieldName,
            operator: 'is',
            value: [value],
          },
        ],
      },
      page_size: pageSize,
    },
    fetchImpl,
    timeoutMs,
  });
  return Array.isArray(data?.data?.items) ? data.data.items : [];
}

async function updateFeishuRecord({ appToken, tableId, recordId, token, fields, fetchImpl, timeoutMs }) {
  const url = `${FEISHU_OPEN_API_ORIGIN}/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records/${encodeURIComponent(recordId)}`;
  await requestFeishuJson(url, {
    method: 'PUT',
    headers: { authorization: `Bearer ${token}` },
    body: { fields },
    fetchImpl,
    timeoutMs,
  });
}

async function createFeishuRecord({ appToken, tableId, token, fields, fetchImpl, timeoutMs }) {
  const url = `${FEISHU_OPEN_API_ORIGIN}/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records`;
  const data = await requestFeishuJson(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: { fields },
    fetchImpl,
    timeoutMs,
  });
  return typeof data?.data?.record?.record_id === 'string' ? data.data.record.record_id : null;
}

/**
 * Reconciles nightly triage updates and plan status writebacks with Feishu Bitable.
 * In `--dry-run` mode, builds and returns planned actions without touching Keychain or network.
 * When credentials are absent in live mode, logs a single-line skip and returns cleanly.
 */
export async function syncTriageToFeishuBitable({
  pendingSnapshot = [],
  boardSnapshot = [],
  updates = [],
  upsertPlans = [],
  dryRun = false,
  skipFeishu = false,
  env = process.env,
  fetchImpl = fetch,
  execFileSyncImpl = execFileSync,
  homedirImpl = homedir,
  readFileSyncImpl = readFileSync,
  existsSyncImpl = existsSync,
  platform = process.platform,
  logger = (msg) => console.error(msg),
  timeoutMs = FEISHU_HTTP_TIMEOUT_MS,
} = {}) {
  if (skipFeishu) {
    return {
      ok: true,
      dryRun,
      skipped: true,
      reason: 'skip-feishu flag',
      actions: [],
      planSyncActions: [],
      created: 0,
      updated: 0,
      failed: 0,
      errors: [],
    };
  }

  const actions = buildFeishuUpsertActions({
    pendingSnapshot,
    boardSnapshot,
    updates,
    upsertPlans,
  });
  const planSyncActions = buildFeishuPlanStatusSyncActions({
    boardSnapshot,
    upsertPlans,
  });

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      skipped: false,
      actions,
      planSyncActions,
      created: 0,
      updated: 0,
      failed: 0,
      errors: [],
    };
  }

  if (actions.length === 0 && planSyncActions.length === 0) {
    return {
      ok: true,
      dryRun: false,
      skipped: true,
      reason: 'no changes to sync',
      actions,
      planSyncActions,
      created: 0,
      updated: 0,
      failed: 0,
      errors: [],
    };
  }

  const config = resolveFeishuBitableConfig({
    env,
    homedirImpl,
    readFileSyncImpl,
    existsSyncImpl,
    execFileSyncImpl,
    platform,
  });

  if (!config.configured) {
    logger('[evolution-feishu] skipped: not configured');
    return {
      ok: true,
      dryRun: false,
      skipped: true,
      reason: config.invalid || 'not configured',
      actions,
      planSyncActions,
      created: 0,
      updated: 0,
      failed: 0,
      errors: [],
    };
  }

  let token = '';
  try {
    token = await fetchTenantAccessToken({
      appId: config.appId,
      appSecret: config.appSecret,
      fetchImpl,
      timeoutMs,
    });
  } catch (err) {
    const msg = redactFeishuCliError(err instanceof Error ? err.message : String(err), [config.appSecret]);
    return {
      ok: false,
      dryRun: false,
      skipped: false,
      actions,
      planSyncActions,
      created: 0,
      updated: 0,
      failed: actions.length + planSyncActions.length,
      errors: [`tenant_access_token failed: ${msg}`],
    };
  }

  let created = 0;
  let updated = 0;
  let failed = 0;
  const errors = [];
  const touchedRecordIds = new Set();

  for (const action of actions) {
    try {
      const items = await searchFeishuRecords({
        appToken: config.appToken,
        tableId: config.tableId,
        token,
        fieldName: 'feedbackId',
        value: action.feedbackId,
        pageSize: 5,
        fetchImpl,
        timeoutMs,
      });

      const existingRecordId = typeof items[0]?.record_id === 'string' ? items[0].record_id : null;
      if (existingRecordId) {
        await updateFeishuRecord({
          appToken: config.appToken,
          tableId: config.tableId,
          recordId: existingRecordId,
          token,
          fields: action.updateFields,
          fetchImpl,
          timeoutMs,
        });
        updated += 1;
        touchedRecordIds.add(existingRecordId);
      } else {
        const newRecordId = await createFeishuRecord({
          appToken: config.appToken,
          tableId: config.tableId,
          token,
          fields: action.createFields,
          fetchImpl,
          timeoutMs,
        });
        created += 1;
        if (newRecordId) {
          touchedRecordIds.add(newRecordId);
        }
      }
    } catch (err) {
      failed += 1;
      const msg = redactFeishuCliError(err instanceof Error ? err.message : String(err), [
        config.appSecret,
        token,
      ]);
      errors.push(`${action.feedbackId}: ${msg}`);
    }
  }

  for (const planAction of planSyncActions) {
    try {
      const items = await searchFeishuRecords({
        appToken: config.appToken,
        tableId: config.tableId,
        token,
        fieldName: '公开计划标题',
        value: planAction.matchPublicTitle,
        pageSize: 100,
        fetchImpl,
        timeoutMs,
      });

      for (const item of items) {
        const recordId = typeof item?.record_id === 'string' ? item.record_id : null;
        if (!recordId || touchedRecordIds.has(recordId)) {
          continue;
        }
        const currentStatus = item?.fields?.['当前状态'];
        const fields =
          currentStatus === '重复合并' ? planAction.duplicateUpdateFields : planAction.updateFields;
        await updateFeishuRecord({
          appToken: config.appToken,
          tableId: config.tableId,
          recordId,
          token,
          fields,
          fetchImpl,
          timeoutMs,
        });
        updated += 1;
        touchedRecordIds.add(recordId);
      }
    } catch (err) {
      failed += 1;
      const msg = redactFeishuCliError(err instanceof Error ? err.message : String(err), [
        config.appSecret,
        token,
      ]);
      errors.push(`plan:${planAction.planId}: ${msg}`);
    }
  }

  return {
    ok: failed === 0,
    dryRun: false,
    skipped: false,
    actions,
    planSyncActions,
    created,
    updated,
    failed,
    errors,
  };
}
