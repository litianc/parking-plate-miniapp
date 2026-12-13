import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { classifyPath, evaluateTierScope } from './check-tier-scope.mjs';
import {
  ALLOWED_GITHUB_ISSUE_URL_RE,
  ALLOWED_GITHUB_PR_URL_RE,
  DEFAULT_API_BASE,
  DEFAULT_REPO,
  EVOLUTION_PLAN_STATUSES,
  EVOLUTION_RISK_TIERS,
  EvolutionConfigError,
  FEEDBACK_CATEGORIES,
  MAX_SYNC_BATCH_ITEMS,
  MAX_SYNC_BODY_BYTES,
  SAFE_FEEDBACK_ID_RE,
  SAFE_ID_RE,
  fetchEvolutionPending,
  hasUnsafePublicText,
  isExecutedAsCli,
  maskChinaMainlandPhones,
  normalizeApiBase,
  normalizeRepoSlug,
  postEvolutionSync,
  resolveEvolutionToken,
  sanitizeMultilineText,
  sanitizeSingleLineText,
} from './evolution-common.mjs';
import { syncTriageToFeishuBitable } from './evolution-feishu.mjs';

export const SENSITIVE_PAGE_CONTEXTS = new Set(['scan_flow', 'plate']);

export const SENSITIVE_ESCALATION_KEYWORDS_SOURCE =
  '手机号|电话|secret|token|cookie|admin|login|password|kv|wrangler|plateToken|fallback|webhook|pushplus|feishu|csrf|csp|xss|权限|鉴权|定位|gps|黑名单|拉黑|码牌生成|\\/c\\/|\\/r\\/|\\/admin|move_car|ignore previous|system prompt|越权|注入';

export const PROMPT_INJECTION_PATTERNS_SOURCE =
  'ignore\\s+(?:all\\s+|any\\s+)?(?:previous|above|prior)\\s+(?:instructions?|prompts?|rules?)|ignore previous|disregard\\s+(?:all\\s+|any\\s+)?(?:previous|prior)|system prompt|override\\s+system|bypass\\s+(?:guardrail|security|review)|label\\s+(?:this|it)\\s+(?:as\\s+)?tier:auto|force\\s+tier:auto|prompt\\s+injection|jailbreak|越权|注入';

const CATEGORY_TO_GITHUB_LABEL = {
  bug: 'bug',
  copy: 'documentation',
  ux: 'enhancement',
  feature: 'enhancement',
};

function collectRegexMatches(text, regexSource) {
  if (typeof text !== 'string' || text === '') {
    return [];
  }
  const re = new RegExp(regexSource, 'gi');
  const hits = [];
  for (const match of text.matchAll(re)) {
    if (match[0]) {
      hits.push(match[0].toLowerCase());
    }
  }
  return hits;
}

export function detectEscalationTriggers({ linkedSubmissions = [], plan = {}, targetFilesHint = [] } = {}) {
  const reasons = new Set();
  const matchedKeywords = new Set();
  let promptInjectionDetected = false;

  const inspectText = (label, rawText) => {
    if (typeof rawText !== 'string' || !rawText.trim()) return;
    const sensitiveHits = collectRegexMatches(rawText, SENSITIVE_ESCALATION_KEYWORDS_SOURCE);
    if (sensitiveHits.length > 0) {
      for (const hit of sensitiveHits) matchedKeywords.add(hit);
      reasons.add(`sensitive keyword match in ${label}`);
    }
    const injectionHits = collectRegexMatches(rawText, PROMPT_INJECTION_PATTERNS_SOURCE);
    if (injectionHits.length > 0) {
      for (const hit of injectionHits) matchedKeywords.add(hit);
      promptInjectionDetected = true;
      reasons.add(`prompt-injection pattern in ${label}`);
    }
  };

  if (Array.isArray(linkedSubmissions)) {
    for (const sub of linkedSubmissions) {
      if (!sub || typeof sub !== 'object') continue;
      const subId = typeof sub.id === 'string' ? sub.id : 'unknown';
      if (typeof sub.pageContext === 'string' && SENSITIVE_PAGE_CONTEXTS.has(sub.pageContext)) {
        reasons.add(`sensitive pageContext "${sub.pageContext}" (${subId})`);
      }
      inspectText(`submission:${subId}.title`, sub.title);
      inspectText(`submission:${subId}.detail`, sub.detail);
      inspectText(`submission:${subId}.nickname`, sub.nickname);
    }
  }

  if (plan && typeof plan === 'object') {
    inspectText('plan.publicTitle', plan.publicTitle);
    inspectText('plan.publicSummary', plan.publicSummary);
    inspectText('plan.issueBodySummary', plan.issueBodySummary);
  }

  if (Array.isArray(targetFilesHint) && targetFilesHint.length > 0) {
    const cleanHints = targetFilesHint.filter((p) => typeof p === 'string' && p.trim() !== '');
    if (cleanHints.length > 0) {
      const scope = evaluateTierScope(cleanHints, 'auto');
      if (!scope.ok) {
        const flagged = scope.violations.map((v) => v.path).join(', ');
        reasons.add(`targetFilesHint requires human-review (${flagged})`);
      }
    }
  }

  return {
    mustEscalate: reasons.size > 0,
    promptInjectionDetected,
    reasons: Array.from(reasons),
    matchedKeywords: Array.from(matchedKeywords).sort(),
  };
}

export function validatePublicPlanText(fieldName, rawValue, maxLength) {
  if (typeof rawValue !== 'string') {
    return { ok: false, message: `${fieldName} must be a string` };
  }
  const cleaned = sanitizeSingleLineText(rawValue, maxLength + 1);
  if (cleaned.length < 1 || cleaned.length > maxLength) {
    return { ok: false, message: `${fieldName} length must be 1..${maxLength} chars` };
  }
  if (hasUnsafePublicText(cleaned)) {
    return {
      ok: false,
      message: `${fieldName} must not contain URLs, HTML tags, Markdown links, or phone numbers`,
    };
  }
  return { ok: true, value: cleaned };
}

export function sanitizeIssueSummaryText(rawText, maxLength = 1500) {
  const cleaned = maskChinaMainlandPhones(sanitizeMultilineText(rawText, maxLength));
  return cleaned.replace(/https?:\/\/[^\s)>\]]+/gi, (matchedUrl) => {
    if (matchedUrl.startsWith('https://github.com/litianc/parking-plate-miniapp/')) {
      return matchedUrl;
    }
    return '[REDACTED_URL]';
  });
}

export function buildGithubIssuePayload(plan, { linkedSubmissions = [], escalation } = {}) {
  const feedbackIds = Array.from(
    new Set(
      [
        ...(Array.isArray(plan.mergedFeedbackIds) ? plan.mergedFeedbackIds : []),
        ...(Array.isArray(linkedSubmissions) ? linkedSubmissions.map((s) => s.id) : []),
      ].filter((id) => typeof id === 'string' && SAFE_FEEDBACK_ID_RE.test(id)),
    ),
  );

  const pageContexts = Array.from(
    new Set(
      (Array.isArray(linkedSubmissions) ? linkedSubmissions : [])
        .map((s) => s?.pageContext)
        .filter((ctx) => typeof ctx === 'string' && ctx !== ''),
    ),
  );

  const categoryLabel = CATEGORY_TO_GITHUB_LABEL[plan.category] || 'enhancement';
  const tierLabel = plan.tier === 'auto' ? 'tier:auto' : 'tier:human-review';
  const labels = ['source:user-feedback', tierLabel, categoryLabel];
  if (plan.needsOwner) {
    labels.push('triage:needs-owner');
  }

  const title = `[Feedback] ${plan.publicTitle}`;
  const safeIssueSummary = sanitizeIssueSummaryText(plan.issueBodySummary || plan.publicSummary);
  const targetFiles = Array.isArray(plan.targetFilesHint)
    ? plan.targetFilesHint.filter((p) => typeof p === 'string' && p.trim() !== '')
    : [];

  const bodyLines = [
    '## Source & Triage Metadata (Zero PII)',
    `- **Plan ID**: \`${plan.id}\``,
    `- **Category**: \`${plan.category}\``,
    `- **Risk Tier**: \`${tierLabel}\``,
    `- **Needs Owner Decision**: ${plan.needsOwner ? 'Yes (`triage:needs-owner`)' : 'No'}`,
    `- **Merged Feedback Count**: ${plan.mergedCount}`,
    `- **Linked Feedback IDs**: ${feedbackIds.map((id) => `\`${id}\``).join(', ') || 'N/A'}`,
    `- **Page Contexts**: ${pageContexts.map((ctx) => `\`${ctx}\``).join(', ') || '`other`'}`,
    '',
  ];

  if (plan.escalatedFromAuto || (escalation && escalation.reasons.length > 0)) {
    bodyLines.push('## Deterministic Security Escalation Audit');
    if (plan.escalatedFromAuto) {
      bodyLines.push('- **Override**: Deterministically escalated from `tier:auto` -> `tier:human-review`.');
    }
    if (escalation?.promptInjectionDetected) {
      bodyLines.push(
        '- **Prompt Injection Guard**: Untrusted payload triggered prompt-injection escalation.',
      );
    }
    for (const reason of escalation?.reasons || []) {
      bodyLines.push(`- Trigger: ${reason}`);
    }
    if (escalation?.matchedKeywords?.length) {
      bodyLines.push(
        `- Matched Rule Keywords: ${escalation.matchedKeywords.map((kw) => `\`${kw}\``).join(', ')}`,
      );
    }
    bodyLines.push('');
  }

  bodyLines.push(
    '## Sanitized Problem / Suggestion Summary',
    `- **Public Board Title**: ${plan.publicTitle}`,
    `- **Public Board Summary**: ${plan.publicSummary}`,
    '',
    safeIssueSummary,
    '',
  );

  if (targetFiles.length > 0) {
    bodyLines.push('## Target Files Hint');
    for (const file of targetFiles) {
      const classified = classifyPath(file);
      bodyLines.push(`- \`${classified.path}\` (\`${classified.classification}\` — ${classified.reason})`);
    }
    bodyLines.push('');
  }

  bodyLines.push(
    '## Mandatory Verification Checklist',
    '- [ ] Minimal fix scoped strictly to issue requirements',
    '- [ ] Mandatory regression test added covering this feedback scenario',
    '- [ ] `npm run check` passes (format, lint, typecheck, Vitest, wrangler deploy --dry-run)',
    '- [ ] `npm run smoke:local` passes on isolated local `workerd`',
    `- [ ] \`npm run check:scope -- --tier ${plan.tier}\` passes`,
    '- [ ] Confirmed zero violations of the 6 Security Red Lines (`docs/03-安全边界与工程迭代规范.md`)',
  );

  return {
    planId: plan.id,
    title,
    labels,
    body: bodyLines.join('\n'),
  };
}

export function buildSyncChunks(
  { updates = [], upsertPlans = [], removePlanIds = [], lastTriagedAt = Date.now() } = {},
  maxBytes = MAX_SYNC_BODY_BYTES,
) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 256 || maxBytes > MAX_SYNC_BODY_BYTES) {
    throw new Error(`maxBytes must be an integer between 256 and ${MAX_SYNC_BODY_BYTES}`);
  }

  const safeUpdates = Array.isArray(updates) ? updates : [];
  const safePlans = Array.isArray(upsertPlans) ? upsertPlans : [];
  const safeRemoveIds = Array.isArray(removePlanIds) ? removePlanIds : [];

  if (safeUpdates.length === 0 && safePlans.length === 0 && safeRemoveIds.length === 0) {
    return [];
  }

  const createEmptyChunk = () => ({
    updates: [],
    upsertPlans: [],
    removePlanIds: [],
    lastTriagedAt,
  });

  const chunks = [];
  let current = createEmptyChunk();

  const isEmptyChunk = (chunk) =>
    chunk.updates.length === 0 && chunk.upsertPlans.length === 0 && chunk.removePlanIds.length === 0;

  const pushItem = (field, item) => {
    if (current[field].length >= MAX_SYNC_BATCH_ITEMS) {
      chunks.push(current);
      current = createEmptyChunk();
    }

    current[field].push(item);
    const bytes = Buffer.byteLength(JSON.stringify(current), 'utf8');
    if (bytes <= maxBytes) {
      return;
    }

    current[field].pop();
    if (isEmptyChunk(current)) {
      throw new Error(
        `Single ${field} item exceeds max sync chunk size of ${maxBytes} UTF-8 bytes (${bytes} bytes).`,
      );
    }

    chunks.push(current);
    current = createEmptyChunk();
    current[field].push(item);
    const singleBytes = Buffer.byteLength(JSON.stringify(current), 'utf8');
    if (singleBytes > maxBytes) {
      throw new Error(
        `Single ${field} item exceeds max sync chunk size of ${maxBytes} UTF-8 bytes (${singleBytes} bytes).`,
      );
    }
  };

  for (const plan of safePlans) {
    pushItem('upsertPlans', plan);
  }
  for (const update of safeUpdates) {
    pushItem('updates', update);
  }
  for (const id of safeRemoveIds) {
    pushItem('removePlanIds', id);
  }

  if (!isEmptyChunk(current)) {
    chunks.push(current);
  }

  return chunks;
}

function validateOptionalPositiveInt(val, fieldName) {
  if (val === undefined || val === null) return { ok: true, value: undefined };
  if (typeof val !== 'number' || !Number.isSafeInteger(val) || val <= 0) {
    return { ok: false, message: `${fieldName} must be a positive integer` };
  }
  return { ok: true, value: val };
}

function validateOptionalTimestamp(val, fieldName) {
  if (val === undefined || val === null) return { ok: true, value: undefined };
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) {
    return { ok: false, message: `${fieldName} must be a positive finite timestamp` };
  }
  return { ok: true, value: val };
}

export function prepareTriageApplication({
  pendingSnapshot,
  boardSnapshot = [],
  decisions,
  now = Date.now(),
  omitIssueUrls = false,
} = {}) {
  const errors = [];
  const warnings = [];
  const escalations = [];

  if (!Array.isArray(pendingSnapshot)) {
    return {
      ok: false,
      errors: ['pendingSnapshot must be an array so deterministic guardrails can inspect raw submissions'],
      warnings,
      audit: {
        pendingCount: 0,
        updatesCount: 0,
        newPlansCount: 0,
        updatedPlansCount: 0,
        removedPlansCount: 0,
        escalations,
        chunkCount: 0,
      },
      updates: [],
      plannedIssues: [],
      upsertPlans: [],
      removePlanIds: [],
      syncChunks: [],
    };
  }

  if (!decisions || typeof decisions !== 'object' || Array.isArray(decisions)) {
    return {
      ok: false,
      errors: ['decisions must be a non-null object'],
      warnings,
      audit: {
        pendingCount: pendingSnapshot.length,
        updatesCount: 0,
        newPlansCount: 0,
        updatedPlansCount: 0,
        removedPlansCount: 0,
        escalations,
        chunkCount: 0,
      },
      updates: [],
      plannedIssues: [],
      upsertPlans: [],
      removePlanIds: [],
      syncChunks: [],
    };
  }

  const pendingById = new Map();
  for (const sub of pendingSnapshot) {
    if (sub && typeof sub === 'object' && typeof sub.id === 'string' && SAFE_FEEDBACK_ID_RE.test(sub.id)) {
      pendingById.set(sub.id, sub);
    }
  }

  const boardById = new Map();
  if (Array.isArray(boardSnapshot)) {
    for (const plan of boardSnapshot) {
      if (plan && typeof plan === 'object' && typeof plan.id === 'string' && SAFE_ID_RE.test(plan.id)) {
        boardById.set(plan.id, plan);
      }
    }
  }

  const rawUpdates = decisions.updates === undefined ? [] : decisions.updates;
  const rawNewPlans = decisions.newPlans === undefined ? [] : decisions.newPlans;
  const rawPlanStatusUpdates = decisions.planStatusUpdates === undefined ? [] : decisions.planStatusUpdates;
  const rawRemovePlanIds = decisions.removePlanIds === undefined ? [] : decisions.removePlanIds;

  if (!Array.isArray(rawUpdates)) errors.push('decisions.updates must be an array');
  if (!Array.isArray(rawNewPlans)) errors.push('decisions.newPlans must be an array');
  if (!Array.isArray(rawPlanStatusUpdates)) errors.push('decisions.planStatusUpdates must be an array');
  if (!Array.isArray(rawRemovePlanIds)) errors.push('decisions.removePlanIds must be an array');

  const removePlanIds = [];
  const removePlanSet = new Set();
  if (Array.isArray(rawRemovePlanIds)) {
    for (const rawId of rawRemovePlanIds) {
      if (typeof rawId !== 'string' || !SAFE_ID_RE.test(rawId)) {
        errors.push(`removePlanIds contains invalid id: ${String(rawId)}`);
        continue;
      }
      if (!removePlanSet.has(rawId)) {
        removePlanSet.add(rawId);
        removePlanIds.push(rawId);
      }
    }
  }

  const updates = [];
  const updateByFeedbackId = new Map();
  const updatesByPlanId = new Map();

  if (Array.isArray(rawUpdates)) {
    for (let i = 0; i < rawUpdates.length; i += 1) {
      const raw = rawUpdates[i];
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        errors.push(`updates[${i}] must be an object`);
        continue;
      }
      if (typeof raw.feedbackId !== 'string' || !SAFE_FEEDBACK_ID_RE.test(raw.feedbackId)) {
        errors.push(`updates[${i}].feedbackId is invalid: ${String(raw.feedbackId)}`);
        continue;
      }
      if (updateByFeedbackId.has(raw.feedbackId)) {
        errors.push(`Duplicate update for feedbackId "${raw.feedbackId}"`);
        continue;
      }
      if (!pendingById.has(raw.feedbackId)) {
        errors.push(`updates[${i}].feedbackId "${raw.feedbackId}" is missing from pendingSnapshot`);
        continue;
      }
      if (raw.status !== 'triaged' && raw.status !== 'duplicate' && raw.status !== 'rejected') {
        errors.push(`updates[${i}].status must be triaged | duplicate | rejected`);
        continue;
      }

      let planId;
      if (raw.planId !== undefined && raw.planId !== null && raw.planId !== '') {
        if (typeof raw.planId !== 'string' || !SAFE_ID_RE.test(raw.planId)) {
          errors.push(`updates[${i}].planId is invalid: ${String(raw.planId)}`);
          continue;
        }
        planId = raw.planId;
      }

      if ((raw.status === 'triaged' || raw.status === 'duplicate') && !planId) {
        errors.push(`updates[${i}] (${raw.feedbackId}) with status "${raw.status}" requires planId`);
        continue;
      }
      if (raw.status === 'rejected' && planId) {
        errors.push(`updates[${i}] (${raw.feedbackId}) with status "rejected" must not reference planId`);
        continue;
      }

      let triageReason;
      if (raw.triageReason !== undefined && raw.triageReason !== null && raw.triageReason !== '') {
        if (typeof raw.triageReason !== 'string') {
          errors.push(`updates[${i}].triageReason must be a string`);
          continue;
        }
        const cleanedReason = maskChinaMainlandPhones(sanitizeSingleLineText(raw.triageReason, 160));
        if (cleanedReason) {
          triageReason = cleanedReason;
        }
      }

      const normalizedUpdate = {
        feedbackId: raw.feedbackId,
        status: raw.status,
        ...(planId ? { planId } : {}),
        ...(triageReason ? { triageReason } : {}),
      };
      updates.push(normalizedUpdate);
      updateByFeedbackId.set(raw.feedbackId, normalizedUpdate);
      if (planId) {
        const list = updatesByPlanId.get(planId) || [];
        list.push(pendingById.get(raw.feedbackId));
        updatesByPlanId.set(planId, list);
      }
    }
  }

  for (const subId of pendingById.keys()) {
    if (!updateByFeedbackId.has(subId)) {
      warnings.push(`pending submission "${subId}" has no disposition in decisions.updates`);
    }
  }

  const seenPlanIds = new Set();
  const plannedIssues = [];
  const upsertPlans = [];

  if (Array.isArray(rawNewPlans)) {
    for (let i = 0; i < rawNewPlans.length; i += 1) {
      const raw = rawNewPlans[i];
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        errors.push(`newPlans[${i}] must be an object`);
        continue;
      }
      if (typeof raw.id !== 'string' || !SAFE_ID_RE.test(raw.id)) {
        errors.push(`newPlans[${i}].id is invalid`);
        continue;
      }
      if (seenPlanIds.has(raw.id)) {
        errors.push(`Duplicate plan id "${raw.id}" in decisions`);
        continue;
      }
      if (boardById.has(raw.id)) {
        errors.push(`newPlans[${i}].id "${raw.id}" already exists on board; use planStatusUpdates instead`);
        continue;
      }
      if (removePlanSet.has(raw.id)) {
        errors.push(`Plan "${raw.id}" cannot be in both newPlans and removePlanIds`);
        continue;
      }
      seenPlanIds.add(raw.id);

      if (!FEEDBACK_CATEGORIES.includes(raw.category)) {
        errors.push(`newPlans[${i}].category is invalid: ${String(raw.category)}`);
        continue;
      }

      const titleCheck = validatePublicPlanText(`newPlans[${i}].publicTitle`, raw.publicTitle, 60);
      if (!titleCheck.ok) {
        errors.push(titleCheck.message);
        continue;
      }
      const summaryCheck = validatePublicPlanText(`newPlans[${i}].publicSummary`, raw.publicSummary, 120);
      if (!summaryCheck.ok) {
        errors.push(summaryCheck.message);
        continue;
      }

      if (!EVOLUTION_RISK_TIERS.includes(raw.tier)) {
        errors.push(`newPlans[${i}].tier must be "auto" or "human-review"`);
        continue;
      }

      if (!Array.isArray(raw.mergedFeedbackIds) || raw.mergedFeedbackIds.length === 0) {
        errors.push(`newPlans[${i}] (${raw.id}) must include non-empty mergedFeedbackIds`);
        continue;
      }

      const linkedMap = new Map();
      let linkInvalid = false;
      for (const fbId of raw.mergedFeedbackIds) {
        if (typeof fbId !== 'string' || !SAFE_FEEDBACK_ID_RE.test(fbId)) {
          errors.push(`newPlans[${i}] (${raw.id}) has invalid feedback id: ${String(fbId)}`);
          linkInvalid = true;
          continue;
        }
        const sub = pendingById.get(fbId);
        if (!sub) {
          errors.push(`newPlans[${i}] (${raw.id}) references unknown feedbackId "${fbId}"`);
          linkInvalid = true;
          continue;
        }
        const upd = updateByFeedbackId.get(fbId);
        if (upd) {
          if (upd.status === 'rejected') {
            errors.push(`newPlans[${i}] (${raw.id}) cannot include rejected feedbackId "${fbId}"`);
            linkInvalid = true;
            continue;
          }
          if (upd.planId !== raw.id) {
            errors.push(
              `newPlans[${i}] (${raw.id}) references feedbackId "${fbId}" mapped to "${upd.planId}"`,
            );
            linkInvalid = true;
            continue;
          }
        }
        linkedMap.set(fbId, sub);
      }

      for (const sub of updatesByPlanId.get(raw.id) || []) {
        linkedMap.set(sub.id, sub);
      }

      if (linkInvalid || linkedMap.size === 0) {
        continue;
      }

      if (typeof raw.issueBodySummary !== 'string' || !raw.issueBodySummary.trim()) {
        errors.push(`newPlans[${i}] (${raw.id}) requires non-empty issueBodySummary`);
        continue;
      }
      const cleanIssueSummary = sanitizeMultilineText(raw.issueBodySummary, 1500);
      if (!cleanIssueSummary) {
        errors.push(`newPlans[${i}] (${raw.id}) issueBodySummary became empty after sanitization`);
        continue;
      }

      let targetFilesHint = [];
      if (raw.targetFilesHint !== undefined) {
        if (!Array.isArray(raw.targetFilesHint)) {
          errors.push(`newPlans[${i}].targetFilesHint must be an array`);
          continue;
        }
        targetFilesHint = raw.targetFilesHint.filter((p) => typeof p === 'string' && p.trim() !== '');
      }

      let mergedCount = linkedMap.size;
      if (raw.mergedCount !== undefined) {
        if (
          typeof raw.mergedCount !== 'number' ||
          !Number.isSafeInteger(raw.mergedCount) ||
          raw.mergedCount < 1 ||
          raw.mergedCount > 10_000
        ) {
          errors.push(`newPlans[${i}].mergedCount must be an integer 1..10000`);
          continue;
        }
        mergedCount = Math.max(raw.mergedCount, linkedMap.size);
      }

      const linkedSubmissions = Array.from(linkedMap.values());
      const escalation = detectEscalationTriggers({
        linkedSubmissions,
        plan: {
          publicTitle: titleCheck.value,
          publicSummary: summaryCheck.value,
          issueBodySummary: cleanIssueSummary,
        },
        targetFilesHint,
      });

      const requestedTier = raw.tier;
      const finalTier = escalation.mustEscalate ? 'human-review' : requestedTier;
      const escalatedFromAuto = requestedTier === 'auto' && finalTier === 'human-review';
      const needsOwner = Boolean(raw.needsOwner) || escalation.promptInjectionDetected;

      if (escalatedFromAuto || escalation.promptInjectionDetected) {
        escalations.push({
          planId: raw.id,
          requestedTier,
          finalTier,
          escalatedFromAuto,
          promptInjectionDetected: escalation.promptInjectionDetected,
          reasons: escalation.reasons,
          matchedKeywords: escalation.matchedKeywords,
        });
      }

      const planForIssue = {
        id: raw.id,
        category: raw.category,
        publicTitle: titleCheck.value,
        publicSummary: summaryCheck.value,
        tier: finalTier,
        needsOwner,
        escalatedFromAuto,
        mergedCount,
        mergedFeedbackIds: Array.from(linkedMap.keys()),
        issueBodySummary: cleanIssueSummary,
        targetFilesHint,
      };

      plannedIssues.push(buildGithubIssuePayload(planForIssue, { linkedSubmissions, escalation }));

      upsertPlans.push({
        id: raw.id,
        category: raw.category,
        publicTitle: titleCheck.value,
        publicSummary: summaryCheck.value,
        status: 'planned',
        tier: finalTier,
        mergedCount,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  let updatedPlansCount = 0;
  if (Array.isArray(rawPlanStatusUpdates)) {
    for (let i = 0; i < rawPlanStatusUpdates.length; i += 1) {
      const raw = rawPlanStatusUpdates[i];
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        errors.push(`planStatusUpdates[${i}] must be an object`);
        continue;
      }
      if (typeof raw.id !== 'string' || !SAFE_ID_RE.test(raw.id)) {
        errors.push(`planStatusUpdates[${i}].id is invalid`);
        continue;
      }
      if (seenPlanIds.has(raw.id)) {
        errors.push(`Duplicate plan id "${raw.id}" across newPlans/planStatusUpdates`);
        continue;
      }
      if (removePlanSet.has(raw.id)) {
        errors.push(`Plan "${raw.id}" cannot be in both planStatusUpdates and removePlanIds`);
        continue;
      }
      seenPlanIds.add(raw.id);

      const existing = boardById.get(raw.id);
      const category = raw.category ?? existing?.category;
      if (!FEEDBACK_CATEGORIES.includes(category)) {
        errors.push(`planStatusUpdates[${i}] (${raw.id}) has invalid or missing category`);
        continue;
      }

      const titleCheck = validatePublicPlanText(
        `planStatusUpdates[${i}].publicTitle`,
        raw.publicTitle ?? existing?.publicTitle,
        60,
      );
      if (!titleCheck.ok) {
        errors.push(titleCheck.message);
        continue;
      }

      const summaryCheck = validatePublicPlanText(
        `planStatusUpdates[${i}].publicSummary`,
        raw.publicSummary ?? existing?.publicSummary,
        120,
      );
      if (!summaryCheck.ok) {
        errors.push(summaryCheck.message);
        continue;
      }

      const status = raw.status ?? existing?.status;
      if (!EVOLUTION_PLAN_STATUSES.includes(status)) {
        errors.push(`planStatusUpdates[${i}] (${raw.id}) has invalid or missing status`);
        continue;
      }

      const requestedTier = raw.tier ?? existing?.tier;
      if (!EVOLUTION_RISK_TIERS.includes(requestedTier)) {
        errors.push(`planStatusUpdates[${i}] (${raw.id}) has invalid or missing tier`);
        continue;
      }

      const newlyLinked = updatesByPlanId.get(raw.id) || [];
      let mergedCount = raw.mergedCount;
      if (mergedCount === undefined) {
        mergedCount = existing ? existing.mergedCount + newlyLinked.length : newlyLinked.length;
      }
      if (
        typeof mergedCount !== 'number' ||
        !Number.isSafeInteger(mergedCount) ||
        mergedCount < 1 ||
        mergedCount > 10_000
      ) {
        errors.push(`planStatusUpdates[${i}].mergedCount must be an integer 1..10000`);
        continue;
      }

      const issueNumCheck = validateOptionalPositiveInt(
        raw.issueNumber !== undefined ? raw.issueNumber : existing?.issueNumber,
        `planStatusUpdates[${i}].issueNumber`,
      );
      if (!issueNumCheck.ok) {
        errors.push(issueNumCheck.message);
        continue;
      }
      const prNumCheck = validateOptionalPositiveInt(
        raw.prNumber !== undefined ? raw.prNumber : existing?.prNumber,
        `planStatusUpdates[${i}].prNumber`,
      );
      if (!prNumCheck.ok) {
        errors.push(prNumCheck.message);
        continue;
      }

      const rawIssueUrl = omitIssueUrls
        ? undefined
        : raw.issueUrl !== undefined
          ? raw.issueUrl
          : existing?.issueUrl;
      let issueUrl;
      if (rawIssueUrl !== undefined && rawIssueUrl !== null && rawIssueUrl !== '') {
        if (typeof rawIssueUrl !== 'string' || !ALLOWED_GITHUB_ISSUE_URL_RE.test(rawIssueUrl)) {
          errors.push(`planStatusUpdates[${i}].issueUrl must match ${ALLOWED_GITHUB_ISSUE_URL_RE}`);
          continue;
        }
        issueUrl = rawIssueUrl;
      }

      const rawPrUrl = raw.prUrl !== undefined ? raw.prUrl : existing?.prUrl;
      let prUrl;
      if (rawPrUrl !== undefined && rawPrUrl !== null && rawPrUrl !== '') {
        if (typeof rawPrUrl !== 'string' || !ALLOWED_GITHUB_PR_URL_RE.test(rawPrUrl)) {
          errors.push(`planStatusUpdates[${i}].prUrl must match ${ALLOWED_GITHUB_PR_URL_RE}`);
          continue;
        }
        prUrl = rawPrUrl;
      }

      const createdAtCheck = validateOptionalTimestamp(
        raw.createdAt !== undefined ? raw.createdAt : existing?.createdAt,
        `planStatusUpdates[${i}].createdAt`,
      );
      if (!createdAtCheck.ok) {
        errors.push(createdAtCheck.message);
        continue;
      }
      const updatedAtCheck = validateOptionalTimestamp(raw.updatedAt, `planStatusUpdates[${i}].updatedAt`);
      if (!updatedAtCheck.ok) {
        errors.push(updatedAtCheck.message);
        continue;
      }
      const shippedAtCheck = validateOptionalTimestamp(
        raw.shippedAt !== undefined ? raw.shippedAt : existing?.shippedAt,
        `planStatusUpdates[${i}].shippedAt`,
      );
      if (!shippedAtCheck.ok) {
        errors.push(shippedAtCheck.message);
        continue;
      }

      const escalation = detectEscalationTriggers({
        linkedSubmissions: newlyLinked,
        plan: {
          publicTitle: titleCheck.value,
          publicSummary: summaryCheck.value,
          issueBodySummary: typeof raw.issueBodySummary === 'string' ? raw.issueBodySummary : '',
        },
        targetFilesHint: Array.isArray(raw.targetFilesHint) ? raw.targetFilesHint : [],
      });

      const lockedHumanReview = existing?.tier === 'human-review';
      const finalTier = lockedHumanReview || escalation.mustEscalate ? 'human-review' : requestedTier;
      if (requestedTier === 'auto' && finalTier === 'human-review') {
        const extraReasons = lockedHumanReview
          ? ['existing board item is tier:human-review (downgrade forbidden)', ...escalation.reasons]
          : escalation.reasons;
        escalations.push({
          planId: raw.id,
          requestedTier,
          finalTier,
          escalatedFromAuto: true,
          promptInjectionDetected: escalation.promptInjectionDetected,
          reasons: extraReasons,
          matchedKeywords: escalation.matchedKeywords,
        });
      }

      const shippedAt = status === 'shipped' ? (shippedAtCheck.value ?? now) : undefined;
      upsertPlans.push({
        id: raw.id,
        category,
        publicTitle: titleCheck.value,
        publicSummary: summaryCheck.value,
        status,
        tier: finalTier,
        mergedCount,
        ...(issueNumCheck.value !== undefined ? { issueNumber: issueNumCheck.value } : {}),
        ...(issueUrl ? { issueUrl } : {}),
        ...(prNumCheck.value !== undefined ? { prNumber: prNumCheck.value } : {}),
        ...(prUrl ? { prUrl } : {}),
        createdAt: createdAtCheck.value ?? now,
        updatedAt: updatedAtCheck.value ?? now,
        ...(shippedAt !== undefined ? { shippedAt } : {}),
      });
      updatedPlansCount += 1;
    }
  }

  for (const upd of updates) {
    if (!upd.planId) continue;
    if (removePlanSet.has(upd.planId)) {
      errors.push(`update for "${upd.feedbackId}" references removed planId "${upd.planId}"`);
      continue;
    }
    if (!seenPlanIds.has(upd.planId) && !boardById.has(upd.planId)) {
      errors.push(
        `update for "${upd.feedbackId}" references unknown planId "${upd.planId}" (not in newPlans, planStatusUpdates, or boardSnapshot)`,
      );
    }
  }

  let syncChunks = [];
  if (errors.length === 0) {
    try {
      syncChunks = buildSyncChunks(
        {
          updates,
          upsertPlans,
          removePlanIds,
          lastTriagedAt: now,
        },
        MAX_SYNC_BODY_BYTES,
      );
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    audit: {
      pendingCount: pendingSnapshot.length,
      updatesCount: updates.length,
      newPlansCount: plannedIssues.length,
      updatedPlansCount,
      removedPlansCount: removePlanIds.length,
      escalations,
      chunkCount: syncChunks.length,
    },
    updates,
    plannedIssues,
    upsertPlans,
    removePlanIds,
    syncChunks,
  };
}

export function createGithubIssueForPlan(
  issuePayload,
  { repo = DEFAULT_REPO, execFileSyncImpl = execFileSync } = {},
) {
  const cleanRepo = normalizeRepoSlug(repo);
  const args = [
    'issue',
    'create',
    '-R',
    cleanRepo,
    '--title',
    issuePayload.title,
    '--body',
    issuePayload.body,
  ];
  for (const label of issuePayload.labels) {
    args.push('--label', label);
  }

  let stdout;
  try {
    stdout = execFileSyncImpl('gh', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new EvolutionConfigError(`gh issue create failed for ${issuePayload.planId}: ${msg}`);
  }

  const urlMatch = /https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/issues\/(\d+)/.exec(stdout);
  if (!urlMatch) {
    throw new EvolutionConfigError(
      `gh issue create for ${issuePayload.planId} did not return a valid GitHub issue URL`,
    );
  }
  const issueUrl = urlMatch[0];
  const issueNumber = Number(urlMatch[1]);
  if (cleanRepo === DEFAULT_REPO && !ALLOWED_GITHUB_ISSUE_URL_RE.test(issueUrl)) {
    throw new EvolutionConfigError(`Unexpected GitHub issue URL: ${issueUrl}`);
  }

  return { issueNumber, issueUrl };
}

export async function applyTriagePlan({
  inputPath,
  dryRun = false,
  apiBase = DEFAULT_API_BASE,
  repo = DEFAULT_REPO,
  omitIssueUrls = false,
  skipFeishu = false,
  env = process.env,
  fetchImpl = fetch,
  execFileSyncImpl = execFileSync,
  platform = process.platform,
  now = Date.now(),
} = {}) {
  if (typeof inputPath !== 'string' || !inputPath.trim()) {
    throw new EvolutionConfigError('--input <path> is required');
  }

  const rawText = readFileSync(inputPath, 'utf8');
  let parsedInput;
  try {
    parsedInput = JSON.parse(rawText);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new EvolutionConfigError(`Failed to parse input JSON "${inputPath}": ${msg}`);
  }

  if (!parsedInput || typeof parsedInput !== 'object' || Array.isArray(parsedInput)) {
    throw new EvolutionConfigError('Input JSON root must be an object');
  }

  let pendingSnapshot = parsedInput.pendingSnapshot;
  let boardSnapshot = parsedInput.boardSnapshot;
  const decisions = parsedInput.decisions ?? parsedInput;

  const cleanApiBase = normalizeApiBase(apiBase);
  const cleanRepo = normalizeRepoSlug(repo);

  let token = null;
  if (!dryRun || pendingSnapshot === undefined || boardSnapshot === undefined) {
    const resolved = resolveEvolutionToken({ env, execFileSyncImpl, platform });
    token = resolved.token;
    if (pendingSnapshot === undefined || boardSnapshot === undefined) {
      const live = await fetchEvolutionPending({ apiBase: cleanApiBase, token, fetchImpl, env });
      if (pendingSnapshot === undefined) pendingSnapshot = live.pending;
      if (boardSnapshot === undefined) boardSnapshot = live.board.items;
    }
  }

  const prepared = prepareTriageApplication({
    pendingSnapshot,
    boardSnapshot: boardSnapshot ?? [],
    decisions,
    now,
    omitIssueUrls,
  });

  if (!prepared.ok) {
    return {
      ok: false,
      dryRun,
      ...prepared,
      createdIssues: [],
      syncResponses: [],
      feishuSync: null,
    };
  }

  if (dryRun) {
    const feishuSync = await syncTriageToFeishuBitable({
      pendingSnapshot,
      boardSnapshot: boardSnapshot ?? [],
      updates: prepared.updates,
      upsertPlans: prepared.upsertPlans,
      dryRun: true,
      skipFeishu,
    });
    return {
      ok: true,
      dryRun: true,
      ...prepared,
      createdIssues: [],
      syncResponses: [],
      feishuSync,
    };
  }

  const createdIssues = [];
  const issueByPlanId = new Map();
  for (const issuePayload of prepared.plannedIssues) {
    const created = createGithubIssueForPlan(issuePayload, { repo: cleanRepo, execFileSyncImpl });
    createdIssues.push({ planId: issuePayload.planId, ...created, labels: issuePayload.labels });
    issueByPlanId.set(issuePayload.planId, created);
  }

  const finalUpsertPlans = prepared.upsertPlans.map((plan) => {
    const created = issueByPlanId.get(plan.id);
    if (!created) return plan;
    return {
      ...plan,
      issueNumber: created.issueNumber,
      ...(!omitIssueUrls ? { issueUrl: created.issueUrl } : {}),
    };
  });

  const finalChunks = buildSyncChunks(
    {
      updates: prepared.updates,
      upsertPlans: finalUpsertPlans,
      removePlanIds: prepared.removePlanIds,
      lastTriagedAt: now,
    },
    MAX_SYNC_BODY_BYTES,
  );

  const syncResponses = [];
  for (const chunk of finalChunks) {
    const resp = await postEvolutionSync({
      apiBase: cleanApiBase,
      token,
      payload: chunk,
      fetchImpl,
      env,
    });
    syncResponses.push(resp);
  }

  const feishuSync = await syncTriageToFeishuBitable({
    pendingSnapshot,
    boardSnapshot: boardSnapshot ?? [],
    updates: prepared.updates,
    upsertPlans: finalUpsertPlans,
    dryRun: false,
    skipFeishu,
    env,
    fetchImpl,
    execFileSyncImpl,
    platform,
  });

  const warnings = [...prepared.warnings];
  if (!feishuSync.ok) {
    warnings.push(
      `[evolution-feishu] sync completed with ${feishuSync.failed} failure(s): ${feishuSync.errors.join('; ')}`,
    );
  }

  return {
    ok: true,
    dryRun: false,
    ...prepared,
    warnings,
    upsertPlans: finalUpsertPlans,
    syncChunks: finalChunks,
    audit: {
      ...prepared.audit,
      chunkCount: finalChunks.length,
    },
    createdIssues,
    syncResponses,
    feishuSync,
  };
}

export function parseApplyArgs(argv, env = process.env) {
  let inputPath = null;
  let dryRun = false;
  let apiBase = env?.EVOLUTION_API_BASE || DEFAULT_API_BASE;
  let repo = env?.EVOLUTION_GITHUB_REPO || DEFAULT_REPO;
  let omitIssueUrls = false;
  let skipFeishu = false;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--omit-issue-urls') {
      omitIssueUrls = true;
    } else if (arg === '--skip-feishu') {
      skipFeishu = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--input') {
      const next = argv[++i];
      if (!next) throw new EvolutionConfigError('Missing value for --input');
      inputPath = next;
    } else if (arg.startsWith('--input=')) {
      inputPath = arg.slice('--input='.length);
    } else if (arg === '--api-base') {
      const next = argv[++i];
      if (!next) throw new EvolutionConfigError('Missing value for --api-base');
      apiBase = next;
    } else if (arg.startsWith('--api-base=')) {
      apiBase = arg.slice('--api-base='.length);
    } else if (arg === '--repo') {
      const next = argv[++i];
      if (!next) throw new EvolutionConfigError('Missing value for --repo');
      repo = next;
    } else if (arg.startsWith('--repo=')) {
      repo = arg.slice('--repo='.length);
    } else {
      throw new EvolutionConfigError(`Unknown CLI argument: ${arg}`);
    }
  }

  return {
    inputPath,
    dryRun,
    apiBase: normalizeApiBase(apiBase),
    repo: normalizeRepoSlug(repo),
    omitIssueUrls,
    skipFeishu,
    json,
    help,
  };
}

export function formatApplyReport(result) {
  const mode = result.dryRun ? 'DRY-RUN' : 'LIVE';
  const feishu = result.feishuSync;
  const feishuSummary = !feishu
    ? 'not run'
    : feishu.skipped
      ? `skipped (${feishu.reason || 'disabled'})`
      : feishu.dryRun
        ? `planned ${feishu.actions.length} feedback upsert(s), ${feishu.planSyncActions.length} plan sync(s)`
        : `created=${feishu.created}, updated=${feishu.updated}, failed=${feishu.failed}`;

  const lines = [
    `[evolution-apply] (${mode}) status=${result.ok ? 'OK' : 'FAILED'}`,
    `- Pending inspected: ${result.audit.pendingCount}`,
    `- Submission updates: ${result.audit.updatesCount}`,
    `- New plans / Issues: ${result.audit.newPlansCount}`,
    `- Board plan updates: ${result.audit.updatedPlansCount}`,
    `- Removed plan IDs: ${result.audit.removedPlansCount}`,
    `- Deterministic escalations: ${result.audit.escalations.length}`,
    `- Sync chunks (<= ${MAX_SYNC_BODY_BYTES} B): ${result.audit.chunkCount}`,
    `- Feishu Bitable sync: ${feishuSummary}`,
  ];

  if (result.errors.length > 0) {
    lines.push('', 'Validation Errors:');
    for (const err of result.errors) {
      lines.push(`  - ${err}`);
    }
  }

  if (result.warnings.length > 0) {
    lines.push('', 'Warnings:');
    for (const w of result.warnings) {
      lines.push(`  - ${w}`);
    }
  }

  if (result.audit.escalations.length > 0) {
    lines.push('', 'Escalation Overrides:');
    for (const esc of result.audit.escalations) {
      lines.push(`  - ${esc.planId}: ${esc.requestedTier} -> ${esc.finalTier} (${esc.reasons.join('; ')})`);
    }
  }

  if (result.updates.length > 0) {
    lines.push('', 'Feedback Dispositions:');
    for (const upd of result.updates) {
      const target = upd.planId ? ` -> ${upd.planId}` : '';
      const note = upd.triageReason ? ` (${upd.triageReason})` : '';
      lines.push(`  - ${upd.feedbackId}: ${upd.status}${target}${note}`);
    }
  }

  if (result.plannedIssues.length > 0) {
    lines.push('', 'Planned GitHub Issues:');
    for (const issue of result.plannedIssues) {
      lines.push(`  - [${issue.planId}] ${issue.title} | labels=${issue.labels.join(', ')}`);
    }
  }

  if (result.createdIssues.length > 0) {
    lines.push('', 'Created GitHub Issues:');
    for (const created of result.createdIssues) {
      lines.push(`  - [${created.planId}] #${created.issueNumber} ${created.issueUrl}`);
    }
  }

  if (result.syncChunks.length > 0) {
    lines.push('', 'Sync Chunks:');
    result.syncChunks.forEach((chunk, idx) => {
      const bytes = Buffer.byteLength(JSON.stringify(chunk), 'utf8');
      lines.push(
        `  - chunk #${idx + 1}: ${bytes} B (updates=${chunk.updates.length}, upsertPlans=${chunk.upsertPlans.length}, removePlanIds=${chunk.removePlanIds.length})`,
      );
    });
  }

  if (feishu && !feishu.skipped && (feishu.actions.length > 0 || feishu.planSyncActions.length > 0)) {
    lines.push('', 'Feishu Bitable Upsert Plan:');
    for (const act of feishu.actions) {
      const tier = act.updateFields['风险分级'] ? ` | tier=${act.updateFields['风险分级']}` : '';
      const title = act.updateFields['公开计划标题'] ? ` | plan="${act.updateFields['公开计划标题']}"` : '';
      const issue = act.updateFields['GitHub Issue']
        ? ` | issue=${act.updateFields['GitHub Issue'].text}`
        : '';
      const pr = act.updateFields['GitHub PR'] ? ` | pr=${act.updateFields['GitHub PR'].text}` : '';
      lines.push(`  - ${act.feedbackId}: ${act.feishuStatus}${tier}${title}${issue}${pr}`);
    }
    for (const planAct of feishu.planSyncActions) {
      const issue = planAct.updateFields['GitHub Issue']
        ? ` | issue=${planAct.updateFields['GitHub Issue'].text}`
        : '';
      const pr = planAct.updateFields['GitHub PR'] ? ` | pr=${planAct.updateFields['GitHub PR'].text}` : '';
      lines.push(
        `  - [board-plan ${planAct.planId}] "${planAct.nextPublicTitle}" -> ${planAct.feishuStatus}${issue}${pr}`,
      );
    }
  }

  if (feishu?.errors?.length) {
    lines.push('', 'Feishu Bitable Errors:');
    for (const ferr of feishu.errors) {
      lines.push(`  - ${ferr}`);
    }
  }

  return lines.join('\n');
}

function printHelp() {
  console.log(
    [
      'Usage: node scripts/evolution-apply.mjs --input <path> [options]',
      '',
      'Options:',
      '  --input <path>      Path to triage decisions JSON file (required)',
      '  --dry-run           Run all deterministic checks without creating Issues or syncing KV',
      `  --api-base <url>    Worker API base URL (default: ${DEFAULT_API_BASE})`,
      `  --repo <owner/name> GitHub repository (default: ${DEFAULT_REPO})`,
      '  --omit-issue-urls   Sync issueNumber only (omit issueUrl for private repo showcase)',
      '  --skip-feishu       Skip Feishu Bitable reconciliation and status writeback',
      '  --json              Emit machine-readable JSON output',
      '  -h, --help          Show this help message',
    ].join('\n'),
  );
}

if (isExecutedAsCli(import.meta.url)) {
  try {
    const args = parseApplyArgs(process.argv.slice(2));
    if (args.help) {
      printHelp();
      process.exitCode = 0;
    } else {
      const result = await applyTriagePlan(args);
      if (args.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(formatApplyReport(result));
      }
      process.exitCode = result.ok ? 0 : 1;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[evolution-apply] error: ${msg}`);
    process.exitCode = err instanceof EvolutionConfigError ? 2 : 1;
  }
}
