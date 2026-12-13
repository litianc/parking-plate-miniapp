import type { execFileSync } from 'node:child_process';
import type {
  EvolutionPlanStatus,
  EvolutionRiskTier,
  FeedbackCategory,
  FeedbackPageContext,
  FeedbackSubmission,
  StoredEvolutionBoard,
} from '../src/types';

export declare const DEFAULT_API_BASE: string;
export declare const DEFAULT_REPO: string;
export declare const KEYCHAIN_SERVICE: string;
export declare const KEYCHAIN_ACCOUNT: string;
export declare const FEISHU_OPEN_API_ORIGIN: string;
export declare const FEISHU_KEYCHAIN_SERVICE: string;
export declare const FEISHU_DEFAULT_LARK_PROFILE: string;
export declare const HTTP_TIMEOUT_MS: number;
export declare const MAX_SYNC_BODY_BYTES: number;
export declare const MAX_SYNC_BATCH_ITEMS: number;

export declare const ALLOWED_GITHUB_REPO_URL_RE: RegExp;
export declare const ALLOWED_GITHUB_ISSUE_URL_RE: RegExp;
export declare const ALLOWED_GITHUB_PR_URL_RE: RegExp;
export declare const SAFE_ID_RE: RegExp;
export declare const SAFE_FEEDBACK_ID_RE: RegExp;

export declare const FEEDBACK_CATEGORIES: readonly FeedbackCategory[];
export declare const FEEDBACK_PAGE_CONTEXTS: readonly FeedbackPageContext[];
export declare const EVOLUTION_PLAN_STATUSES: readonly EvolutionPlanStatus[];
export declare const EVOLUTION_RISK_TIERS: readonly EvolutionRiskTier[];

export declare class EvolutionConfigError extends Error {
  constructor(message: string, options?: ErrorOptions);
}

export interface GithubIssueLabel {
  name: string;
}

export interface GithubIssueSummary {
  number: number;
  title: string;
  state: 'OPEN' | 'CLOSED' | string;
  url: string;
  labels?: readonly GithubIssueLabel[];
}

export interface GithubPrClosingIssueRef {
  number: number;
}

export interface GithubPullRequestSummary {
  number: number;
  title: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED' | string;
  url: string;
  mergedAt?: string | null;
  closingIssuesReferences?: readonly GithubPrClosingIssueRef[];
}

export interface ResolvedTokenResult {
  token: string;
  source: 'env' | 'keychain';
}

export interface EvolutionPendingResponse {
  pending: FeedbackSubmission[];
  board: StoredEvolutionBoard;
}

export interface EvolutionSyncResponse {
  ok: true;
  pendingCount: number;
  boardCount: number;
  lastTriagedAt: number;
}

export declare function normalizeApiBase(raw: string): string;
export declare function normalizeRepoSlug(raw: string): string;
export declare function stripUnsafeControlAndBidiChars(raw: string): string;
export declare function sanitizeSingleLineText(input: unknown, maxLength: number): string;
export declare function sanitizeMultilineText(input: unknown, maxLength: number): string;
export declare function maskChinaMainlandPhones(input: string): string;
export declare function hasUnsafePublicText(raw: string): boolean;

export declare function resolveEvolutionToken(options?: {
  env?: Readonly<Record<string, string | undefined>>;
  execFileSyncImpl?: typeof execFileSync;
  platform?: NodeJS.Platform;
}): ResolvedTokenResult;

export declare function fetchEvolutionPending(options?: {
  apiBase?: string;
  token: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<EvolutionPendingResponse>;

export declare function postEvolutionSync(options: {
  apiBase?: string;
  token: string;
  payload: Record<string, unknown>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<EvolutionSyncResponse>;

export declare function fetchGithubIssues(options?: {
  repo?: string;
  label?: string | null;
  limit?: number;
  execFileSyncImpl?: typeof execFileSync;
}): GithubIssueSummary[];

export declare function fetchGithubPullRequests(options?: {
  repo?: string;
  limit?: number;
  execFileSyncImpl?: typeof execFileSync;
}): GithubPullRequestSummary[];

export declare function isExecutedAsCli(metaUrl: string): boolean;
