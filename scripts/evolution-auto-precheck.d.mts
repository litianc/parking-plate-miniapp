import type { execFileSync } from 'node:child_process';
import type { GithubIssueLabel, GithubPrClosingIssueRef } from './evolution-common.mjs';

export declare const EXCLUDED_AUTO_LABELS: ReadonlySet<string>;

export interface AutoPrecheckIssue {
  number: number;
  title: string;
  state?: string;
  labels?: readonly (GithubIssueLabel | string)[];
  createdAt?: string;
  url?: string;
}

export interface AutoPrecheckPullRequest {
  number: number;
  title: string;
  state?: string;
  body?: string | null;
  headRefName?: string;
  labels?: readonly (GithubIssueLabel | string)[];
  url?: string;
  closingIssuesReferences?: readonly GithubPrClosingIssueRef[];
}

export interface AutoPrecheckCliArgs {
  repo: string;
  json: boolean;
  help: boolean;
}

export interface AutoPrecheckResult {
  shouldRun: boolean;
  exitCode: 0 | 1;
  repo: string;
  selectedIssue: AutoPrecheckIssue | null;
  openAutoIssueCount: number;
  openPrCount: number;
  reason: string;
}

export declare function extractLabelNames(labels: unknown): string[];

export declare function isIssueReferencedByPr(
  issueNumber: number,
  pr: AutoPrecheckPullRequest | null | undefined,
): boolean;

export declare function selectEligibleAutoIssue(
  issues: readonly AutoPrecheckIssue[] | null | undefined,
  openPrs?: readonly AutoPrecheckPullRequest[] | null | undefined,
): AutoPrecheckIssue | null;

export declare function fetchOpenAutoIssues(options?: {
  repo?: string;
  limit?: number;
  execFileSyncImpl?: typeof execFileSync;
}): AutoPrecheckIssue[];

export declare function fetchOpenPullRequests(options?: {
  repo?: string;
  limit?: number;
  execFileSyncImpl?: typeof execFileSync;
}): AutoPrecheckPullRequest[];

export declare function parseAutoPrecheckArgs(
  argv: readonly string[],
  env?: Readonly<Record<string, string | undefined>>,
): AutoPrecheckCliArgs;

export declare function runAutoPrecheck(options?: {
  repo?: string;
  execFileSyncImpl?: typeof execFileSync;
}): AutoPrecheckResult;
