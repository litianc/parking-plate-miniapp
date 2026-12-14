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
export declare const DEFAULT_FETCH_RETRIES: number;
export declare const DEFAULT_BACKOFF_BASE_MS: number;
export declare const DEFAULT_BACKOFF_MAX_MS: number;
export declare const RETRYABLE_HTTP_STATUSES: ReadonlySet<number>;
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

export interface FetchJsonInit {
  method?: string;
  headers?:
    Record<string, string> | ReadonlyArray<readonly [string, string]> | Iterable<readonly [string, string]>;
  body?: string | Uint8Array | null;
  signal?: AbortSignal;
}

export interface FetchJsonWithRetryOptions {
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
  maxAttempts?: number;
  timeoutMs?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
  logger?: (msg: string) => void;
  enableCurlFallback?: boolean;
  execFileSyncImpl?: typeof execFileSync;
  label?: string;
  redactSecrets?: readonly string[];
}

export interface FetchJsonWithRetryResult {
  ok: true;
  status: number;
  data: unknown;
  text: string;
  attempts: number;
  transport: 'fetch' | 'curl';
}

export interface FetchHttpWithRetryResult {
  ok: boolean;
  status: number;
  headers: Record<string, string>;
  text: string;
  attempts: number;
  transport: 'fetch' | 'curl';
}

export interface ParsedCurlIncludeResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
}

export declare function buildCurlConfigInput(url: string, init?: FetchJsonInit): string;
export declare function parseCurlIncludeResponse(rawOutput: string): ParsedCurlIncludeResponse;
export declare function redactSecrets(text: unknown, secrets?: readonly string[]): string;

export declare function fetchJsonWithRetry(
  url: string,
  init?: FetchJsonInit,
  options?: FetchJsonWithRetryOptions,
): Promise<FetchJsonWithRetryResult>;

export declare function fetchHttpWithRetry(
  url: string,
  init?: FetchJsonInit,
  options?: FetchJsonWithRetryOptions,
): Promise<FetchHttpWithRetryResult>;

export declare function fetchEvolutionPending(options?: {
  apiBase?: string;
  token: string;
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
  logger?: (msg: string) => void;
  enableCurlFallback?: boolean;
  execFileSyncImpl?: typeof execFileSync;
}): Promise<EvolutionPendingResponse>;

export declare function postEvolutionSync(options: {
  apiBase?: string;
  token: string;
  payload: Record<string, unknown>;
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
  logger?: (msg: string) => void;
  enableCurlFallback?: boolean;
  execFileSyncImpl?: typeof execFileSync;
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
