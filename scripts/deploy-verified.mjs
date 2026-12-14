import { execFileSync } from 'node:child_process';
import {
  DEFAULT_API_BASE,
  EvolutionConfigError,
  fetchHttpWithRetry,
  isExecutedAsCli,
  normalizeApiBase,
  redactSecrets,
} from './evolution-common.mjs';

export const DEFAULT_ROLLBACK_MESSAGE = 'Auto-rollback: post-deploy health check failed';

const BOOTSTRAP_SCRIPT_RE =
  /<script\s+type=["']application\/json["']\s+id=["']evolution-bootstrap["']\s*>([\s\S]*?)<\/script>/i;
const DEPLOY_VERSION_ID_RE = /(?:Current\s+)?Version\s+ID:\s*([0-9a-f-]{8,64})/i;
const SENSITIVE_ENV_KEYS = [
  'CLOUDFLARE_API_TOKEN',
  'EVOLUTION_API_TOKEN',
  'FEISHU_APP_SECRET',
  'ADMIN_PASSWORD',
  'FALLBACK_OWNER_CONTACT',
  'PUSHPLUS_TOKEN',
  'FEISHU_WEBHOOK_SECRET',
  'FEISHU_WEBHOOK_URL',
];

function collectEnvSecrets(env) {
  const secrets = [];
  if (!env || typeof env !== 'object') {
    return secrets;
  }
  for (const key of SENSITIVE_ENV_KEYS) {
    const val = env[key];
    if (typeof val === 'string' && val.trim().length >= 4) {
      secrets.push(val.trim());
    }
  }
  return secrets;
}

function extractCommandErrorMessage(err, secrets) {
  if (!err || typeof err !== 'object') {
    return redactSecrets(String(err), secrets);
  }
  const chunks = [];
  if (typeof err.stderr === 'string' && err.stderr.trim()) {
    chunks.push(err.stderr.trim());
  } else if (Buffer.isBuffer(err.stderr) && err.stderr.length > 0) {
    chunks.push(err.stderr.toString('utf8').trim());
  }
  if (typeof err.stdout === 'string' && err.stdout.trim()) {
    chunks.push(err.stdout.trim());
  } else if (Buffer.isBuffer(err.stdout) && err.stdout.length > 0) {
    chunks.push(err.stdout.toString('utf8').trim());
  }
  if (chunks.length === 0 && err instanceof Error && err.message) {
    chunks.push(err.message);
  }
  const raw = chunks.join(' | ') || 'Command failed with unknown error';
  return redactSecrets(raw, secrets);
}

export function parseDeployVersionId(output) {
  if (typeof output !== 'string' || !output.trim()) {
    return null;
  }
  const match = DEPLOY_VERSION_ID_RE.exec(output);
  return match?.[1] ? match[1].trim() : null;
}

export function parseDeployVerifiedArgs(argv, env = process.env) {
  let baseUrl = env?.DEPLOY_VERIFY_BASE_URL || env?.EVOLUTION_API_BASE || DEFAULT_API_BASE;
  let verifyOnly = false;
  let dryRun = false;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--verify-only') {
      verifyOnly = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--base-url') {
      const next = argv[++i];
      if (!next) {
        throw new EvolutionConfigError('Missing value for --base-url');
      }
      baseUrl = next;
    } else if (arg.startsWith('--base-url=')) {
      baseUrl = arg.slice('--base-url='.length);
    } else {
      throw new EvolutionConfigError(`Unknown CLI argument: ${arg}`);
    }
  }

  if (verifyOnly && dryRun) {
    throw new EvolutionConfigError('Cannot combine --verify-only and --dry-run.');
  }

  return {
    baseUrl: normalizeApiBase(baseUrl),
    verifyOnly,
    dryRun,
    json,
    help,
  };
}

function buildLiveProbeDefinitions() {
  return [
    {
      name: 'landing',
      path: '/',
      accept: 'text/html',
      validate(res) {
        if (res.status !== 200) {
          return { ok: false, detail: `expected HTTP 200, got ${res.status}` };
        }
        if (!res.text.includes('隐号挪车')) {
          return { ok: false, detail: 'response body missing brand text "隐号挪车"' };
        }
        const cacheControl = (res.headers['cache-control'] || '').toLowerCase();
        if (!cacheControl.includes('public, max-age=300')) {
          return {
            ok: false,
            detail: `expected cache-control containing "public, max-age=300", got "${res.headers['cache-control'] || ''}"`,
          };
        }
        return { ok: true, detail: 'HTTP 200; brand ok; cache-control=public, max-age=300' };
      },
    },
    {
      name: 'demo',
      path: '/demo',
      accept: 'text/html',
      validate(res) {
        if (res.status !== 200) {
          return { ok: false, detail: `expected HTTP 200, got ${res.status}` };
        }
        return { ok: true, detail: 'HTTP 200' };
      },
    },
    {
      name: 'evolution-page',
      path: '/evolution',
      accept: 'text/html',
      validate(res) {
        if (res.status !== 200) {
          return { ok: false, detail: `expected HTTP 200, got ${res.status}` };
        }
        const cacheControl = (res.headers['cache-control'] || '').toLowerCase();
        if (!cacheControl.includes('no-store')) {
          return {
            ok: false,
            detail: `expected cache-control containing "no-store", got "${res.headers['cache-control'] || ''}"`,
          };
        }
        const match = BOOTSTRAP_SCRIPT_RE.exec(res.text);
        if (!match?.[1]) {
          return { ok: false, detail: 'missing <script type="application/json" id="evolution-bootstrap">' };
        }
        let parsed;
        try {
          parsed = JSON.parse(match[1]);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return { ok: false, detail: `invalid #evolution-bootstrap JSON: ${msg}` };
        }
        if (!parsed || typeof parsed !== 'object' || parsed.ok !== true || parsed.enabled !== true) {
          return {
            ok: false,
            detail: `#evolution-bootstrap expected ok=true & enabled=true, got ok=${String(parsed?.ok)}, enabled=${String(parsed?.enabled)}`,
          };
        }
        return { ok: true, detail: 'HTTP 200; cache-control=no-store; bootstrap ok=true enabled=true' };
      },
    },
    {
      name: 'feedback-public-api',
      path: '/api/feedback/public',
      accept: 'application/json',
      validate(res) {
        if (res.status !== 200) {
          return { ok: false, detail: `expected HTTP 200, got ${res.status}` };
        }
        let parsed;
        try {
          parsed = JSON.parse(res.text);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return { ok: false, detail: `invalid JSON response: ${msg}` };
        }
        if (!parsed || typeof parsed !== 'object' || parsed.ok !== true || parsed.enabled !== true) {
          return {
            ok: false,
            detail: `expected ok=true & enabled=true, got ok=${String(parsed?.ok)}, enabled=${String(parsed?.enabled)}`,
          };
        }
        return { ok: true, detail: 'HTTP 200; JSON ok=true enabled=true' };
      },
    },
    {
      name: 'invalid-scan-404',
      path: '/c/invalid-deploy-probe',
      accept: 'text/html',
      validate(res) {
        if (res.status !== 404) {
          return { ok: false, detail: `expected HTTP 404, got ${res.status}` };
        }
        if (res.text.includes('隐号挪车') || res.text.includes('MaskMove')) {
          return { ok: false, detail: '404 body leaked vehicle/brand text' };
        }
        return { ok: true, detail: 'HTTP 404; featureless body' };
      },
    },
  ];
}

export async function verifyLiveDeployment({
  baseUrl = DEFAULT_API_BASE,
  env = process.env,
  fetchImpl = fetch,
  timeoutMs,
  maxAttempts,
  baseDelayMs,
  maxDelayMs,
  sleepImpl,
  logger = (msg) => console.error(msg),
  enableCurlFallback,
  execFileSyncImpl = execFileSync,
} = {}) {
  const normalizedBase = normalizeApiBase(baseUrl);
  const definitions = buildLiveProbeDefinitions();
  const probes = [];

  for (const probe of definitions) {
    const url = `${normalizedBase}${probe.path}`;
    const startedAt = Date.now();
    try {
      const res = await fetchHttpWithRetry(
        url,
        {
          method: 'GET',
          headers: {
            accept: probe.accept,
          },
        },
        {
          env,
          fetchImpl,
          timeoutMs,
          maxAttempts,
          baseDelayMs,
          maxDelayMs,
          sleepImpl,
          logger,
          enableCurlFallback,
          execFileSyncImpl,
          label: `GET ${probe.path}`,
        },
      );
      const verdict = probe.validate(res);
      probes.push({
        name: probe.name,
        method: 'GET',
        path: probe.path,
        url,
        ok: verdict.ok,
        status: res.status,
        attempts: res.attempts,
        transport: res.transport,
        durationMs: Math.max(0, Date.now() - startedAt),
        detail: verdict.detail,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      probes.push({
        name: probe.name,
        method: 'GET',
        path: probe.path,
        url,
        ok: false,
        status: null,
        attempts: 0,
        transport: 'fetch',
        durationMs: Math.max(0, Date.now() - startedAt),
        detail: msg,
      });
    }
  }

  const passedCount = probes.filter((p) => p.ok).length;
  const failedCount = probes.length - passedCount;
  return {
    ok: failedCount === 0,
    baseUrl: normalizedBase,
    totalCount: probes.length,
    passedCount,
    failedCount,
    probes,
  };
}

export async function runDeployVerified({
  baseUrl = DEFAULT_API_BASE,
  verifyOnly = false,
  dryRun = false,
  env = process.env,
  fetchImpl = fetch,
  execFileSyncImpl = execFileSync,
  timeoutMs,
  maxAttempts,
  baseDelayMs,
  maxDelayMs,
  sleepImpl,
  logger = (msg) => console.error(msg),
  enableCurlFallback,
} = {}) {
  const normalizedBase = normalizeApiBase(baseUrl);
  if (verifyOnly && dryRun) {
    throw new EvolutionConfigError('Cannot combine --verify-only and --dry-run.');
  }

  if (dryRun) {
    return {
      ok: true,
      exitCode: 0,
      mode: 'dry-run',
      baseUrl: normalizedBase,
      versionId: null,
      deployed: false,
      rolledBack: false,
      rollbackOutput: null,
      rollbackError: null,
      deployError: null,
      probes: [],
      passedCount: 0,
      totalCount: 5,
      plannedSteps: [
        '1. Execute: npx wrangler deploy',
        `2. Verify 5 resilient HTTP probes against ${normalizedBase}: GET /, GET /demo, GET /evolution, GET /api/feedback/public, GET /c/invalid-deploy-probe`,
        `3. On any probe failure, execute: npx wrangler rollback --yes --message "${DEFAULT_ROLLBACK_MESSAGE}"`,
      ],
    };
  }

  if (verifyOnly) {
    const verification = await verifyLiveDeployment({
      baseUrl: normalizedBase,
      env,
      fetchImpl,
      timeoutMs,
      maxAttempts,
      baseDelayMs,
      maxDelayMs,
      sleepImpl,
      logger,
      enableCurlFallback,
      execFileSyncImpl,
    });
    return {
      ok: verification.ok,
      exitCode: verification.ok ? 0 : 1,
      mode: 'verify-only',
      baseUrl: normalizedBase,
      versionId: null,
      deployed: false,
      rolledBack: false,
      rollbackOutput: null,
      rollbackError: null,
      deployError: null,
      probes: verification.probes,
      passedCount: verification.passedCount,
      totalCount: verification.totalCount,
    };
  }

  const secrets = collectEnvSecrets(env);
  const childEnv = {
    ...env,
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_HIDE_BANNER: 'true',
  };

  let deployOutput = '';
  try {
    const stdout = execFileSyncImpl('npx', ['wrangler', 'deploy'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: childEnv,
    });
    deployOutput = typeof stdout === 'string' ? stdout : String(stdout ?? '');
  } catch (err) {
    return {
      ok: false,
      exitCode: 1,
      mode: 'deploy',
      baseUrl: normalizedBase,
      versionId: null,
      deployed: false,
      rolledBack: false,
      rollbackOutput: null,
      rollbackError: null,
      deployError: extractCommandErrorMessage(err, secrets),
      probes: [],
      passedCount: 0,
      totalCount: 5,
    };
  }

  const versionId = parseDeployVersionId(deployOutput);
  const verification = await verifyLiveDeployment({
    baseUrl: normalizedBase,
    env,
    fetchImpl,
    timeoutMs,
    maxAttempts,
    baseDelayMs,
    maxDelayMs,
    sleepImpl,
    logger,
    enableCurlFallback,
    execFileSyncImpl,
  });

  if (verification.ok) {
    return {
      ok: true,
      exitCode: 0,
      mode: 'deploy',
      baseUrl: normalizedBase,
      versionId,
      deployed: true,
      rolledBack: false,
      rollbackOutput: null,
      rollbackError: null,
      deployError: null,
      probes: verification.probes,
      passedCount: verification.passedCount,
      totalCount: verification.totalCount,
    };
  }

  const failedPaths = verification.probes
    .filter((probe) => !probe.ok)
    .map((probe) => probe.path)
    .join(', ');
  const rollbackMessage = failedPaths
    ? `${DEFAULT_ROLLBACK_MESSAGE} (${failedPaths})`.slice(0, 200)
    : DEFAULT_ROLLBACK_MESSAGE;

  try {
    const rollbackRaw = execFileSyncImpl(
      'npx',
      ['wrangler', 'rollback', '--yes', '--message', rollbackMessage],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: childEnv,
      },
    );
    const rollbackOutput = redactSecrets(
      typeof rollbackRaw === 'string' ? rollbackRaw.trim() : String(rollbackRaw ?? '').trim(),
      secrets,
    );
    return {
      ok: false,
      exitCode: 1,
      mode: 'deploy',
      baseUrl: normalizedBase,
      versionId,
      deployed: true,
      rolledBack: true,
      rollbackOutput,
      rollbackError: null,
      deployError: null,
      probes: verification.probes,
      passedCount: verification.passedCount,
      totalCount: verification.totalCount,
    };
  } catch (rollbackErr) {
    return {
      ok: false,
      exitCode: 1,
      mode: 'deploy',
      baseUrl: normalizedBase,
      versionId,
      deployed: true,
      rolledBack: false,
      rollbackOutput: null,
      rollbackError: extractCommandErrorMessage(rollbackErr, secrets),
      deployError: null,
      probes: verification.probes,
      passedCount: verification.passedCount,
      totalCount: verification.totalCount,
    };
  }
}

export function formatDeployVerifiedReport(result) {
  if (result.mode === 'dry-run') {
    return [
      `[deploy-verified] DRY-RUN (baseUrl=${result.baseUrl})`,
      ...(result.plannedSteps ?? []).map((step) => `  ${step}`),
    ].join('\n');
  }

  const lines = [];
  if (result.deployError) {
    lines.push(`[deploy-verified] DEPLOY FAILED (baseUrl=${result.baseUrl})`);
    lines.push(`  wrangler deploy error: ${result.deployError}`);
    lines.push('  rollback: skipped (new version was not deployed)');
    return lines.join('\n');
  }

  const headerStatus = result.ok ? 'PASS' : 'FAILED';
  lines.push(
    `[deploy-verified] ${headerStatus} (${result.passedCount}/${result.totalCount} probes, mode=${result.mode}, baseUrl=${result.baseUrl})`,
  );
  if (result.versionId) {
    lines.push(`  Worker Version ID: ${result.versionId}`);
  }
  lines.push('  Probes:');
  for (const probe of result.probes) {
    const tag = probe.ok ? 'PASS' : 'FAIL';
    const statusLabel = probe.status !== null ? `HTTP ${probe.status}` : 'ERROR';
    lines.push(
      `    - [${tag}] ${probe.method} ${probe.path} | ${statusLabel} | attempts=${probe.attempts} (${probe.transport}) | ${probe.durationMs}ms | ${probe.detail}`,
    );
  }

  if (!result.ok && result.mode === 'deploy') {
    const failedList = result.probes
      .filter((p) => !p.ok)
      .map((p) => `${p.path} (${p.detail})`)
      .join('; ');
    lines.push(`  ALERT: Post-deploy health gate failed: ${failedList}`);
    if (result.rolledBack) {
      lines.push('  Auto-rollback: SUCCEEDED (npx wrangler rollback --yes)');
      if (result.rollbackOutput) {
        lines.push(`  Rollback output: ${result.rollbackOutput}`);
      }
    } else {
      lines.push(
        `  CRITICAL ALERT: Auto-rollback FAILED: ${result.rollbackError || 'unknown rollback error'}`,
      );
    }
  }

  return lines.join('\n');
}

function printHelp() {
  console.log(
    [
      'Usage: node scripts/deploy-verified.mjs [options]',
      '',
      'Deploys the Cloudflare Worker and verifies 5 resilient live HTTP probes.',
      'Automatically executes `npx wrangler rollback --yes` if any probe fails after deploy.',
      '',
      'Options:',
      '  --verify-only      Run the 5 live probes without deploying or rolling back',
      '  --dry-run          Print planned steps without deploying or sending HTTP probes',
      `  --base-url <url>   Target base URL (default: ${DEFAULT_API_BASE})`,
      '  --json             Emit machine-readable JSON output',
      '  -h, --help         Show this help message',
    ].join('\n'),
  );
}

if (isExecutedAsCli(import.meta.url)) {
  try {
    const args = parseDeployVerifiedArgs(process.argv.slice(2));
    if (args.help) {
      printHelp();
      process.exitCode = 0;
    } else {
      const result = await runDeployVerified({
        baseUrl: args.baseUrl,
        verifyOnly: args.verifyOnly,
        dryRun: args.dryRun,
      });
      if (args.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(formatDeployVerifiedReport(result));
      }
      process.exitCode = result.exitCode;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[deploy-verified] error: ${msg}`);
    process.exitCode = 2;
  }
}
