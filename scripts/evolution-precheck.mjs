import { execFileSync } from 'node:child_process';
import {
  ALLOWED_GITHUB_PR_URL_RE,
  DEFAULT_API_BASE,
  DEFAULT_REPO,
  EvolutionConfigError,
  fetchEvolutionPending,
  fetchGithubIssues,
  fetchGithubPullRequests,
  isExecutedAsCli,
  normalizeApiBase,
  normalizeRepoSlug,
  resolveEvolutionToken,
} from './evolution-common.mjs';

const DECLINED_ISSUE_LABELS = new Set(['wontfix', 'invalid', 'duplicate']);

function getPrRank(pr, trackedPrNumber) {
  const isMerged = pr.state === 'MERGED' || Boolean(pr.mergedAt);
  const exactBonus = typeof trackedPrNumber === 'number' && pr.number === trackedPrNumber ? 1 : 0;
  if (isMerged) return 30 + exactBonus;
  if (pr.state === 'OPEN') return 20 + exactBonus;
  if (pr.state === 'CLOSED') return 10 + exactBonus;
  return exactBonus;
}

function getIssueLabelNames(issue) {
  if (!Array.isArray(issue?.labels)) {
    return [];
  }
  return issue.labels
    .map((label) => {
      if (typeof label === 'string') return label.toLowerCase();
      if (label && typeof label.name === 'string') return label.name.toLowerCase();
      return '';
    })
    .filter(Boolean);
}

export function detectBoardGithubDrift(boardItems, githubState) {
  if (!Array.isArray(boardItems) || !githubState || typeof githubState !== 'object') {
    return [];
  }

  const issues = Array.isArray(githubState.issues) ? githubState.issues : [];
  const pullRequests = Array.isArray(githubState.pullRequests) ? githubState.pullRequests : [];

  const issueByNumber = new Map();
  for (const issue of issues) {
    if (issue && typeof issue.number === 'number' && Number.isSafeInteger(issue.number)) {
      issueByNumber.set(issue.number, issue);
    }
  }

  const drifts = [];

  for (const item of boardItems) {
    if (!item || typeof item !== 'object') continue;
    if (item.status !== 'planned' && item.status !== 'in_progress') continue;

    const hasIssueNum = typeof item.issueNumber === 'number' && item.issueNumber > 0;
    const hasPrNum = typeof item.prNumber === 'number' && item.prNumber > 0;
    if (!hasIssueNum && !hasPrNum) continue;

    const matchingPrs = pullRequests.filter((pr) => {
      if (!pr || typeof pr !== 'object' || typeof pr.number !== 'number') return false;
      if (hasPrNum && pr.number === item.prNumber) return true;
      if (hasIssueNum && Array.isArray(pr.closingIssuesReferences)) {
        return pr.closingIssuesReferences.some((ref) => ref && ref.number === item.issueNumber);
      }
      return false;
    });

    matchingPrs.sort((a, b) => {
      const rankDiff = getPrRank(b, item.prNumber) - getPrRank(a, item.prNumber);
      if (rankDiff !== 0) return rankDiff;
      return b.number - a.number;
    });

    const bestPr = matchingPrs[0];
    if (bestPr) {
      const prUrl = ALLOWED_GITHUB_PR_URL_RE.test(bestPr.url) ? bestPr.url : undefined;
      const isMerged = bestPr.state === 'MERGED' || Boolean(bestPr.mergedAt);
      if (isMerged) {
        drifts.push({
          planId: item.id,
          currentStatus: item.status,
          recommendedStatus: 'shipped',
          ...(hasIssueNum ? { issueNumber: item.issueNumber } : {}),
          prNumber: bestPr.number,
          ...(prUrl ? { prUrl } : {}),
          reason: `PR #${bestPr.number} merged`,
        });
        continue;
      }

      if (bestPr.state === 'OPEN') {
        if (item.status === 'planned' || item.prNumber !== bestPr.number) {
          drifts.push({
            planId: item.id,
            currentStatus: item.status,
            recommendedStatus: 'in_progress',
            ...(hasIssueNum ? { issueNumber: item.issueNumber } : {}),
            prNumber: bestPr.number,
            ...(prUrl ? { prUrl } : {}),
            reason: `PR #${bestPr.number} is open`,
          });
        }
        continue;
      }

      if (bestPr.state === 'CLOSED' && !bestPr.mergedAt && item.status === 'in_progress') {
        drifts.push({
          planId: item.id,
          currentStatus: item.status,
          recommendedStatus: 'planned',
          ...(hasIssueNum ? { issueNumber: item.issueNumber } : {}),
          prNumber: bestPr.number,
          reason: `PR #${bestPr.number} closed without merge`,
        });
        continue;
      }
    }

    if (hasIssueNum) {
      const issue = issueByNumber.get(item.issueNumber);
      if (issue && issue.state === 'CLOSED') {
        const labelNames = getIssueLabelNames(issue);
        const declinedLabel = labelNames.find((name) => DECLINED_ISSUE_LABELS.has(name));
        drifts.push({
          planId: item.id,
          currentStatus: item.status,
          recommendedStatus: declinedLabel ? 'declined' : 'shipped',
          issueNumber: item.issueNumber,
          reason: declinedLabel
            ? `Issue #${issue.number} closed (${declinedLabel})`
            : `Issue #${issue.number} closed`,
        });
      }
    }
  }

  return drifts;
}

export function evaluatePrecheck({ pending = [], boardItems = [], githubState = null } = {}) {
  const pendingCount = Array.isArray(pending) ? pending.length : 0;
  const drifts = detectBoardGithubDrift(boardItems, githubState);
  const driftCount = drifts.length;
  const shouldRun = pendingCount > 0 || driftCount > 0;
  const exitCode = shouldRun ? 0 : 1;
  const reason = shouldRun
    ? `proceed: ${pendingCount} pending feedback submission(s), ${driftCount} tracked board status drift(s)`
    : 'idle: 0 pending feedback submissions and 0 tracked board updates -> skip';

  return {
    shouldRun,
    exitCode,
    pendingCount,
    driftCount,
    drifts,
    reason,
  };
}

export function parsePrecheckArgs(argv, env = process.env) {
  let apiBase = env?.EVOLUTION_API_BASE || DEFAULT_API_BASE;
  let repo = env?.EVOLUTION_GITHUB_REPO || DEFAULT_REPO;
  let skipGithub = false;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--skip-github') {
      skipGithub = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--api-base') {
      const next = argv[++i];
      if (!next) throw new EvolutionConfigError('Missing value for --api-base');
      apiBase = next;
    } else if (arg.startsWith('--api-base=')) {
      apiBase = arg.slice('--api-base='.length);
    } else if (arg === '--repo') {
      const next = argv[++i];
      if (!next) throw new EvolutionConfigError('Missing value for --repo');
      repo = next;
    } else if (arg.startsWith('--repo=')) {
      repo = arg.slice('--repo='.length);
    } else {
      throw new EvolutionConfigError(`Unknown CLI argument: ${arg}`);
    }
  }

  return {
    apiBase: normalizeApiBase(apiBase),
    repo: normalizeRepoSlug(repo),
    skipGithub,
    json,
    help,
  };
}

export async function runPrecheck({
  apiBase = DEFAULT_API_BASE,
  repo = DEFAULT_REPO,
  skipGithub = false,
  env = process.env,
  fetchImpl = fetch,
  execFileSyncImpl = execFileSync,
  platform = process.platform,
} = {}) {
  const { token, source } = resolveEvolutionToken({ env, execFileSyncImpl, platform });
  const { pending, board } = await fetchEvolutionPending({ apiBase, token, fetchImpl, env });

  const trackableItems = board.items.filter(
    (item) =>
      (item.status === 'planned' || item.status === 'in_progress') &&
      ((typeof item.issueNumber === 'number' && item.issueNumber > 0) ||
        (typeof item.prNumber === 'number' && item.prNumber > 0)),
  );

  let githubState = null;
  const warnings = [];
  if (!skipGithub && trackableItems.length > 0) {
    try {
      const issues = fetchGithubIssues({ repo, label: null, limit: 100, execFileSyncImpl });
      const pullRequests = fetchGithubPullRequests({ repo, limit: 100, execFileSyncImpl });
      githubState = { issues, pullRequests };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (pending.length > 0) {
        warnings.push(`GitHub drift check skipped after warning: ${msg}`);
      } else {
        throw new EvolutionConfigError(`GitHub status drift check failed: ${msg}`);
      }
    }
  }

  const decision = evaluatePrecheck({
    pending,
    boardItems: board.items,
    githubState,
  });

  return {
    ...decision,
    apiBase: normalizeApiBase(apiBase),
    repo: normalizeRepoSlug(repo),
    tokenSource: source,
    githubChecked: githubState !== null,
    warnings,
  };
}

function printHelp() {
  console.log(
    [
      'Usage: node scripts/evolution-precheck.mjs [options]',
      '',
      'Exit codes:',
      '  0  Proceed with nightly triage (pending submissions > 0 or GitHub board drift detected)',
      '  1  Clean idle skip (nothing to triage or sync)',
      '  2  Configuration, authentication, or network error',
      '',
      'Options:',
      `  --api-base <url>   Worker API base URL (default: ${DEFAULT_API_BASE})`,
      `  --repo <owner/name> GitHub repository (default: ${DEFAULT_REPO})`,
      '  --skip-github      Skip gh CLI Issue/PR drift check',
      '  --json             Emit machine-readable JSON output',
      '  -h, --help         Show this help message',
    ].join('\n'),
  );
}

if (isExecutedAsCli(import.meta.url)) {
  try {
    const args = parsePrecheckArgs(process.argv.slice(2));
    if (args.help) {
      printHelp();
      process.exitCode = 0;
    } else {
      const result = await runPrecheck(args);
      if (args.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`[evolution-precheck] ${result.reason}`);
      }
      process.exitCode = result.exitCode;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[evolution-precheck] error: ${msg}`);
    process.exitCode = 2;
  }
}
