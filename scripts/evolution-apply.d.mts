import type { execFileSync } from 'node:child_process';
import type {
  EvolutionPlanStatus,
  EvolutionRiskTier,
  FeedbackCategory,
  FeedbackSubmission,
  PublicEvolutionPlanItem,
} from '../src/types';
import type {
  EvolutionFeedbackUpdateInput,
  EvolutionPlanUpsertInput,
  ValidatedEvolutionSyncPayload,
} from '../src/feedback';
import type { EvolutionSyncResponse } from './evolution-common.mjs';
import type { FeishuTriageSyncResult } from './evolution-feishu.mjs';
import type { SanitizedTriageSubmission } from './evolution-fetch.mjs';

export declare const SENSITIVE_PAGE_CONTEXTS: ReadonlySet<string>;
export declare const SENSITIVE_ESCALATION_KEYWORDS_SOURCE: string;
export declare const PROMPT_INJECTION_PATTERNS_SOURCE: string;

export interface EscalationTriggerResult {
  mustEscalate: boolean;
  promptInjectionDetected: boolean;
  reasons: string[];
  matchedKeywords: string[];
}

export interface EscalationAuditEntry {
  planId: string;
  requestedTier: EvolutionRiskTier;
  finalTier: EvolutionRiskTier;
  escalatedFromAuto: boolean;
  promptInjectionDetected: boolean;
  reasons: string[];
  matchedKeywords: string[];
}

export interface PlannedGithubIssue {
  planId: string;
  title: string;
  labels: string[];
  body: string;
}

export interface TriageNewPlanDecision {
  id: string;
  category: FeedbackCategory;
  publicTitle: string;
  publicSummary: string;
  tier: EvolutionRiskTier;
  needsOwner?: boolean;
  mergedFeedbackIds: string[];
  mergedCount?: number;
  issueBodySummary: string;
  targetFilesHint?: string[];
}

export interface TriagePlanStatusUpdateDecision {
  id: string;
  category?: FeedbackCategory;
  publicTitle?: string;
  publicSummary?: string;
  status?: EvolutionPlanStatus;
  tier?: EvolutionRiskTier;
  mergedCount?: number;
  issueNumber?: number;
  issueUrl?: string;
  prNumber?: number;
  prUrl?: string;
  createdAt?: number;
  updatedAt?: number;
  shippedAt?: number;
  issueBodySummary?: string;
  targetFilesHint?: string[];
}

export interface TriageDecisionsInput {
  updates?: EvolutionFeedbackUpdateInput[];
  newPlans?: TriageNewPlanDecision[];
  planStatusUpdates?: TriagePlanStatusUpdateDecision[];
  removePlanIds?: string[];
}

export interface TriagePrepareResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  audit: {
    pendingCount: number;
    updatesCount: number;
    newPlansCount: number;
    updatedPlansCount: number;
    removedPlansCount: number;
    escalations: EscalationAuditEntry[];
    chunkCount: number;
  };
  updates: EvolutionFeedbackUpdateInput[];
  plannedIssues: PlannedGithubIssue[];
  upsertPlans: EvolutionPlanUpsertInput[];
  removePlanIds: string[];
  syncChunks: ValidatedEvolutionSyncPayload[];
}

export interface CreatedGithubIssue {
  planId: string;
  issueNumber: number;
  issueUrl: string;
  labels: string[];
}

export interface TriageApplyResult extends TriagePrepareResult {
  dryRun: boolean;
  createdIssues: CreatedGithubIssue[];
  syncResponses: EvolutionSyncResponse[];
  feishuSync: FeishuTriageSyncResult | null;
}

export interface ApplyCliArgs {
  inputPath: string | null;
  dryRun: boolean;
  apiBase: string;
  repo: string;
  omitIssueUrls: boolean;
  skipFeishu: boolean;
  json: boolean;
  help: boolean;
}

export declare function detectEscalationTriggers(options?: {
  linkedSubmissions?: readonly (FeedbackSubmission | SanitizedTriageSubmission)[];
  plan?: {
    publicTitle?: string;
    publicSummary?: string;
    issueBodySummary?: string;
  };
  targetFilesHint?: readonly string[];
}): EscalationTriggerResult;

export declare function validatePublicPlanText(
  fieldName: string,
  rawValue: unknown,
  maxLength: number,
): { ok: true; value: string } | { ok: false; message: string };

export declare function sanitizeIssueSummaryText(rawText: unknown, maxLength?: number): string;

export declare function buildGithubIssuePayload(
  plan: {
    id: string;
    category: FeedbackCategory;
    publicTitle: string;
    publicSummary: string;
    tier: EvolutionRiskTier;
    needsOwner?: boolean;
    escalatedFromAuto?: boolean;
    mergedCount: number;
    mergedFeedbackIds?: readonly string[];
    issueBodySummary?: string;
    targetFilesHint?: readonly string[];
  },
  options?: {
    linkedSubmissions?: readonly (FeedbackSubmission | SanitizedTriageSubmission)[];
    escalation?: EscalationTriggerResult;
  },
): PlannedGithubIssue;

export declare function buildSyncChunks(
  payload?: {
    updates?: readonly EvolutionFeedbackUpdateInput[];
    upsertPlans?: readonly EvolutionPlanUpsertInput[];
    removePlanIds?: readonly string[];
    lastTriagedAt?: number;
  },
  maxBytes?: number,
): ValidatedEvolutionSyncPayload[];

export declare function prepareTriageApplication(options: {
  pendingSnapshot: readonly (FeedbackSubmission | SanitizedTriageSubmission)[];
  boardSnapshot?: readonly PublicEvolutionPlanItem[];
  decisions: TriageDecisionsInput;
  now?: number;
  omitIssueUrls?: boolean;
}): TriagePrepareResult;

export declare function createGithubIssueForPlan(
  issuePayload: PlannedGithubIssue,
  options?: {
    repo?: string;
    execFileSyncImpl?: typeof execFileSync;
  },
): { issueNumber: number; issueUrl: string };

export declare function applyTriagePlan(options?: {
  inputPath?: string | null;
  dryRun?: boolean;
  apiBase?: string;
  repo?: string;
  omitIssueUrls?: boolean;
  skipFeishu?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
  execFileSyncImpl?: typeof execFileSync;
  platform?: NodeJS.Platform;
  now?: number;
}): Promise<TriageApplyResult>;

export declare function parseApplyArgs(
  argv: readonly string[],
  env?: Readonly<Record<string, string | undefined>>,
): ApplyCliArgs;

export declare function formatApplyReport(result: TriageApplyResult): string;
