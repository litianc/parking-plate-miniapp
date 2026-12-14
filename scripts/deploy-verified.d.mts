import type { execFileSync } from 'node:child_process';

export declare const DEFAULT_ROLLBACK_MESSAGE: string;

export type DeployProbeName =
  'landing' | 'demo' | 'evolution-page' | 'feedback-public-api' | 'invalid-scan-404';

export interface DeployProbeResult {
  name: DeployProbeName;
  method: 'GET';
  path: string;
  url: string;
  ok: boolean;
  status: number | null;
  attempts: number;
  transport: 'fetch' | 'curl';
  durationMs: number;
  detail: string;
}

export interface VerifyLiveDeploymentResult {
  ok: boolean;
  baseUrl: string;
  totalCount: number;
  passedCount: number;
  failedCount: number;
  probes: DeployProbeResult[];
}

export interface DeployVerifiedResult {
  ok: boolean;
  exitCode: 0 | 1;
  mode: 'deploy' | 'verify-only' | 'dry-run';
  baseUrl: string;
  versionId: string | null;
  deployed: boolean;
  rolledBack: boolean;
  rollbackOutput: string | null;
  rollbackError: string | null;
  deployError: string | null;
  probes: DeployProbeResult[];
  passedCount: number;
  totalCount: number;
  plannedSteps?: string[];
}

export interface DeployVerifiedCliArgs {
  baseUrl: string;
  verifyOnly: boolean;
  dryRun: boolean;
  json: boolean;
  help: boolean;
}

export declare function parseDeployVersionId(output: string): string | null;

export declare function parseDeployVerifiedArgs(
  argv: readonly string[],
  env?: Readonly<Record<string, string | undefined>>,
): DeployVerifiedCliArgs;

export declare function verifyLiveDeployment(options?: {
  baseUrl?: string;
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
}): Promise<VerifyLiveDeploymentResult>;

export declare function runDeployVerified(options?: {
  baseUrl?: string;
  verifyOnly?: boolean;
  dryRun?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
  execFileSyncImpl?: typeof execFileSync;
  timeoutMs?: number;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
  logger?: (msg: string) => void;
  enableCurlFallback?: boolean;
}): Promise<DeployVerifiedResult>;

export declare function formatDeployVerifiedReport(result: DeployVerifiedResult): string;
