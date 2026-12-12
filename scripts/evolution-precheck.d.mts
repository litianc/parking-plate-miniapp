import type { execFileSync } from 'node:child_process';
import type { EvolutionPlanStatus, FeedbackSubmission, PublicEvolutionPlanItem } from '../src/types';
import type { GithubIssueSummary, GithubPullRequestSummary } from './evolution-common.mjs';

export interface PrecheckDriftItem {
  planId: string;
  currentStatus: EvolutionPlanStatus;
  recommendedStatus: EvolutionPlanStatus;
  issueNumber?: number;
  prNumber?: number;
  prUrl?: string;
  reason: string;
}

export interface PrecheckGithubState {
  issues?: readonly GithubIssueSummary[];
  pullRequests?: readonly GithubPullRequestSummary[];
}

export interface PrecheckDecision {
  shouldRun: boolean;
  exitCode: 0 | 1;
  pendingCount: number;
  driftCount: number;
  drifts: PrecheckDriftItem[];
  reason: string;
}

export interface PrecheckRunResult extends PrecheckDecision {
  apiBase: string;
  repo: string;
  tokenSource: 'env' | 'keychain';
  githubChecked: boolean;
  warnings: string[];
}

export interface PrecheckCliArgs {
  apiBase: string;
  repo: string;
  skipGithub: boolean;
  json: boolean;
  help: boolean;
}

export declare function detectBoardGithubDrift(
  boardItems: readonly PublicEvolutionPlanItem[],
  githubState: PrecheckGithubState | null | undefined,
): PrecheckDriftItem[];

export declare function evaluatePrecheck(options?: {
  pending?: readonly FeedbackSubmission[];
  boardItems?: readonly PublicEvolutionPlanItem[];
  githubState?: PrecheckGithubState | null;
}): PrecheckDecision;

export declare function parsePrecheckArgs(
  argv: readonly string[],
  env?: Readonly<Record<string, string | undefined>>,
): PrecheckCliArgs;

export declare function runPrecheck(options?: {
  apiBase?: string;
  repo?: string;
  skipGithub?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
  execFileSyncImpl?: typeof execFileSync;
  platform?: NodeJS.Platform;
}): Promise<PrecheckRunResult>;
