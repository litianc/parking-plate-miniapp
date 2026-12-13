import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const AUTO_ALLOWLIST_EXACT = new Set(['src/views/landing.ts', 'src/views/evolution.ts', 'README.md']);

export const REDLINE_EXACT = new Set(
  [
    'src/security.ts',
    'src/store.ts',
    'src/index.ts',
    'src/notify.ts',
    'src/geo.ts',
    'src/qrcode.ts',
    'src/plate-spec.ts',
    'src/types.ts',
    'src/feedback.ts',
    'src/feishu-bitable.ts',
    'src/views/requester.ts',
    'src/views/owner.ts',
    'src/views/admin.ts',
    'wrangler.jsonc',
    'package.json',
    'package-lock.json',
    'eslint.config.mjs',
    'tsconfig.json',
    'AGENTS.md',
    'docs/03-安全边界与工程迭代规范.md',
    'tests/security-boundaries.test.ts',
  ].map((p) => p.normalize('NFC')),
);

export const REDLINE_PREFIXES = ['.github/workflows/', 'scripts/'];

export const AUTO_TEST_FILE_PATTERN = /^tests\/(?:landing|evolution)[^/]*\.test\.ts$/;

export function normalizeRepoPath(filePath) {
  if (typeof filePath !== 'string') {
    return '';
  }
  return filePath
    .replace(/\\/g, '/')
    .trim()
    .replace(/^(?:\.\/)+/, '')
    .replace(/\/{2,}/g, '/')
    .normalize('NFC');
}

export function classifyPath(filePath) {
  const normalized = normalizeRepoPath(filePath);
  if (!normalized || normalized.startsWith('/') || normalized.split('/').includes('..')) {
    return {
      path: normalized,
      classification: 'unknown',
      reason: 'unsafe or non-relative path (fail-closed)',
    };
  }

  // Red-line paths are checked before allowlists (e.g. docs/03-* vs docs/**)
  if (REDLINE_EXACT.has(normalized)) {
    return {
      path: normalized,
      classification: 'redline',
      reason: 'red-line protected file',
    };
  }
  if (REDLINE_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    return {
      path: normalized,
      classification: 'redline',
      reason: 'red-line protected directory',
    };
  }

  if (AUTO_ALLOWLIST_EXACT.has(normalized)) {
    return {
      path: normalized,
      classification: 'auto-allowed',
      reason: 'tier:auto exact allowlist',
    };
  }
  if (normalized.startsWith('docs/')) {
    return {
      path: normalized,
      classification: 'auto-allowed',
      reason: 'tier:auto docs allowlist',
    };
  }
  if (AUTO_TEST_FILE_PATTERN.test(normalized)) {
    return {
      path: normalized,
      classification: 'auto-allowed',
      reason: 'tier:auto UI/copy test allowlist',
    };
  }

  return {
    path: normalized,
    classification: 'unknown',
    reason: 'path is not in tier:auto allowlist (fail-closed)',
  };
}

export function evaluateTierScope(filePaths, tier = 'auto') {
  if (tier !== 'auto' && tier !== 'human-review') {
    throw new Error(`Unsupported tier: ${String(tier)}`);
  }

  const byPath = new Map();
  for (const rawPath of filePaths) {
    if (typeof rawPath !== 'string' || rawPath.trim() === '') {
      continue;
    }
    const classified = classifyPath(rawPath);
    if (!byPath.has(classified.path)) {
      byPath.set(classified.path, classified);
    }
  }

  const files = Array.from(byPath.values()).sort((a, b) => a.path.localeCompare(b.path));
  const allowed = files.filter((f) => f.classification === 'auto-allowed');
  const redline = files.filter((f) => f.classification === 'redline');
  const unknown = files.filter((f) => f.classification === 'unknown');
  const violations = [...redline, ...unknown].sort((a, b) => a.path.localeCompare(b.path));
  const recommendedTier = violations.length === 0 ? 'auto' : 'human-review';
  const ok = tier === 'human-review' ? true : violations.length === 0;

  return {
    ok,
    tier,
    recommendedTier,
    totalFiles: files.length,
    files,
    allowed,
    redline,
    unknown,
    violations,
  };
}

function resolveDefaultBaseRef() {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', 'origin/main'], { stdio: 'ignore' });
    return 'origin/main';
  } catch {
    return 'main';
  }
}

function parseCliArgs(argv) {
  let tier = 'auto';
  let baseRef;
  let json = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      json = true;
    } else if (arg === '--tier') {
      const next = argv[++i];
      if (!next) {
        throw new Error('Missing value for --tier');
      }
      tier = next;
    } else if (arg.startsWith('--tier=')) {
      tier = arg.slice('--tier='.length);
    } else if (arg === '--base') {
      const next = argv[++i];
      if (!next) {
        throw new Error('Missing value for --base');
      }
      baseRef = next;
    } else if (arg.startsWith('--base=')) {
      baseRef = arg.slice('--base='.length);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (tier !== 'auto' && tier !== 'human-review') {
    throw new Error(`Invalid --tier value "${tier}". Expected "auto" or "human-review".`);
  }

  return {
    tier,
    baseRef: baseRef || resolveDefaultBaseRef(),
    json,
  };
}

function getChangedFiles(baseRef) {
  const stdout = execFileSync(
    'git',
    ['-c', 'core.quotePath=false', 'diff', '--name-only', '-z', `${baseRef}...HEAD`],
    { encoding: 'utf8' },
  );
  return stdout.split('\0').filter(Boolean);
}

function formatSummary(baseRef, result) {
  const lines = [
    `### Tier Scope Check (${result.ok ? 'PASS' : 'FAIL'})`,
    `- **Requested Tier**: \`${result.tier}\``,
    `- **Base Ref**: \`${baseRef}...HEAD\``,
    `- **Total Changed Files**: ${result.totalFiles}`,
    `- **Allowlisted (\`tier:auto\`)**: ${result.allowed.length}`,
    `- **Red-Line Protected**: ${result.redline.length}`,
    `- **Unknown / Unclassified (Fail-Closed)**: ${result.unknown.length}`,
    `- **Recommended Tier**: \`${result.recommendedTier}\``,
  ];

  const appendGroup = (title, items) => {
    if (items.length === 0) return;
    lines.push('', `**${title}**`);
    for (const item of items) {
      lines.push(`- \`${item.path}\` (${item.reason})`);
    }
  };

  appendGroup('Red-Line Files', result.redline);
  appendGroup('Unknown / Non-Allowlisted Files', result.unknown);
  appendGroup('Auto-Allowed Files', result.allowed);

  return lines.join('\n');
}

function isExecutedAsCli() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isExecutedAsCli()) {
  try {
    const { tier, baseRef, json } = parseCliArgs(process.argv.slice(2));
    const changedFiles = getChangedFiles(baseRef);
    const result = evaluateTierScope(changedFiles, tier);

    if (json) {
      console.log(JSON.stringify({ baseRef, ...result }, null, 2));
    } else {
      console.log(formatSummary(baseRef, result));
    }

    process.exitCode = result.ok ? 0 : 1;
  } catch (err) {
    console.error(`[check-tier-scope] ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 2;
  }
}
