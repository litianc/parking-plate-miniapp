import { execFileSync } from 'node:child_process';
import {
  DEFAULT_REPO,
  EvolutionConfigError,
  isExecutedAsCli,
  normalizeRepoSlug,
  sanitizeSingleLineText,
} from './evolution-common.mjs';

export const EXCLUDED_AUTO_LABELS = new Set(['tier:human-review', 'triage:needs-owner']);

export function extractLabelNames(labels) {
  if (!Array.isArray(labels)) {
    return [];
  }
  return labels
    .map((label) => {
      if (typeof label === 'string') return label.trim().toLowerCase();
      if (label && typeof label.name === 'string') return label.name.trim().toLowerCase();
      return '';
    })
    .filter(Boolean);
}

export function isIssueReferencedByPr(issueNumber, pr) {
  if (!Number.isSafeInteger(issueNumber) || issueNumber <= 0 || !pr || typeof pr !== 'object') {
    return false;
  }
  if (typeof pr.state === 'string' && pr.state.trim() !== '' && pr.state.toUpperCase() !== 'OPEN') {
    return false;
  }

  if (Array.isArray(pr.closingIssuesReferences)) {
    const matchesClosingRef = pr.closingIssuesReferences.some(
      (ref) => ref && typeof ref.number === 'number' && ref.number === issueNumber,
    );
    if (matchesClosingRef) {
      return true;
    }
  }

  const issueMentionRe = new RegExp(`(?:^|[^0-9A-Za-z_])#${issueNumber}(?!\\d)`);
  if (typeof pr.title === 'string' && issueMentionRe.test(pr.title)) {
    return true;
  }
  if (typeof pr.body === 'string' && issueMentionRe.test(pr.body)) {
    return true;
  }

  const branchIssueRe = new RegExp(`(?:^|[^0-9A-Za-z])issue[-_]?${issueNumber}(?!\\d)`, 'i');
  if (typeof pr.headRefName === 'string' && branchIssueRe.test(pr.headRefName)) {
    return true;
  }

  return false;
}

export function selectEligibleAutoIssue(issues, openPrs = []) {
  if (!Array.isArray(issues)) {
    return null;
  }
  const prs = Array.isArray(openPrs) ? openPrs : [];

  const eligible = issues.filter((issue) => {
    if (!issue || typeof issue !== 'object') return false;
    if (!Number.isSafeInteger(issue.number) || issue.number <= 0) return false;
    if (
      typeof issue.state === 'string' &&
      issue.state.trim() !== '' &&
      issue.state.toUpperCase() !== 'OPEN'
    ) {
      return false;
    }

    const labelNames = extractLabelNames(issue.labels);
    if (!labelNames.includes('tier:auto')) {
      return false;
    }
    if (labelNames.some((name) => EXCLUDED_AUTO_LABELS.has(name))) {
      return false;
    }

    if (prs.some((pr) => isIssueReferencedByPr(issue.number, pr))) {
      return false;
    }

    return true;
  });

  if (eligible.length === 0) {
    return null;
  }

  eligible.sort((a, b) => {
    const aMs = typeof a.createdAt === 'string' ? Date.parse(a.createdAt) : Number.NaN;
    const bMs = typeof b.createdAt === 'string' ? Date.parse(b.createdAt) : Number.NaN;
    const aKey = Number.isFinite(aMs) ? aMs : Number.POSITIVE_INFINITY;
    const bKey = Number.isFinite(bMs) ? bMs : Number.POSITIVE_INFINITY;
    if (aKey !== bKey) {
      return aKey - bKey;
    }
    return a.number - b.number;
  });

  return eligible[0] ?? null;
}

export function fetchOpenAutoIssues({
  repo = DEFAULT_REPO,
  limit = 20,
  execFileSyncImpl = execFileSync,
} = {}) {
  const cleanRepo = normalizeRepoSlug(repo);
  const args = [
    'issue',
    'list',
    '-R',
    cleanRepo,
    '--state',
    'open',
    '--label',
    'source:user-feedback',
    '--label',
    'tier:auto',
    '--limit',
    String(limit),
    '--json',
    'number,title,labels,createdAt,url',
  ];

  let stdout;
  try {
    stdout = execFileSyncImpl('gh', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new EvolutionConfigError(`Failed to query open tier:auto issues via gh CLI: ${msg}`);
  }

  try {
    const parsed = JSON.parse(stdout);
    if (!Array.isArray(parsed)) {
      throw new Error('gh issue list did not return an array');
    }
    return parsed;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new EvolutionConfigError(`Invalid JSON from gh issue list: ${msg}`);
  }
}

export function fetchOpenPullRequests({
  repo = DEFAULT_REPO,
  limit = 20,
  execFileSyncImpl = execFileSync,
} = {}) {
  const cleanRepo = normalizeRepoSlug(repo);
  const args = [
    'pr',
    'list',
    '-R',
    cleanRepo,
    '--state',
    'open',
    '--limit',
    String(limit),
    '--json',
    'number,title,body,headRefName,labels,url',
  ];

  let stdout;
  try {
    stdout = execFileSyncImpl('gh', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new EvolutionConfigError(`Failed to query open pull requests via gh CLI: ${msg}`);
  }

  try {
    const parsed = JSON.parse(stdout);
    if (!Array.isArray(parsed)) {
      throw new Error('gh pr list did not return an array');
    }
    return parsed;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new EvolutionConfigError(`Invalid JSON from gh pr list: ${msg}`);
  }
}

export function parseAutoPrecheckArgs(argv, env = process.env) {
  let repo = env?.EVOLUTION_GITHUB_REPO || DEFAULT_REPO;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--repo') {
      const next = argv[++i];
      if (!next) {
        throw new EvolutionConfigError('Missing value for --repo');
      }
      repo = next;
    } else if (arg.startsWith('--repo=')) {
      repo = arg.slice('--repo='.length);
    } else {
      throw new EvolutionConfigError(`Unknown CLI argument: ${arg}`);
    }
  }

  return {
    repo: normalizeRepoSlug(repo),
    json,
    help,
  };
}

export function runAutoPrecheck({ repo = DEFAULT_REPO, execFileSyncImpl = execFileSync } = {}) {
  const cleanRepo = normalizeRepoSlug(repo);
  const issues = fetchOpenAutoIssues({ repo: cleanRepo, limit: 20, execFileSyncImpl });
  const openPrs = fetchOpenPullRequests({ repo: cleanRepo, limit: 20, execFileSyncImpl });
  const selectedIssue = selectEligibleAutoIssue(issues, openPrs);

  if (selectedIssue) {
    const safeTitle = sanitizeSingleLineText(selectedIssue.title, 120) || 'untitled';
    return {
      shouldRun: true,
      exitCode: 0,
      repo: cleanRepo,
      selectedIssue,
      openAutoIssueCount: issues.length,
      openPrCount: openPrs.length,
      reason: `proceed: issue #${selectedIssue.number} (${safeTitle})`,
    };
  }

  return {
    shouldRun: false,
    exitCode: 1,
    repo: cleanRepo,
    selectedIssue: null,
    openAutoIssueCount: issues.length,
    openPrCount: openPrs.length,
    reason: 'idle: 0 eligible open tier:auto issues -> skip',
  };
}

function printHelp() {
  console.log(
    [
      'Usage: node scripts/evolution-auto-precheck.mjs [options]',
      '',
      'Zero-token Phase 2 precheck gate for nightly tier:auto automation.',
      '',
      'Exit codes:',
      '  0  Proceed: at least 1 eligible open tier:auto issue (FIFO oldest) exists',
      '  1  Idle skip: 0 eligible open tier:auto issues',
      '  2  Configuration, authentication, gh CLI, or network error',
      '',
      'Options:',
      `  --repo <owner/name>  GitHub repository (default: ${DEFAULT_REPO})`,
      '  --json               Emit machine-readable JSON output',
      '  -h, --help           Show this help message',
    ].join('\n'),
  );
}

if (isExecutedAsCli(import.meta.url)) {
  try {
    const args = parseAutoPrecheckArgs(process.argv.slice(2));
    if (args.help) {
      printHelp();
      process.exitCode = 0;
    } else {
      const result = runAutoPrecheck({ repo: args.repo });
      if (args.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`[evolution-auto-precheck] ${result.reason}`);
      }
      process.exitCode = result.exitCode;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[evolution-auto-precheck] error: ${msg}`);
    process.exitCode = 2;
  }
}
