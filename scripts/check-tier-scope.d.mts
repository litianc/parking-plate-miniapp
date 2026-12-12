export type PathClassification = 'auto-allowed' | 'redline' | 'unknown';

export type EvolutionTier = 'auto' | 'human-review';

export interface ClassifiedPath {
  path: string;
  classification: PathClassification;
  reason: string;
}

export interface ScopeEvaluationResult {
  ok: boolean;
  tier: EvolutionTier;
  recommendedTier: EvolutionTier;
  totalFiles: number;
  files: ClassifiedPath[];
  allowed: ClassifiedPath[];
  redline: ClassifiedPath[];
  unknown: ClassifiedPath[];
  violations: ClassifiedPath[];
}

export declare const AUTO_ALLOWLIST_EXACT: ReadonlySet<string>;
export declare const REDLINE_EXACT: ReadonlySet<string>;
export declare const REDLINE_PREFIXES: readonly string[];
export declare const AUTO_TEST_FILE_PATTERN: RegExp;

export declare function normalizeRepoPath(filePath: string): string;
export declare function classifyPath(filePath: string): ClassifiedPath;
export declare function evaluateTierScope(
  filePaths: readonly string[],
  tier?: EvolutionTier,
): ScopeEvaluationResult;
