import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SMOKE_ADMIN_PASSWORD = 'smoke-only-admin-password-2026';
const SMOKE_EVOLUTION_TOKEN = 'smoke-only-evolution-token-2026';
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
  'FEISHU_APP_ID',
  'FEISHU_APP_SECRET',
  'FEISHU_BITABLE_APP_TOKEN',
  'FEISHU_BITABLE_TABLE_ID',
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
  assert(!body.includes(SMOKE_EVOLUTION_TOKEN), `${label}: leaked SMOKE_EVOLUTION_TOKEN`);
  assert(!body.includes(SMOKE_FALLBACK_CONTACT), `${label}: leaked raw SMOKE_FALLBACK_CONTACT`);
  if (!allowPlateToken) {
    assert(!body.includes(SMOKE_PLATE_TOKEN), `${label}: leaked SMOKE_PLATE_TOKEN`);
  }
}

function extractEvolutionBootstrap(label, html) {
  const match = /<script\s+type="application\/json"\s+id="evolution-bootstrap">([\s\S]*?)<\/script>/i.exec(
    html,
  );
  assert(match && match[1], `${label}: missing #evolution-bootstrap JSON block`);
  return JSON.parse(match[1]);
}

function stripJsonc(raw) {
  let noComments = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inString) {
      noComments += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      noComments += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < raw.length && raw[i] !== '\n') {
        i += 1;
      }
      noComments += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) {
        i += 1;
      }
      i += 1;
      continue;
    }
    noComments += ch;
  }

  let cleaned = '';
  inString = false;
  escaped = false;
  for (let i = 0; i < noComments.length; i += 1) {
    const ch = noComments[i];
    if (inString) {
      cleaned += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < noComments.length && /\s/.test(noComments[j])) {
        j += 1;
      }
      if (noComments[j] === '}' || noComments[j] === ']') {
        continue;
      }
    }
    cleaned += ch;
  }
  return cleaned;
}

function buildSmokeWranglerConfig(repoRoot) {
  const raw = readFileSync(join(repoRoot, 'wrangler.jsonc'), 'utf8');
  const parsed = JSON.parse(stripJsonc(raw));
  delete parsed.$schema;
  delete parsed.routes;
  parsed.main = join(repoRoot, 'src', 'index.ts');
  // The isolated Wrangler config lives outside the repository.
  parsed.assets.directory = resolve(repoRoot, parsed.assets.directory);
  parsed.kv_namespaces = [
    { binding: 'MOVE_CAR_KV', id: 'local-smoke-move-car-kv' },
    { binding: 'FEEDBACK_KV', id: 'local-smoke-feedback-kv' },
  ];
  return JSON.stringify(parsed, null, 2);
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

async function checkLandingVideo(baseUrl, html) {
  const path = /<video\b[^>]*\bsrc="(\/media\/video\/[\w.-]+\.mp4)"/.exec(html)?.[1];
  assert(path, 'GET /: missing local demo video');
  const file = readFileSync(new URL(`../public${path}`, import.meta.url));
  const size = file.length;
  for (const [range, start, end] of [
    ['0-1', 0, 1],
    ['65530-65545', 65530, 65545],
    ['-128', size - 128, size - 1],
    [`${size - 16}-`, size - 16, size - 1],
  ]) {
    const res = await fetch(baseUrl + path, {
      headers: { Range: 'bytes=' + range },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    assert(res.status === 206, `Range ${range}: expected 206, got ${res.status}`);
    assert(res.headers.get('content-type') === 'video/mp4', 'Expected MP4 response');
    assert(res.headers.get('accept-ranges') === 'bytes', 'Missing Accept-Ranges');
    assert(res.headers.get('cache-control')?.includes('immutable'), 'Expected immutable MP4');
    assert(res.headers.get('content-range') === `bytes ${start}-${end}/${size}`, 'Incorrect Content-Range');
    assert(Number(res.headers.get('content-length')) === end - start + 1, 'Incorrect Content-Length');
    assert(file.subarray(start, end + 1).equals(Buffer.from(await res.arrayBuffer())), 'Incorrect MP4 bytes');
  }
  const invalid = await fetch(baseUrl + path, {
    headers: { Range: `bytes=${size}-` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(
    invalid.status === 416 && invalid.headers.get('content-range') === `bytes */${size}`,
    'Expected 416',
  );
}

async function runHttpSmoke(baseUrl) {
  const checks = [];

  // 1. GET /
  const rootRes = await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  assert(rootRes.status === 200, `GET / expected 200, got ${rootRes.status}`);
  const rootCache = rootRes.headers.get('cache-control') || '';
  assert(
    rootCache.includes('public') && rootCache.includes('max-age=300'),
    `GET /: expected public max-age=300 Cache-Control, got "${rootCache}"`,
  );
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
  checks.push('GET / -> 200 (MaskMove brand, public max-age=300 cache, strict security headers, zero leaks)');
  await checkLandingVideo(baseUrl, rootHtml);
  checks.push('Landing MP4 -> 206/416 (probe, middle, suffix, open-ended and invalid ranges)');

  // 2. GET /demo, /demo/requester, /demo/owner
  const demoRes = await fetch(`${baseUrl}/demo`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  assert(demoRes.status === 200, `GET /demo expected 200, got ${demoRes.status}`);
  const demoCache = demoRes.headers.get('cache-control') || '';
  assert(
    demoCache.includes('public') && demoCache.includes('max-age=300'),
    `GET /demo: expected public max-age=300 Cache-Control, got "${demoCache}"`,
  );
  const demoHtml = await demoRes.text();
  assert(demoHtml.includes('MaskMove'), 'GET /demo: missing MaskMove');
  assertNoForbiddenBrand('GET /demo', demoHtml);
  assertNoSecrets('GET /demo', demoHtml);

  const demoReqRes = await fetch(`${baseUrl}/demo/requester`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(demoReqRes.status === 200, `GET /demo/requester expected 200, got ${demoReqRes.status}`);
  const demoReqCache = demoReqRes.headers.get('cache-control') || '';
  assert(
    demoReqCache.includes('public') && demoReqCache.includes('max-age=300'),
    `GET /demo/requester: expected public max-age=300 Cache-Control, got "${demoReqCache}"`,
  );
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
  const demoOwnerCache = demoOwnerRes.headers.get('cache-control') || '';
  assert(
    demoOwnerCache.includes('public') && demoOwnerCache.includes('max-age=300'),
    `GET /demo/owner: expected public max-age=300 Cache-Control, got "${demoOwnerCache}"`,
  );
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
  checks.push(
    'GET /demo, /demo/requester, /demo/owner -> 200 (public max-age=300, SAMEORIGIN frames, zero leaks)',
  );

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

  // 6. GET /c/<smokeToken> -> 200, < 25 KB, zero http(s)://, strict CSP & no-store
  const scanRes = await fetch(`${baseUrl}/c/${SMOKE_PLATE_TOKEN}`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(scanRes.status === 200, `GET /c/<smokeToken> expected 200, got ${scanRes.status}`);
  const scanCache = scanRes.headers.get('cache-control') || '';
  assert(
    scanCache.includes('no-store'),
    `GET /c/<smokeToken>: expected no-store Cache-Control, got "${scanCache}"`,
  );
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

  // 8. GET /evolution -> 200 (no-store, SSR #evolution-bootstrap, MaskMove brand, strict security headers, zero leaks)
  const evoPageRes = await fetch(`${baseUrl}/evolution`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  assert(evoPageRes.status === 200, `GET /evolution expected 200, got ${evoPageRes.status}`);
  const evoCache = evoPageRes.headers.get('cache-control') || '';
  assert(evoCache.includes('no-store'), `GET /evolution: expected no-store Cache-Control, got "${evoCache}"`);
  const evoHtml = await evoPageRes.text();
  assert(evoHtml.includes('隐号挪车'), 'GET /evolution: missing 隐号挪车');
  assert(evoHtml.includes('MaskMove'), 'GET /evolution: missing MaskMove');
  assert(
    evoPageRes.headers.get('x-frame-options') === 'DENY',
    'GET /evolution: missing X-Frame-Options=DENY',
  );
  assert(
    (evoPageRes.headers.get('content-security-policy') || '').includes("connect-src 'self'"),
    'GET /evolution: missing connect-src self in CSP',
  );
  const evoBootstrap = extractEvolutionBootstrap('GET /evolution (initial)', evoHtml);
  assert(
    evoBootstrap.ok === true && evoBootstrap.enabled === true,
    'GET /evolution (initial): expected ok=true and enabled=true in #evolution-bootstrap',
  );
  assert(
    typeof evoBootstrap.formTicket === 'string' && evoBootstrap.formTicket.length > 10,
    'GET /evolution (initial): missing valid formTicket in #evolution-bootstrap',
  );
  assert(Array.isArray(evoBootstrap.items), 'GET /evolution (initial): expected items array');
  assertNoForbiddenBrand('GET /evolution', evoHtml);
  assertNoSecrets('GET /evolution', evoHtml);
  checks.push(
    'GET /evolution -> 200 (no-store, SSR #evolution-bootstrap + formTicket, strict CSP, zero leaks)',
  );

  // 9. Public feedback flow on isolated FEEDBACK_KV
  const ticketStart = Date.now();
  const pubBeforeRes = await fetch(`${baseUrl}/api/feedback/public`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(pubBeforeRes.status === 200, `GET /api/feedback/public expected 200, got ${pubBeforeRes.status}`);
  const pubBefore = await pubBeforeRes.json();
  assert(
    pubBefore.ok === true && pubBefore.enabled === true,
    'GET /api/feedback/public expected enabled=true',
  );
  assert(
    typeof pubBefore.formTicket === 'string' && pubBefore.formTicket.length > 10,
    'GET /api/feedback/public missing formTicket',
  );

  const fbCsrfRes = await fetch(`${baseUrl}/api/feedback`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://evil.example',
    },
    body: JSON.stringify({
      category: 'ux',
      title: 'Cross origin blocked',
      detail: 'Cross origin feedback must be rejected immediately.',
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(fbCsrfRes.status === 403, `POST /api/feedback cross-origin expected 403, got ${fbCsrfRes.status}`);
  await fbCsrfRes.body?.cancel();

  const fbFastRes = await fetch(`${baseUrl}/api/feedback`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: baseUrl,
    },
    body: JSON.stringify({
      category: 'ux',
      pageContext: 'landing',
      title: 'Too fast check',
      detail: 'Submitting right away should trigger 425 dwell check.',
      formTicket: pubBefore.formTicket,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(fbFastRes.status === 425, `POST /api/feedback <3s expected 425, got ${fbFastRes.status}`);
  await fbFastRes.body?.cancel();

  const waitMoreMs = Math.max(0, 3150 - (Date.now() - ticketStart));
  if (waitMoreMs > 0) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, waitMoreMs));
  }

  const rawUnreviewedTitle = 'Smoke Raw Title Never Public';
  const fbOkRes = await fetch(`${baseUrl}/api/feedback`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: baseUrl,
    },
    body: JSON.stringify({
      category: 'ux',
      pageContext: 'landing',
      title: rawUnreviewedTitle,
      detail: 'Smoke unreviewed feedback detail should stay private until triaged.',
      formTicket: pubBefore.formTicket,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(fbOkRes.status === 200, `POST /api/feedback after >=3s expected 200, got ${fbOkRes.status}`);
  const fbOkJson = await fbOkRes.json();
  assert(
    fbOkJson.ok === true && typeof fbOkJson.feedbackId === 'string' && fbOkJson.feedbackId.startsWith('fb_'),
    'POST /api/feedback expected valid fb_ feedbackId',
  );

  const pubQueuedText = await (
    await fetch(`${baseUrl}/api/feedback/public`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
  ).text();
  assert(
    !pubQueuedText.includes(rawUnreviewedTitle),
    'GET /api/feedback/public MUST NOT expose unreviewed feedback title',
  );
  checks.push(
    `POST /api/feedback -> 403 CSRF, 425 (<3s dwell), 200 (${fbOkJson.feedbackId} queued privately)`,
  );

  // 10. Evolution pending + sync API on real workerd + FEEDBACK_KV
  const pendingUnauthRes = await fetch(`${baseUrl}/api/evolution/pending`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(
    pendingUnauthRes.status === 401,
    `GET /api/evolution/pending unauth expected 401, got ${pendingUnauthRes.status}`,
  );
  await pendingUnauthRes.body?.cancel();

  const pendingAuthRes = await fetch(`${baseUrl}/api/evolution/pending`, {
    headers: { authorization: `Bearer ${SMOKE_EVOLUTION_TOKEN}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(
    pendingAuthRes.status === 200,
    `GET /api/evolution/pending Bearer expected 200, got ${pendingAuthRes.status}`,
  );
  const pendingAuthJson = await pendingAuthRes.json();
  assert(
    Array.isArray(pendingAuthJson.pending) &&
      pendingAuthJson.pending.some((item) => item && item.id === fbOkJson.feedbackId),
    'GET /api/evolution/pending missing newly submitted feedbackId',
  );

  const syncedPlanTitle = 'Smoke Audited Plan Item';
  const syncRes = await fetch(`${baseUrl}/api/evolution/sync`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${SMOKE_EVOLUTION_TOKEN}`,
    },
    body: JSON.stringify({
      updates: [{ feedbackId: fbOkJson.feedbackId, status: 'triaged', planId: 'plan_smoke_1' }],
      upsertPlans: [
        {
          id: 'plan_smoke_1',
          category: 'ux',
          publicTitle: syncedPlanTitle,
          publicSummary: 'Verified structured evolution item on local workerd runtime',
          status: 'planned',
          tier: 'auto',
          mergedCount: 1,
          issueNumber: 1,
          issueUrl: 'https://github.com/litianc/parking-plate-miniapp/issues/1',
        },
      ],
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(syncRes.status === 200, `POST /api/evolution/sync expected 200, got ${syncRes.status}`);
  const syncJson = await syncRes.json();
  assert(
    syncJson.ok === true && syncJson.pendingCount === 0,
    'POST /api/evolution/sync expected pendingCount=0',
  );

  const pubAfterText = await (
    await fetch(`${baseUrl}/api/feedback/public`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
  ).text();
  assert(
    pubAfterText.includes(syncedPlanTitle),
    'GET /api/feedback/public missing synced structured plan item',
  );
  assert(
    !pubAfterText.includes(rawUnreviewedTitle),
    'GET /api/feedback/public MUST NOT expose raw unreviewed title after sync',
  );

  // Verify 1st HTTP response of GET /evolution already embeds synced plan + fresh formTicket (no 2nd fetch needed)
  const evoAfterRes = await fetch(`${baseUrl}/evolution`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  assert(evoAfterRes.status === 200, `GET /evolution (after sync) expected 200, got ${evoAfterRes.status}`);
  const evoAfterCache = evoAfterRes.headers.get('cache-control') || '';
  assert(
    evoAfterCache.includes('no-store'),
    `GET /evolution (after sync): expected no-store Cache-Control, got "${evoAfterCache}"`,
  );
  const evoAfterHtml = await evoAfterRes.text();
  const evoAfterBootstrap = extractEvolutionBootstrap('GET /evolution (after sync)', evoAfterHtml);
  assert(
    evoAfterBootstrap.ok === true &&
      evoAfterBootstrap.enabled === true &&
      evoAfterBootstrap.pendingCount === 0,
    'GET /evolution (after sync): expected ok=true, enabled=true, pendingCount=0 in #evolution-bootstrap',
  );
  assert(
    typeof evoAfterBootstrap.formTicket === 'string' && evoAfterBootstrap.formTicket.length > 10,
    'GET /evolution (after sync): missing fresh formTicket in #evolution-bootstrap',
  );
  assert(
    Array.isArray(evoAfterBootstrap.items) &&
      evoAfterBootstrap.items.some(
        (item) => item && item.id === 'plan_smoke_1' && item.publicTitle === syncedPlanTitle,
      ),
    'GET /evolution (after sync): missing synced plan_smoke_1 in #evolution-bootstrap',
  );
  assert(
    evoAfterHtml.includes(syncedPlanTitle),
    'GET /evolution (after sync): SSR HTML missing synced structured plan item',
  );
  assert(
    !evoAfterHtml.includes(rawUnreviewedTitle),
    'GET /evolution (after sync): MUST NOT expose raw unreviewed title',
  );
  assert(
    !evoAfterHtml.includes('正在加载已审核的公开进化记录'),
    'GET /evolution (after sync): SSR HTML must not render stale loading placeholder',
  );

  checks.push(
    'GET /api/evolution/pending + POST /api/evolution/sync + GET /evolution SSR -> 401/200 (1-RTT bootstrap verified, raw text hidden)',
  );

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
  const smokeConfigPath = join(tmpDir, 'wrangler.smoke.json');

  let child = null;
  let childState = null;

  try {
    const [port, inspectorPort] = await getTwoFreePorts();
    const baseUrl = `http://127.0.0.1:${port}`;

    writeFileSync(smokeConfigPath, buildSmokeWranglerConfig(repoRoot), { encoding: 'utf8', mode: 0o600 });

    const smokeEnvContent = [
      `ADMIN_PASSWORD=${SMOKE_ADMIN_PASSWORD}`,
      `EVOLUTION_API_TOKEN=${SMOKE_EVOLUTION_TOKEN}`,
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
      '--config',
      smokeConfigPath,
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
