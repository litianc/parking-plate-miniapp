import type { execFileSync } from 'node:child_process';
import type { FeedbackSubmission, PublicEvolutionPlanItem, StoredEvolutionBoard } from '../src/types';
import type { GithubIssueSummary } from './evolution-common.mjs';

export type SanitizedTriageSubmission = Omit<FeedbackSubmission, 'deviceHash'>;

export interface FetchedTriageSnapshot {
  fetchedAt: number;
  apiBase: string;
  repo: string;
  tokenSource: 'env' | 'keychain';
  pendingSnapshot: SanitizedTriageSubmission[];
  boardSnapshot: PublicEvolutionPlanItem[];
  lastTriagedAt: number | null;
  existingIssues: GithubIssueSummary[];
}

export interface FetchCliArgs {
  apiBase: string;
  repo: string;
  out: string | null;
  jsonOut: string | null;
  skipGithub: boolean;
  help: boolean;
}

export declare function escapeJsonForFence(jsonStr: string): string;
export declare function stripPrivateFeedbackFields(submission: FeedbackSubmission): SanitizedTriageSubmission;

export declare function buildFencedTriageDocument(options?: {
  fetchedAt?: number;
  apiBase?: string;
  repo?: string;
  pending?: readonly FeedbackSubmission[];
  board?: StoredEvolutionBoard;
  existingIssues?: readonly GithubIssueSummary[];
}): string;

export declare function parseFetchArgs(
  argv: readonly string[],
  env?: Readonly<Record<string, string | undefined>>,
): FetchCliArgs;

export declare function runFetch(options?: {
  apiBase?: string;
  repo?: string;
  out?: string | null;
  jsonOut?: string | null;
  skipGithub?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
  execFileSyncImpl?: typeof execFileSync;
  platform?: NodeJS.Platform;
  now?: number;
}): Promise<{ document: string; snapshot: FetchedTriageSnapshot }>;
