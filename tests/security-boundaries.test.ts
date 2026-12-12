import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { dispatchNotifications, isAllowedWebhookUrl, redactSensitiveDetail } from '../src/notify';
import { createAdminSessionToken } from '../src/security';
import { toPublicRequestStatus } from '../src/store';
import type { MoveRequestRecord } from '../src/types';
import { createExecutionContext, createTestEnv } from './helpers';

function collectFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(full));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

describe('安全边界与未来迭代防退化契约测试 (Security Boundaries & Guardrails)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ code: 0, msg: 'ok' }), { status: 200 })),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('1. CSRF 防护：拦截所有跨站 Origin / Sec-Fetch-Site / Referer 状态变更请求', async () => {
    const { env } = createTestEnv();
    const ctx = createExecutionContext();

    // Obtain a valid admin session cookie first
    const loginRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://car.litianc.cn',
        },
        body: JSON.stringify({ password: env.ADMIN_PASSWORD }),
      }),
      env,
      ctx,
    );
    expect(loginRes.status).toBe(200);
    const cookie = loginRes.headers.get('set-cookie')!.split(';')[0]!;

    // 1a. Cross-origin POST with valid admin cookie MUST be rejected with 403
    const evilOriginRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/rotate-token', {
        method: 'POST',
        headers: {
          cookie,
          origin: 'https://evil-attacker.example.com',
        },
      }),
      env,
      ctx,
    );
    expect(evilOriginRes.status).toBe(403);
    const evilJson = await evilOriginRes.json<{ code: string }>();
    expect(evilJson.code).toBe('CSRF_BLOCKED');

    // 1b. Sandboxed iframe Origin: null MUST be rejected
    const nullOriginRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'null',
        },
        body: JSON.stringify({ plateToken: env.DEFAULT_PLATE_TOKEN, lat: 39.9, lng: 116.4 }),
      }),
      env,
      ctx,
    );
    expect(nullOriginRes.status).toBe(403);

    // 1c. Sec-Fetch-Site: cross-site MUST be rejected even without Origin header
    const secFetchRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/test-notify', {
        method: 'POST',
        headers: {
          cookie,
          'sec-fetch-site': 'cross-site',
        },
      }),
      env,
      ctx,
    );
    expect(secFetchRes.status).toBe(403);

    // 1d. Cross-origin Referer when Origin is absent MUST be rejected
    const badRefererRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/rotate-token', {
        method: 'POST',
        headers: {
          cookie,
          referer: 'https://phishing.example.org/page',
        },
      }),
      env,
      ctx,
    );
    expect(badRefererRes.status).toBe(403);

    // 1e. POST /api/urge with cross-origin MUST be rejected with 403
    const evilUrgeRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/urge', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil-attacker.example.com',
        },
        body: JSON.stringify({ requestId: 'req_test', plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect(evilUrgeRes.status).toBe(403);

    // 1f. POST /api/fallback-contact with cross-origin MUST be rejected with 403
    const evilFallbackRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/fallback-contact', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil-attacker.example.com',
        },
        body: JSON.stringify({ requestId: 'req_test', plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect(evilFallbackRes.status).toBe(403);

    // 1g. POST /api/location with cross-origin MUST be rejected with 403
    const evilLocRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/location', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil-attacker.example.com',
        },
        body: JSON.stringify({
          requestId: 'req_test',
          plateToken: env.DEFAULT_PLATE_TOKEN,
          lat: 39.9,
          lng: 116.4,
        }),
      }),
      env,
      ctx,
    );
    expect(evilLocRes.status).toBe(403);
  });

  it('2. 请求体边界防护：拦截非 JSON Content-Type (415)、超大请求体 DoS (413) 与非法 HTTP 方法 (405)', async () => {
    const { env } = createTestEnv();
    const ctx = createExecutionContext();

    // Form-encoded POST blocked with 415
    const formRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `plateToken=${env.DEFAULT_PLATE_TOKEN}`,
      }),
      env,
      ctx,
    );
    expect(formRes.status).toBe(415);

    // Oversized body (> 8KB) blocked with 413 even via streaming body without Content-Length
    const hugeNote = 'A'.repeat(12 * 1024);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ note: hugeNote })));
        controller.close();
      },
    });
    const oversizedRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: stream,
        duplex: 'half',
      } as RequestInit),
      env,
      ctx,
    );
    expect(oversizedRes.status).toBe(413);
    const oversizedJson = await oversizedRes.json<{ code: string }>();
    expect(oversizedJson.code).toBe('PAYLOAD_TOO_LARGE');

    // JSON array instead of object -> 400 BAD_JSON
    const arrayJsonRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '["not-an-object"]',
      }),
      env,
      ctx,
    );
    expect(arrayJsonRes.status).toBe(400);

    // Unsupported HTTP method PUT -> 405
    const putRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', { method: 'PUT' }),
      env,
      ctx,
    );
    expect(putRes.status).toBe(405);
    expect(putRes.headers.get('allow')).toBe('GET, POST');

    // POST /api/location enforces non-JSON (415) and > 8KB body limit (413)
    const locFormRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/location', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'requestId=req_1',
      }),
      env,
      ctx,
    );
    expect(locFormRes.status).toBe(415);

    const locOversizedRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/location', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ plateToken: 'A'.repeat(10 * 1024) }),
      }),
      env,
      ctx,
    );
    expect(locOversizedRes.status).toBe(413);
  });

  it('3. 管理后台防爆破与认证闭环：连续 5 次错误锁定 15 分钟、防篡改 Cookie、缺省密码 Fail-Closed', async () => {
    const { env } = createTestEnv();
    const ctx = createExecutionContext();

    const attackerHeaders = {
      'content-type': 'application/json',
      'cf-connecting-ip': '198.51.100.77',
      'user-agent': 'BruteBot/1.0',
    };

    for (let i = 0; i < 5; i++) {
      const res = await worker.fetch(
        new Request('https://car.litianc.cn/api/admin/login', {
          method: 'POST',
          headers: attackerHeaders,
          body: JSON.stringify({ password: `wrong-${i}` }),
        }),
        env,
        ctx,
      );
      expect(res.status).toBe(401);
    }

    // 6th attempt even with CORRECT password from locked-out device -> 429
    const lockedRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/login', {
        method: 'POST',
        headers: attackerHeaders,
        body: JSON.stringify({ password: env.ADMIN_PASSWORD }),
      }),
      env,
      ctx,
    );
    expect(lockedRes.status).toBe(429);
    expect(lockedRes.headers.get('retry-after')).toBe('900');

    // Legitimate owner from another device is unaffected
    const ownerRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '114.247.20.1',
          'user-agent': 'OwnerPhone/Android',
        },
        body: JSON.stringify({ password: env.ADMIN_PASSWORD }),
      }),
      env,
      ctx,
    );
    expect(ownerRes.status).toBe(200);

    // After 15 minutes + 1s, lockout expires automatically
    vi.advanceTimersByTime(901 * 1000);
    const unlockedRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/login', {
        method: 'POST',
        headers: attackerHeaders,
        body: JSON.stringify({ password: env.ADMIN_PASSWORD }),
      }),
      env,
      ctx,
    );
    expect(unlockedRes.status).toBe(200);

    // Tampered or expired session token is rejected
    const validToken = await createAdminSessionToken(env.ADMIN_PASSWORD!, Date.now());
    const tamperedToken = `${validToken.slice(0, -3)}xxx`;
    const tamperedCheck = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/rotate-token', {
        method: 'POST',
        headers: { cookie: `i8_admin_session=${tamperedToken}` },
      }),
      env,
      ctx,
    );
    expect(tamperedCheck.status).toBe(401);

    // Missing ADMIN_PASSWORD fails closed (503)
    const { env: noPwdEnv } = createTestEnv({ ADMIN_PASSWORD: '   ' });
    const failClosedRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: '' }),
      }),
      noPwdEnv,
      ctx,
    );
    expect(failClosedRes.status).toBe(503);
  });

  it('4. XSS 与控制字符/Unicode Bidi 注入防护：所有动态文本均剥离危险控制符并严格转义', async () => {
    const { env } = createTestEnv();
    const ctx = createExecutionContext();

    const createRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          note: '<script>alert("xss")</script>\u202E\u0000恶意伪装文本',
          lat: 39.91,
          lng: 116.4,
        }),
      }),
      env,
      ctx,
    );
    expect(createRes.status).toBe(200);
    const { requestId } = await createRes.json<{ requestId: string }>();
    const stored = (await env.MOVE_CAR_KV.get<MoveRequestRecord>(`req:${requestId}`, 'json'))!;

    // Bidi override \u202E and null byte \u0000 stripped before KV persistence
    expect(stored.note).not.toContain('\u202E');
    expect(stored.note).not.toContain('\u0000');

    // Rendered owner confirm HTML escapes <script> tags
    const ownerRes = await worker.fetch(
      new Request(`https://car.litianc.cn/r/${requestId}?t=${stored.confirmToken}`),
      env,
      ctx,
    );
    const ownerHtml = await ownerRes.text();
    expect(ownerHtml).not.toContain('<script>alert("xss")</script>');
    expect(ownerHtml).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
  });

  it('5. 出站 Webhook SSRF 防护与错误日志密钥脱敏', async () => {
    expect(isAllowedWebhookUrl('https://open.feishu.cn/open-apis/bot/v2/hook/abc')).toBe(true);
    expect(isAllowedWebhookUrl('http://127.0.0.1:8787/mock-hook')).toBe(true);
    expect(isAllowedWebhookUrl('http://open.feishu.cn/open-apis/bot/v2/hook/abc')).toBe(false);
    expect(isAllowedWebhookUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isAllowedWebhookUrl('https://192.168.1.10/hook')).toBe(false);
    expect(isAllowedWebhookUrl('https://10.0.0.5/hook')).toBe(false);
    expect(isAllowedWebhookUrl('https://172.20.0.1/hook')).toBe(false);
    expect(isAllowedWebhookUrl('file:///etc/passwd')).toBe(false);

    const dirtyErr =
      'Failed POST https://open.feishu.cn/open-apis/bot/v2/hook/super_secret_9999 with token=my_secret_tok_123456';
    const clean = redactSensitiveDetail(dirtyErr);
    expect(clean).not.toContain('super_secret_9999');
    expect(clean).not.toContain('my_secret_tok_123456');
    expect(clean).toContain('[REDACTED_URL]');
    expect(clean).toContain('token=[REDACTED]');

    // SSRF target in env is rejected without calling fetch
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { env } = createTestEnv({
      FEISHU_WEBHOOK_URL: 'https://169.254.169.254/ssrf',
      PUSHPLUS_TOKEN: '',
    });
    const results = await dispatchNotifications(env, {
      settings: {
        carTitle: '理想 i8',
        maskedPlate: '京A·Q***8',
        showPlate: true,
        slogan: '',
        ownerMode: 'active',
        cooldownSeconds: 60,
        noLocDelaySeconds: 25,
        dailyLimit: 12,
        pushplusChannels: ['wechat'],
        urgeAfterSeconds: 60,
        escalationMode: 'voice',
        fallbackPhoneEnabled: true,
        fallbackAfterUrgeSeconds: 300,
        plateToken: 'tok',
        updatedAt: Date.now(),
      },
      request: {
        id: 'req_1',
        confirmToken: 'ct_1',
        plateTokenSnapshot: 'tok',
        scenario: 'blocked',
        scenarioLabel: '🚧 挡路挪车',
        note: '',
        hasLocation: false,
        deviceHash: 'hash',
        status: 'pending',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      confirmUrl: 'https://car.litianc.cn/r/req_1?t=ct_1',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(results[0]?.ok).toBe(false);
    expect(results[0]?.detail).toBe('rejected_unsafe_webhook_url');
  });

  it('6. 公开 DTO 字段白名单与 KV 零明文 IP + 强制 TTL 生命周期契约', async () => {
    const { env, kv } = createTestEnv({ FALLBACK_OWNER_CONTACT: '13512349999' });
    const ctx = createExecutionContext();
    const rawClientIp = '114.247.199.88';

    // Public scan HTML and passive status polling MUST NEVER contain FALLBACK_OWNER_CONTACT
    const scanHtml = await (
      await worker.fetch(new Request(`https://car.litianc.cn/c/${env.DEFAULT_PLATE_TOKEN}`), env, ctx)
    ).text();
    expect(scanHtml).not.toContain('13512349999');

    const notifyRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': rawClientIp,
          'user-agent': 'PrivacyCheckUA/1.0',
        },
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          note: '测试 KV 隐私存储',
          requesterPhone: '13711112222',
          lat: 39.9087,
          lng: 116.3975,
        }),
      }),
      env,
      ctx,
    );
    expect(notifyRes.status).toBe(200);
    const { requestId } = await notifyRes.json<{ requestId: string }>();

    // Raw client IP must NEVER appear in any KV value
    for (const val of kv.dumpAllValues()) {
      expect(val).not.toContain(rawClientIp);
    }

    // Request record in KV must have finite 14-day TTL
    const reqEntry = kv.inspectRawEntry(`req:${requestId}`);
    expect(reqEntry?.ttlSeconds).toBe(14 * 24 * 60 * 60);

    // Public DTO must strictly allowlist only non-sensitive status fields
    const stored = (await env.MOVE_CAR_KV.get<MoveRequestRecord>(`req:${requestId}`, 'json'))!;
    const publicDto = toPublicRequestStatus(stored);
    const allowedKeys = new Set([
      'id',
      'status',
      'scenario',
      'scenarioLabel',
      'claimedBy',
      'eta',
      'ownerReply',
      'createdAt',
      'updatedAt',
      'claimedAt',
      'completedAt',
      'urgedAt',
      'contactShared',
      'fallbackUnlockAt',
    ]);
    for (const key of Object.keys(publicDto)) {
      expect(allowedKeys.has(key)).toBe(true);
    }
    expect('confirmToken' in publicDto).toBe(false);
    expect('requesterPhone' in publicDto).toBe(false);
    expect('contactPhone' in publicDto).toBe(false);
    expect('location' in publicDto).toBe(false);
    expect('deviceHash' in publicDto).toBe(false);

    const statusJsonText = await (
      await worker.fetch(new Request(`https://car.litianc.cn/api/status/${requestId}`), env, ctx)
    ).text();
    expect(statusJsonText).not.toContain('13512349999');
  });

  it('7. 安全响应头矩阵与代码库静态零密钥契约检查', async () => {
    const { env } = createTestEnv();
    const ctx = createExecutionContext();

    const rootRes = await worker.fetch(new Request('https://car.litianc.cn/'), env, ctx);
    expect(rootRes.headers.get('strict-transport-security')).toContain('max-age=31536000');
    expect(rootRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(rootRes.headers.get('x-frame-options')).toBe('DENY');
    expect(rootRes.headers.get('referrer-policy')).toBe('no-referrer');
    expect(rootRes.headers.get('permissions-policy')).toContain('geolocation=()');
    expect(rootRes.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");

    const scanRes = await worker.fetch(
      new Request(`https://car.litianc.cn/c/${env.DEFAULT_PLATE_TOKEN}`),
      env,
      ctx,
    );
    expect(scanRes.headers.get('permissions-policy')).toContain('geolocation=(self)');
    expect(scanRes.headers.get('permissions-policy')).toContain('camera=()');

    // Static repository hygiene assertions
    const repoRoot = join(import.meta.dirname, '..');
    const gitignore = readFileSync(join(repoRoot, '.gitignore'), 'utf8');
    expect(gitignore).toContain('.env');
    expect(gitignore).toContain('.dev.vars');
    expect(gitignore).toContain('secrets.json');
    expect(gitignore).toContain('.wrangler/');

    // Ensure no real webhook secrets or unmasked mobile numbers exist anywhere in src/
    const srcFiles = collectFiles(join(repoRoot, 'src'));
    for (const file of srcFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toMatch(/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[A-Za-z0-9-]{10,}/);
      expect(content).not.toMatch(/\b1[3-9]\d{9}\b/);
    }
  });

  it('8. 公开落地页、Demo 沙盒与进化看板零 KV 访问契约：/, /demo*, /evolution, /api/feedback/public 对 MOVE_CAR_KV 保持零读写', async () => {
    const { env, kv } = createTestEnv();
    const ctx = createExecutionContext();

    const staticPublicRoutes = [
      'https://car.litianc.cn/',
      'https://car.litianc.cn/demo',
      'https://car.litianc.cn/demo/requester',
      'https://car.litianc.cn/demo/owner?scenario=blocked&hasLoc=1',
    ];

    for (const url of staticPublicRoutes) {
      kv.resetCounts();
      const res = await worker.fetch(new Request(url), env, ctx);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('public, max-age=300, stale-while-revalidate=3600');
      expect(kv.readCount).toBe(0);
      expect(kv.writeCount).toBe(0);
    }

    const dynamicPublicRoutes = [
      'https://car.litianc.cn/evolution',
      'https://car.litianc.cn/api/feedback/public',
    ];

    for (const url of dynamicPublicRoutes) {
      kv.resetCounts();
      const res = await worker.fetch(new Request(url), env, ctx);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store, no-cache, must-revalidate');
      expect(kv.readCount).toBe(0);
      expect(kv.writeCount).toBe(0);
    }

    // /evolution must uphold MaskMove brand purity, valid SSR bootstrap JSON, and strict security headers
    const evoRes = await worker.fetch(new Request('https://car.litianc.cn/evolution'), env, ctx);
    expect(evoRes.status).toBe(200);
    expect(evoRes.headers.get('cache-control')).toBe('no-store, no-cache, must-revalidate');
    expect(evoRes.headers.get('content-security-policy')).toContain("connect-src 'self'");
    expect(evoRes.headers.get('x-frame-options')).toBe('DENY');
    const evoHtml = await evoRes.text();
    const bootstrapMatch =
      /<script\s+type="application\/json"\s+id="evolution-bootstrap">([\s\S]*?)<\/script>/i.exec(evoHtml);
    expect(bootstrapMatch?.[1]).toBeTruthy();
    const bootstrapJson = JSON.parse(bootstrapMatch![1]!) as {
      ok: boolean;
      enabled: boolean;
      pendingCount: number;
      formTicket: string | null;
      items: unknown[];
    };
    expect(bootstrapJson.ok).toBe(true);
    expect(bootstrapJson.enabled).toBe(true);
    expect(bootstrapJson.pendingCount).toBe(0);
    expect(typeof bootstrapJson.formTicket).toBe('string');
    expect(Array.isArray(bootstrapJson.items)).toBe(true);
    expect(evoHtml).toContain('隐号挪车');
    expect(evoHtml).toContain('MaskMove');
    expect(evoHtml).not.toMatch(/(?:https?:)?\/\/litianc\.cn\b/i);
    expect(evoHtml).not.toContain('litianc.cn');
    expect(evoHtml).not.toContain('理想 i8');
    expect(evoHtml).not.toContain('理想i8');
    expect(evoHtml).not.toMatch(/li\s*auto/i);
    expect(evoHtml).not.toMatch(/\bi8\b/i);
    expect(evoHtml).not.toContain(env.DEFAULT_PLATE_TOKEN!);
    expect(evoHtml).not.toContain(env.ADMIN_PASSWORD!);
    expect(evoHtml).not.toContain(env.EVOLUTION_API_TOKEN!);
    expect(evoHtml).not.toMatch(/\b1[3-9]\d{9}\b/);
  });

  it('9. 全站内联 <script> 语法守卫：所有视图 HTML 中的内联 JS 通过 Node vm.Script 编译校验且 JSON 数据块通过 JSON.parse 校验', async () => {
    const { env } = createTestEnv();
    const ctx = createExecutionContext();

    // Seed one move request so /r/:id?t=:token renders cleanly
    const notifyRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          note: '全站脚本语法检查',
        }),
      }),
      env,
      ctx,
    );
    expect(notifyRes.status).toBe(200);
    const { requestId } = await notifyRes.json<{ requestId: string }>();
    const stored = (await env.MOVE_CAR_KV.get<MoveRequestRecord>(`req:${requestId}`, 'json'))!;

    // Obtain admin session cookie for authenticated /admin and /admin/plate
    const loginRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: env.ADMIN_PASSWORD }),
      }),
      env,
      ctx,
    );
    expect(loginRes.status).toBe(200);
    const cookieHeader = loginRes.headers.get('set-cookie')!.split(';')[0]!;

    const pages: Array<{ label: string; url: string; headers?: Record<string, string> }> = [
      { label: 'GET /', url: 'https://car.litianc.cn/' },
      { label: 'GET /demo', url: 'https://car.litianc.cn/demo' },
      { label: 'GET /demo/requester', url: 'https://car.litianc.cn/demo/requester' },
      { label: 'GET /demo/owner', url: 'https://car.litianc.cn/demo/owner?scenario=blocked&hasLoc=1' },
      { label: 'GET /evolution', url: 'https://car.litianc.cn/evolution' },
      { label: 'GET /c/:plateToken', url: `https://car.litianc.cn/c/${env.DEFAULT_PLATE_TOKEN}` },
      { label: 'GET /r/:id', url: `https://car.litianc.cn/r/${requestId}?t=${stored.confirmToken}` },
      { label: 'GET /admin (login)', url: 'https://car.litianc.cn/admin' },
      {
        label: 'GET /admin (authed)',
        url: 'https://car.litianc.cn/admin',
        headers: { cookie: cookieHeader },
      },
      {
        label: 'GET /admin/plate (authed)',
        url: 'https://car.litianc.cn/admin/plate',
        headers: { cookie: cookieHeader },
      },
    ];

    for (const page of pages) {
      const res = await worker.fetch(new Request(page.url, { headers: page.headers }), env, ctx);
      expect(res.status).toBe(200);
      const html = await res.text();
      const matches = Array.from(html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi));
      expect(matches.length, `${page.label} should contain inline <script>`).toBeGreaterThan(0);

      let executableScriptCount = 0;
      matches.forEach((match, idx) => {
        const attrs = match[1] ?? '';
        const scriptBody = match[2] ?? '';
        expect(attrs, `${page.label} script #${idx} must not have external src`).not.toMatch(/\bsrc\s*=/i);

        if (/\btype\s*=\s*["']?application\/json["']?/i.test(attrs)) {
          expect(
            () => JSON.parse(scriptBody) as unknown,
            `${page.label} JSON script #${idx} parse error`,
          ).not.toThrow();
          return;
        }

        executableScriptCount += 1;
        expect(
          () => new Script(scriptBody, { filename: `${page.label}#script-${idx}.js` }),
          `${page.label} inline script #${idx} syntax error`,
        ).not.toThrow();
      });
      expect(executableScriptCount, `${page.label} should contain executable <script>`).toBeGreaterThan(0);
    }
  });

  it('10. 缓存策略隔离矩阵：仅纯静态公开页启用短缓存，敏感/票据/动态页及 API 严格保持 no-store', async () => {
    const { env } = createTestEnv();
    const ctx = createExecutionContext();

    const notifyRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          note: '缓存隔离测试',
        }),
      }),
      env,
      ctx,
    );
    expect(notifyRes.status).toBe(200);
    const { requestId } = await notifyRes.json<{ requestId: string }>();
    const stored = (await env.MOVE_CAR_KV.get<MoveRequestRecord>(`req:${requestId}`, 'json'))!;

    const loginRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://car.litianc.cn' },
        body: JSON.stringify({ password: env.ADMIN_PASSWORD }),
      }),
      env,
      ctx,
    );
    expect(loginRes.status).toBe(200);
    const cookieHeader = loginRes.headers.get('set-cookie')!.split(';')[0]!;

    const staticCacheable = [
      'https://car.litianc.cn/',
      'https://car.litianc.cn/demo',
      'https://car.litianc.cn/demo/requester',
      'https://car.litianc.cn/demo/owner?scenario=blocked&hasLoc=1',
    ];
    for (const url of staticCacheable) {
      const res = await worker.fetch(new Request(url), env, ctx);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('public, max-age=300, stale-while-revalidate=3600');
    }

    const strictNoStore: Array<{ url: string; headers?: Record<string, string> }> = [
      { url: `https://car.litianc.cn/c/${env.DEFAULT_PLATE_TOKEN}` },
      { url: `https://car.litianc.cn/r/${requestId}?t=${stored.confirmToken}` },
      { url: 'https://car.litianc.cn/admin' },
      { url: 'https://car.litianc.cn/admin', headers: { cookie: cookieHeader } },
      { url: 'https://car.litianc.cn/admin/plate', headers: { cookie: cookieHeader } },
      { url: 'https://car.litianc.cn/evolution' },
      { url: 'https://car.litianc.cn/api/feedback/public' },
      { url: `https://car.litianc.cn/api/status/${requestId}` },
    ];
    for (const entry of strictNoStore) {
      const res = await worker.fetch(new Request(entry.url, { headers: entry.headers }), env, ctx);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store, no-cache, must-revalidate');
    }
  });
});
