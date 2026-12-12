import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SMOKE_ADMIN_PASSWORD = 'smoke-only-admin-password-2026';
const SMOKE_PLATE_TOKEN = 'mm_smoke_isolated_plate_token_2026';
const SMOKE_FALLBACK_CONTACT = '13900001234';
const SMOKE_MASKED_CONTACT = '139****1234';
const MAX_SCAN_PAGE_BYTES = 25 * 1024;
const READY_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_LOG_CHARS = 12_000;

const FORBIDDEN_BRAND_PATTERNS = [/litianc\.cn/i, /理想\s*i8/, /li\s*auto/i];

const ENV_KEYS_TO_SCRUB = [
  'ADMIN_PASSWORD',
  'FALLBACK_OWNER_CONTACT',
  'DEFAULT_PLATE_TOKEN',
  'PUBLIC_BASE_URL',
  'FEISHU_WEBHOOK_URL',
  'FEISHU_WEBHOOK_SECRET',
  'PUSHPLUS_TOKEN',
  'PUSHPLUS_TOPIC',
  'BARK_URL',
  'GENERIC_WEBHOOK_URL',
  'EVOLUTION_API_TOKEN',
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
];

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function appendBoundedLog(current, chunk) {
  const combined = current + chunk;
  if (combined.length <= MAX_LOG_CHARS) {
    return combined;
  }
  return combined.slice(combined.length - MAX_LOG_CHARS);
}

function assertNoForbiddenBrand(label, html) {
  for (const pattern of FORBIDDEN_BRAND_PATTERNS) {
    assert(!pattern.test(html), `${label}: forbidden brand pattern matched (${String(pattern)})`);
  }
}

function assertNoSecrets(label, body, { allowPlateToken = false } = {}) {
  assert(!body.includes(SMOKE_ADMIN_PASSWORD), `${label}: leaked SMOKE_ADMIN_PASSWORD`);
  assert(!body.includes(SMOKE_FALLBACK_CONTACT), `${label}: leaked raw SMOKE_FALLBACK_CONTACT`);
  if (!allowPlateToken) {
    assert(!body.includes(SMOKE_PLATE_TOKEN), `${label}: leaked SMOKE_PLATE_TOKEN`);
  }
}

async function getTwoFreePorts() {
  const s1 = createServer();
  await new Promise((resolvePromise, rejectPromise) => {
    s1.once('error', rejectPromise);
    s1.listen(0, '127.0.0.1', () => resolvePromise());
  });
  const addr1 = s1.address();
  assert(addr1 && typeof addr1 !== 'string', 'Failed to allocate ephemeral HTTP port');

  const s2 = createServer();
  try {
    await new Promise((resolvePromise, rejectPromise) => {
      s2.once('error', rejectPromise);
      s2.listen(0, '127.0.0.1', () => resolvePromise());
    });
    const addr2 = s2.address();
    assert(addr2 && typeof addr2 !== 'string', 'Failed to allocate ephemeral inspector port');
    return [addr1.port, addr2.port];
  } finally {
    await new Promise((resolvePromise) => s2.close(() => resolvePromise()));
    await new Promise((resolvePromise) => s1.close(() => resolvePromise()));
  }
}

function createIsolatedChildEnv() {
  const childEnv = { ...process.env };
  for (const key of ENV_KEYS_TO_SCRUB) {
    delete childEnv[key];
  }
  childEnv.CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV = 'true';
  childEnv.CLOUDFLARE_INCLUDE_PROCESS_ENV = 'false';
  childEnv.WRANGLER_SEND_METRICS = 'false';
  childEnv.WRANGLER_HIDE_BANNER = 'true';
  childEnv.CI = 'true';
  return childEnv;
}

async function waitForServerReady(baseUrl, childState) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (childState.exited) {
      throw new Error(
        `wrangler dev exited early (code=${String(childState.code)}, signal=${String(childState.signal)})\n` +
          `--- stdout ---\n${childState.stdout}\n--- stderr ---\n${childState.stderr}`,
      );
    }
    try {
      const res = await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(1500) });
      if (res.status === 200) {
        await res.body?.cancel();
        return;
      }
      await res.body?.cancel();
    } catch {
      // Server not listening yet
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 200));
  }
  throw new Error(
    `Timed out waiting ${READY_TIMEOUT_MS}ms for wrangler dev on ${baseUrl}\n` +
      `--- stdout ---\n${childState.stdout}\n--- stderr ---\n${childState.stderr}`,
  );
}

async function stopChildProcess(child, childState) {
  if (childState.exited) {
    return;
  }
  child.kill('SIGTERM');
  const exitedCleanly = await Promise.race([
    childState.exitPromise.then(() => true),
    new Promise((resolvePromise) => setTimeout(() => resolvePromise(false), 3000)),
  ]);
  if (!exitedCleanly && !childState.exited) {
    child.kill('SIGKILL');
    await Promise.race([
      childState.exitPromise,
      new Promise((resolvePromise) => setTimeout(resolvePromise, 1000)),
    ]);
  }
}

async function runHttpSmoke(baseUrl) {
  const checks = [];

  // 1. GET /
  const rootRes = await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  assert(rootRes.status === 200, `GET / expected 200, got ${rootRes.status}`);
  const rootHtml = await rootRes.text();
  assert(rootHtml.includes('隐号挪车'), 'GET /: missing 隐号挪车');
  assert(rootHtml.includes('MaskMove'), 'GET /: missing MaskMove');
  assert(
    rootRes.headers.get('x-content-type-options') === 'nosniff',
    'GET /: missing x-content-type-options=nosniff',
  );
  assert(rootRes.headers.get('x-frame-options') === 'DENY', 'GET /: missing x-frame-options=DENY');
  assert(
    rootRes.headers.get('referrer-policy') === 'no-referrer',
    'GET /: missing referrer-policy=no-referrer',
  );
  assert(
    rootRes.headers.get('cross-origin-opener-policy') === 'same-origin',
    'GET /: missing COOP=same-origin',
  );
  assert(
    rootRes.headers.get('cross-origin-resource-policy') === 'same-origin',
    'GET /: missing CORP=same-origin',
  );
  assert(
    (rootRes.headers.get('permissions-policy') || '').includes('geolocation=()'),
    'GET /: missing geolocation=() in Permissions-Policy',
  );
  const rootCsp = rootRes.headers.get('content-security-policy') || '';
  assert(rootCsp.includes("default-src 'none'"), 'GET /: missing default-src none in CSP');
  assert(rootCsp.includes("frame-ancestors 'none'"), 'GET /: missing frame-ancestors none in CSP');
  assertNoForbiddenBrand('GET /', rootHtml);
  assertNoSecrets('GET /', rootHtml);
  checks.push('GET / -> 200 (MaskMove brand, strict security headers, zero leaks)');

  // 2. GET /demo, /demo/requester, /demo/owner
  const demoRes = await fetch(`${baseUrl}/demo`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  assert(demoRes.status === 200, `GET /demo expected 200, got ${demoRes.status}`);
  const demoHtml = await demoRes.text();
  assert(demoHtml.includes('MaskMove'), 'GET /demo: missing MaskMove');
  assertNoForbiddenBrand('GET /demo', demoHtml);
  assertNoSecrets('GET /demo', demoHtml);

  const demoReqRes = await fetch(`${baseUrl}/demo/requester`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(demoReqRes.status === 200, `GET /demo/requester expected 200, got ${demoReqRes.status}`);
  assert(
    demoReqRes.headers.get('x-frame-options') === 'SAMEORIGIN',
    'GET /demo/requester: expected SAMEORIGIN',
  );
  assert(
    (demoReqRes.headers.get('content-security-policy') || '').includes("frame-ancestors 'self'"),
    'GET /demo/requester: expected frame-ancestors self',
  );
  const demoReqHtml = await demoReqRes.text();
  assertNoForbiddenBrand('GET /demo/requester', demoReqHtml);
  assertNoSecrets('GET /demo/requester', demoReqHtml);

  const demoOwnerRes = await fetch(`${baseUrl}/demo/owner?scenario=blocked&hasLoc=1`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(demoOwnerRes.status === 200, `GET /demo/owner expected 200, got ${demoOwnerRes.status}`);
  assert(
    demoOwnerRes.headers.get('x-frame-options') === 'SAMEORIGIN',
    'GET /demo/owner: expected SAMEORIGIN',
  );
  assert(
    (demoOwnerRes.headers.get('content-security-policy') || '').includes("frame-ancestors 'self'"),
    'GET /demo/owner: expected frame-ancestors self',
  );
  const demoOwnerHtml = await demoOwnerRes.text();
  assertNoForbiddenBrand('GET /demo/owner', demoOwnerHtml);
  assertNoSecrets('GET /demo/owner', demoOwnerHtml);
  checks.push('GET /demo, /demo/requester, /demo/owner -> 200 (SAMEORIGIN frames, zero leaks)');

  // 3. GET /c/invalid-smoke-token -> 404 minimal featureless
  const invalidScanRes = await fetch(`${baseUrl}/c/invalid-smoke-token`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(
    invalidScanRes.status === 404,
    `GET /c/invalid-smoke-token expected 404, got ${invalidScanRes.status}`,
  );
  const invalidScanHtml = await invalidScanRes.text();
  assert(!invalidScanHtml.includes('隐号挪车'), 'GET /c/invalid-smoke-token: should not contain 隐号挪车');
  assert(!invalidScanHtml.includes('MaskMove'), 'GET /c/invalid-smoke-token: should not contain MaskMove');
  assert(!invalidScanHtml.includes('理想'), 'GET /c/invalid-smoke-token: should not contain 理想');
  assertNoSecrets('GET /c/invalid-smoke-token', invalidScanHtml);
  checks.push('GET /c/invalid-smoke-token -> 404 (featureless neutral response)');

  // 4. GET /admin unauthenticated -> 200 login page without secrets
  const unauthAdminRes = await fetch(`${baseUrl}/admin`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(unauthAdminRes.status === 200, `GET /admin (unauth) expected 200, got ${unauthAdminRes.status}`);
  const unauthAdminHtml = await unauthAdminRes.text();
  assert(unauthAdminHtml.includes('loginForm'), 'GET /admin (unauth): expected login form');
  assertNoSecrets('GET /admin (unauth)', unauthAdminHtml);
  checks.push('GET /admin (unauthenticated) -> 200 login form (zero secret leaks)');

  // 5. Admin login + isolated local KV settings bootstrap
  const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: baseUrl,
    },
    body: JSON.stringify({ password: SMOKE_ADMIN_PASSWORD }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(loginRes.status === 200, `POST /api/admin/login expected 200, got ${loginRes.status}`);
  const loginJson = await loginRes.json();
  assert(loginJson && loginJson.ok === true, 'POST /api/admin/login expected { ok: true }');
  const setCookie = loginRes.headers.getSetCookie?.()[0] || loginRes.headers.get('set-cookie') || '';
  assert(setCookie.includes('i8_admin_session='), 'POST /api/admin/login missing i8_admin_session cookie');
  const cookieHeader = setCookie.split(';')[0];

  const authAdminRes = await fetch(`${baseUrl}/admin`, {
    headers: { cookie: cookieHeader },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(authAdminRes.status === 200, `GET /admin (auth) expected 200, got ${authAdminRes.status}`);
  const authAdminHtml = await authAdminRes.text();
  assert(authAdminHtml.includes(SMOKE_PLATE_TOKEN), 'GET /admin (auth): missing bootstrapped smoke token');
  assert(authAdminHtml.includes(SMOKE_MASKED_CONTACT), 'GET /admin (auth): missing masked fallback contact');
  assertNoSecrets('GET /admin (auth)', authAdminHtml, { allowPlateToken: true });
  checks.push(
    'POST /api/admin/login + GET /admin -> 200 (local KV bootstrapped, masked contact 139****1234)',
  );

  // 6. GET /c/<smokeToken> -> 200, < 25 KB, zero http(s)://, strict CSP
  const scanRes = await fetch(`${baseUrl}/c/${SMOKE_PLATE_TOKEN}`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(scanRes.status === 200, `GET /c/<smokeToken> expected 200, got ${scanRes.status}`);
  const scanHtml = await scanRes.text();
  const scanBytes = Buffer.byteLength(scanHtml, 'utf8');
  assert(
    scanBytes < MAX_SCAN_PAGE_BYTES,
    `GET /c/<smokeToken> exceeded 25 KiB (${MAX_SCAN_PAGE_BYTES} B) budget: ${scanBytes} bytes`,
  );
  assert(!/https?:\/\//i.test(scanHtml), 'GET /c/<smokeToken>: found external http(s):// reference');
  const scanCsp = scanRes.headers.get('content-security-policy') || '';
  assert(scanCsp.includes("default-src 'none'"), 'GET /c/<smokeToken>: CSP missing default-src none');
  assert(scanCsp.includes("connect-src 'self'"), 'GET /c/<smokeToken>: CSP missing connect-src self');
  assert(scanCsp.includes("frame-ancestors 'none'"), 'GET /c/<smokeToken>: CSP missing frame-ancestors none');
  assert(
    (scanRes.headers.get('permissions-policy') || '').includes('geolocation=(self)'),
    'GET /c/<smokeToken>: Permissions-Policy missing geolocation=(self)',
  );
  assertNoForbiddenBrand('GET /c/<smokeToken>', scanHtml);
  assertNoSecrets('GET /c/<smokeToken>', scanHtml, { allowPlateToken: true });
  checks.push(
    `GET /c/<smokeToken> -> 200 (${scanBytes} B < ${MAX_SCAN_PAGE_BYTES} B / 25 KiB, zero http(s)://, strict scan CSP)`,
  );

  // 7. POST /api/notify security guards (CSRF 403 & non-JSON 415)
  const csrfRes = await fetch(`${baseUrl}/api/notify`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://evil.example',
    },
    body: JSON.stringify({ plateToken: SMOKE_PLATE_TOKEN }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(csrfRes.status === 403, `POST /api/notify cross-origin expected 403, got ${csrfRes.status}`);
  const csrfJson = await csrfRes.json();
  assert(csrfJson && csrfJson.code === 'CSRF_BLOCKED', 'POST /api/notify cross-origin expected CSRF_BLOCKED');

  const nonJsonRes = await fetch(`${baseUrl}/api/notify`, {
    method: 'POST',
    headers: {
      'content-type': 'text/plain',
      origin: baseUrl,
    },
    body: 'plain',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(nonJsonRes.status === 415, `POST /api/notify text/plain expected 415, got ${nonJsonRes.status}`);
  await nonJsonRes.body?.cancel();
  checks.push('POST /api/notify -> 403 CSRF_BLOCKED (cross-origin) & 415 (text/plain)');

  return { checks, scanBytes };
}

async function main() {
  const startedAt = Date.now();
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(scriptDir, '..');
  const wranglerBin = join(repoRoot, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

  const tmpDir = mkdtempSync(join(tmpdir(), 'maskmove-smoke-'));
  const persistDir = join(tmpDir, 'persist');
  const smokeEnvPath = join(tmpDir, 'smoke.env');

  let child = null;
  let childState = null;

  try {
    const [port, inspectorPort] = await getTwoFreePorts();
    const baseUrl = `http://127.0.0.1:${port}`;

    const smokeEnvContent = [
      `ADMIN_PASSWORD=${SMOKE_ADMIN_PASSWORD}`,
      `PUBLIC_BASE_URL=${baseUrl}`,
      `DEFAULT_PLATE_TOKEN=${SMOKE_PLATE_TOKEN}`,
      `FALLBACK_OWNER_CONTACT=${SMOKE_FALLBACK_CONTACT}`,
      'FEISHU_WEBHOOK_URL=',
      'FEISHU_WEBHOOK_SECRET=',
      'PUSHPLUS_TOKEN=',
      'PUSHPLUS_TOPIC=',
      'BARK_URL=',
      'GENERIC_WEBHOOK_URL=',
      '',
    ].join('\n');
    writeFileSync(smokeEnvPath, smokeEnvContent, { encoding: 'utf8', mode: 0o600 });

    const args = [
      wranglerBin,
      'dev',
      '--local',
      '--ip',
      '127.0.0.1',
      '--port',
      String(port),
      '--inspector-port',
      String(inspectorPort),
      '--persist-to',
      persistDir,
      '--env-file',
      smokeEnvPath,
      '--infer-origin-from-routes=false',
      '--show-interactive-dev-session=false',
      '--log-level',
      'warn',
    ];

    child = spawn(process.execPath, args, {
      cwd: repoRoot,
      env: createIsolatedChildEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let resolveExit;
    const exitPromise = new Promise((resolvePromise) => {
      resolveExit = resolvePromise;
    });
    childState = {
      exited: false,
      code: null,
      signal: null,
      stdout: '',
      stderr: '',
      exitPromise,
    };

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => {
      childState.stdout = appendBoundedLog(childState.stdout, chunk);
    });
    child.stderr?.on('data', (chunk) => {
      childState.stderr = appendBoundedLog(childState.stderr, chunk);
    });
    child.once('exit', (code, signal) => {
      childState.exited = true;
      childState.code = code;
      childState.signal = signal;
      resolveExit();
    });

    await waitForServerReady(baseUrl, childState);
    const { checks, scanBytes } = await runHttpSmoke(baseUrl);
    const elapsedMs = Date.now() - startedAt;

    console.log('### Local `workerd` Smoke Verification (PASS)');
    console.log(`- **Runtime**: isolated \`wrangler dev --local\` on \`${baseUrl}\` (${elapsedMs} ms)`);
    console.log(
      `- **Scan Page Size**: \`${scanBytes} bytes\` (< ${MAX_SCAN_PAGE_BYTES} bytes / 25 KiB budget)`,
    );
    for (const item of checks) {
      console.log(`- [x] ${item}`);
    }
  } finally {
    if (child && childState) {
      await stopChildProcess(child, childState);
    }
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`[smoke-local] FAILED: ${err instanceof Error ? err.stack || err.message : String(err)}`);
  process.exitCode = 1;
});
