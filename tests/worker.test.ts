import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAmapUrl, buildGeoPoint, wgs84ToGcj02 } from '../src/geo';
import worker from '../src/index';
import { buildFeishuPayload, buildFeishuSign, buildPushPlusPayload, dispatchNotifications } from '../src/notify';
import { generateQrMatrix, renderQrSvg } from '../src/qrcode';
import type { Env, MoveRequestRecord } from '../src/types';

class MemoryKV {
  private store = new Map<string, { value: string; expiresAt?: number }>();

  async get(key: string, type?: 'text' | 'json'): Promise<unknown> {
    const item = this.store.get(key);
    if (!item) return null;
    if (item.expiresAt && item.expiresAt <= Date.now()) {
      this.store.delete(key);
      return null;
    }
    if (type === 'json') {
      return JSON.parse(item.value);
    }
    return item.value;
  }

  async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
    const expiresAt = options?.expirationTtl ? Date.now() + options.expirationTtl * 1000 : undefined;
    this.store.set(key, { value: String(value), expiresAt });
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  async list(options?: { prefix?: string }): Promise<{ keys: Array<{ name: string }>; list_complete: boolean; cacheStatus: null }> {
    const prefix = options?.prefix ?? '';
    const now = Date.now();
    const keys: Array<{ name: string }> = [];
    for (const [k, v] of this.store.entries()) {
      if (v.expiresAt && v.expiresAt <= now) {
        this.store.delete(k);
        continue;
      }
      if (k.startsWith(prefix)) {
        keys.push({ name: k });
      }
    }
    return { keys, list_complete: true, cacheStatus: null };
  }
}

function createTestEnv(overrides: Partial<Env> = {}): Env {
  return {
    MOVE_CAR_KV: new MemoryKV() as unknown as KVNamespace,
    ADMIN_PASSWORD: 'test-super-secret-admin-pwd',
    PUBLIC_BASE_URL: 'https://car.litianc.cn',
    DEFAULT_PLATE_TOKEN: 'i8_beijing_secret_plate_token_2026',
    FEISHU_WEBHOOK_URL: 'https://open.feishu.cn/open-apis/bot/v2/hook/secret-hook-123',
    FEISHU_WEBHOOK_SECRET: 'feishu-sign-secret-xyz',
    PUSHPLUS_TOKEN: 'pushplus-secret-token-abc',
    PUSHPLUS_TOPIC: 'family_i8_group',
    ...overrides,
  };
}

function createExecutionContext(): ExecutionContext {
  return {
    waitUntil: () => {},
    passThroughOnException: () => {},
    props: {},
  } as unknown as ExecutionContext;
}

describe('理想 i8 北京私家车隐私挪车牌 MVP', () => {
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

  it('1. Root / and invalid /c/bad return neutral minimal 404 without exposing vehicle info', async () => {
    const env = createTestEnv();
    const ctx = createExecutionContext();

    const rootRes = await worker.fetch(new Request('https://car.litianc.cn/'), env, ctx);
    expect(rootRes.status).toBe(404);
    const rootHtml = await rootRes.text();
    expect(rootHtml).toContain('404');
    expect(rootHtml).not.toContain('理想');
    expect(rootHtml).not.toContain('京A');
    expect(rootHtml).not.toContain(env.DEFAULT_PLATE_TOKEN!);

    const badRes = await worker.fetch(new Request('https://car.litianc.cn/c/bad-guessed-token'), env, ctx);
    expect(badRes.status).toBe(404);
    const badHtml = await badRes.text();
    expect(badHtml).not.toContain('理想 i8');
    expect(badHtml).not.toContain('京A');
  });

  it('2. Public scan page is <25KB, zero external CDNs, and never exposes owner phone or secrets', async () => {
    const env = createTestEnv();
    const ctx = createExecutionContext();

    const scanRes = await worker.fetch(
      new Request(`https://car.litianc.cn/c/${env.DEFAULT_PLATE_TOKEN}`),
      env,
      ctx,
    );
    expect(scanRes.status).toBe(200);
    expect(scanRes.headers.get('content-security-policy')).toContain("default-src 'none'");

    const html = await scanRes.text();
    const byteLen = new TextEncoder().encode(html).byteLength;
    expect(byteLen).toBeLessThan(25 * 1024);

    // Zero external scripts/stylesheets/fonts
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).toContain('理想 i8 · 临时停靠');
    expect(html).toContain('京A·Q***8');

    // Zero leaked secrets or owner phone numbers
    expect(html).not.toContain(env.ADMIN_PASSWORD!);
    expect(html).not.toContain(env.FEISHU_WEBHOOK_URL!);
    expect(html).not.toContain(env.FEISHU_WEBHOOK_SECRET!);
    expect(html).not.toContain(env.PUSHPLUS_TOKEN!);
    expect(html).not.toMatch(/\b1[3-9]\d{9}\b/);

    // Create a request with requester callback phone and verify /api/status/:id never leaks PII or tokens
    const notifyRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '114.247.10.20',
          'user-agent': 'Mozilla/5.0 Android WeChat',
        },
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          note: '停在 B2 电梯口',
          requesterPhone: '13800138000',
          lat: 39.9087,
          lng: 116.3975,
        }),
      }),
      env,
      ctx,
    );
    expect(notifyRes.status).toBe(200);
    const notifyData = (await notifyRes.json()) as { ok: boolean; requestId: string; confirmToken?: string };
    expect(notifyData.ok).toBe(true);
    expect(notifyData.confirmToken).toBeUndefined();

    const statusRes = await worker.fetch(
      new Request(`https://car.litianc.cn/api/status/${notifyData.requestId}`),
      env,
      ctx,
    );
    expect(statusRes.status).toBe(200);
    const statusText = await statusRes.text();
    expect(statusText).not.toContain('13800138000'); // Even requester callback phone is hidden from public status polling
    expect(statusText).not.toContain('confirmToken');
    expect(statusText).not.toContain(env.ADMIN_PASSWORD!);
    expect(statusText).not.toContain(env.PUSHPLUS_TOKEN!);
  });

  it('3. WGS-84 -> GCJ-02 Mars coordinate conversion is accurate on Beijing coordinates', () => {
    // Beijing Tiananmen Square (~39.9087, 116.3975 WGS-84 -> ~39.9101, 116.4037 GCJ-02)
    const tiananmen = wgs84ToGcj02(39.908722, 116.397499);
    const dLat = tiananmen.gcjLat - 39.908722;
    const dLng = tiananmen.gcjLng - 116.397499;
    expect(dLat).toBeGreaterThan(0.0011);
    expect(dLat).toBeLessThan(0.0017);
    expect(dLng).toBeGreaterThan(0.0058);
    expect(dLng).toBeLessThan(0.0066);

    // Beijing Chaoyang CBD (~39.9219, 116.4435)
    const chaoyang = buildGeoPoint(39.9219, 116.4435, 12.4);
    expect(chaoyang).toBeDefined();
    expect(chaoyang!.gcjLat).toBeCloseTo(39.9233, 3);
    expect(chaoyang!.gcjLng).toBeCloseTo(116.4497, 3);
    expect(chaoyang!.accuracy).toBe(12);

    const amap = buildAmapUrl(chaoyang!, '理想 i8');
    expect(amap).toContain(`${chaoyang!.gcjLng},${chaoyang!.gcjLat}`);
    expect(amap).toContain('coordinate=gaode');

    // Out of China coordinates remain untouched
    const overseas = wgs84ToGcj02(37.7749, -122.4194);
    expect(overseas.gcjLat).toBe(37.7749);
    expect(overseas.gcjLng).toBe(-122.4194);
  });

  it('4. Enforces no-location delay, 60s cooldown, daily limit, 30-day blocklist, and admin unblock', async () => {
    const env = createTestEnv();
    const ctx = createExecutionContext();
    const headersA = {
      'content-type': 'application/json',
      'cf-connecting-ip': '223.104.3.88',
      'user-agent': 'DeviceA-Android',
    };

    // 4a. Without location and without waiting -> rejected with 425 + signed delayTicket
    const earlyRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'window_open',
          note: '地库无GPS测试',
        }),
      }),
      env,
      ctx,
    );
    expect(earlyRes.status).toBe(425);
    const earlyData = (await earlyRes.json()) as {
      ok: boolean;
      code: string;
      waitSeconds: number;
      delayTicket: string;
    };
    expect(earlyData.code).toBe('NO_LOC_DELAY_REQUIRED');
    expect(earlyData.waitSeconds).toBe(25);
    expect(earlyData.delayTicket).toBeTruthy();

    // Advance 25s and retry without location -> succeeds!
    vi.advanceTimersByTime(25 * 1000);
    const afterDelayRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'window_open',
          note: '地库无GPS等待25秒后发送',
          delayTicket: earlyData.delayTicket,
        }),
      }),
      env,
      ctx,
    );
    expect(afterDelayRes.status).toBe(200);

    // 4b. Immediate second send within 60s cooldown -> 429 COOLDOWN
    vi.advanceTimersByTime(15 * 1000);
    const cooldownRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          lat: 39.91,
          lng: 116.4,
        }),
      }),
      env,
      ctx,
    );
    expect(cooldownRes.status).toBe(429);
    const cooldownData = (await cooldownRes.json()) as { code: string; retryAfter: number };
    expect(cooldownData.code).toBe('COOLDOWN');
    expect(cooldownData.retryAfter).toBe(45);

    // 4c. Lower dailyLimit to 2 via admin, send 2nd allowed request after cooldown, verify 3rd hits DAILY_LIMIT
    const loginRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: env.ADMIN_PASSWORD }),
      }),
      env,
      ctx,
    );
    const adminCookie = loginRes.headers.get('set-cookie')!.split(';')[0]!;

    await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({ dailyLimit: 2 }),
      }),
      env,
      ctx,
    );

    vi.advanceTimersByTime(50 * 1000); // Past 60s cooldown
    const secondRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          lat: 39.91,
          lng: 116.4,
        }),
      }),
      env,
      ctx,
    );
    expect(secondRes.status).toBe(200);
    const secondData = (await secondRes.json()) as { requestId: string };

    vi.advanceTimersByTime(65 * 1000); // Past cooldown, but daily count is now 2
    const dailyLimitRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          lat: 39.91,
          lng: 116.4,
        }),
      }),
      env,
      ctx,
    );
    expect(dailyLimitRes.status).toBe(429);
    expect(((await dailyLimitRes.json()) as { code: string }).code).toBe('DAILY_LIMIT');

    // 4d. Block device for 30 days via owner confirm endpoint, verify 403 BLOCKED, then admin unblock
    const storedReq = (await env.MOVE_CAR_KV.get(`req:${secondData.requestId}`, 'json')) as MoveRequestRecord;
    expect(storedReq).toBeTruthy();

    // Raise dailyLimit so we test BLOCKED rather than DAILY_LIMIT
    await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({ dailyLimit: 10 }),
      }),
      env,
      ctx,
    );

    const blockRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/owner/respond', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          requestId: storedReq.id,
          token: storedReq.confirmToken,
          action: 'block_device',
          reason: '恶意反复扫码测试',
        }),
      }),
      env,
      ctx,
    );
    expect(blockRes.status).toBe(200);

    vi.advanceTimersByTime(70 * 1000);
    const blockedAttempt = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          lat: 39.91,
          lng: 116.4,
        }),
      }),
      env,
      ctx,
    );
    expect(blockedAttempt.status).toBe(403);
    expect(((await blockedAttempt.json()) as { code: string }).code).toBe('BLOCKED');

    // Admin unblock restores access
    const unblockRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/unblock', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({ deviceHash: storedReq.deviceHash }),
      }),
      env,
      ctx,
    );
    expect(unblockRes.status).toBe(200);

    const unblockedAttempt = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          lat: 39.91,
          lng: 116.4,
        }),
      }),
      env,
      ctx,
    );
    expect(unblockedAttempt.status).toBe(200);
  });

  it('5. Full lifecycle: request creation -> owner claim -> family duplicate-claim awareness -> completion sync', async () => {
    const env = createTestEnv();
    const ctx = createExecutionContext();

    const createRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '123.116.45.9',
          'user-agent': 'HuaweiHarmonyOS',
        },
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'lights_charge',
          note: '充电枪指示灯闪烁红灯',
          requesterPhone: '13912345678',
          lat: 39.9834,
          lng: 116.4812,
        }),
      }),
      env,
      ctx,
    );
    expect(createRes.status).toBe(200);
    const { requestId } = (await createRes.json()) as { requestId: string };
    const stored = (await env.MOVE_CAR_KV.get(`req:${requestId}`, 'json')) as MoveRequestRecord;

    // Invalid confirm token on /r/:id returns 404
    const badConfirmPage = await worker.fetch(
      new Request(`https://car.litianc.cn/r/${requestId}?t=wrong_token`),
      env,
      ctx,
    );
    expect(badConfirmPage.status).toBe(404);

    // Valid confirm token opens owner page showing callback tel: link & Amap GCJ-02 link
    const ownerPage = await worker.fetch(
      new Request(`https://car.litianc.cn/r/${requestId}?t=${stored.confirmToken}`),
      env,
      ctx,
    );
    expect(ownerPage.status).toBe(200);
    const ownerHtml = await ownerPage.text();
    expect(ownerHtml).toContain('tel:13912345678');
    expect(ownerHtml).toContain('uri.amap.com/marker');

    // Step A: Owner claims first
    const ownerClaimRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/owner/respond', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          requestId,
          token: stored.confirmToken,
          action: 'claim',
          claimedBy: '车主',
          eta: '约 3 分钟',
          ownerReply: '感谢提醒！马上下来看充电桩',
        }),
      }),
      env,
      ctx,
    );
    expect(ownerClaimRes.status).toBe(200);
    const ownerClaimJson = (await ownerClaimRes.json()) as {
      ok: boolean;
      previousClaimedBy?: string;
      request: { status: string; claimedBy: string; eta: string; ownerReply: string };
    };
    expect(ownerClaimJson.previousClaimedBy).toBeUndefined();
    expect(ownerClaimJson.request.status).toBe('claimed');
    expect(ownerClaimJson.request.claimedBy).toBe('车主');

    // Requester polling immediately reflects owner claim + ETA + reply
    const poll1 = await worker.fetch(
      new Request(`https://car.litianc.cn/api/status/${requestId}`),
      env,
      ctx,
    );
    const poll1Json = (await poll1.json()) as { request: { status: string; claimedBy: string; eta: string; ownerReply: string } };
    expect(poll1Json.request.status).toBe('claimed');
    expect(poll1Json.request.claimedBy).toBe('车主');
    expect(poll1Json.request.eta).toBe('约 3 分钟');
    expect(poll1Json.request.ownerReply).toBe('感谢提醒！马上下来看充电桩');

    // Step B: Family member opens confirm link -> sees already claimed state; if they also tap claim, API surfaces previousClaimedBy
    const familyOpenPage = await worker.fetch(
      new Request(`https://car.litianc.cn/r/${requestId}?t=${stored.confirmToken}`),
      env,
      ctx,
    );
    const familyHtml = await familyOpenPage.text();
    expect(familyHtml).toContain('"status":"claimed"');
    expect(familyHtml).toContain('"claimedBy":"车主"');

    const familyClaimRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/owner/respond', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          requestId,
          token: stored.confirmToken,
          action: 'claim',
          claimedBy: '家人',
          eta: '马上到',
          ownerReply: '我就在地库旁，我先过去看',
        }),
      }),
      env,
      ctx,
    );
    const familyClaimJson = (await familyClaimRes.json()) as { previousClaimedBy?: string; message: string };
    expect(familyClaimJson.previousClaimedBy).toBe('车主');
    expect(familyClaimJson.message).toContain('此前 车主 已接单');

    // Step C: Mark completed -> syncs to requester status API
    const completeRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/owner/respond', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          requestId,
          token: stored.confirmToken,
          action: 'complete',
        }),
      }),
      env,
      ctx,
    );
    expect(completeRes.status).toBe(200);

    const poll2 = await worker.fetch(
      new Request(`https://car.litianc.cn/api/status/${requestId}`),
      env,
      ctx,
    );
    const poll2Json = (await poll2.json()) as { request: { status: string; completedAt?: number } };
    expect(poll2Json.request.status).toBe('completed');
    expect(poll2Json.request.completedAt).toBeTypeOf('number');
  });

  it('6. Builds signed Feishu interactive card & PushPlus markdown payloads and dispatches resiliently', async () => {
    const sampleSettings = {
      carTitle: '理想 i8 · 临时停靠',
      maskedPlate: '京A·Q***8',
      showPlate: true,
      slogan: '马上下来',
      ownerMode: 'active' as const,
      cooldownSeconds: 60,
      noLocDelaySeconds: 25,
      dailyLimit: 12,
      plateToken: 'i8_tok_123',
      updatedAt: Date.now(),
    };
    const sampleReq: MoveRequestRecord = {
      id: 'req_abc123456',
      confirmToken: 'tok_xyz987',
      plateTokenSnapshot: 'i8_tok_123',
      scenario: 'urgent',
      scenarioLabel: '🙏 加急联系',
      note: '麻烦尽快挪一下车',
      requesterPhone: '13600001111',
      location: buildGeoPoint(39.9087, 116.3975, 10),
      hasLocation: true,
      deviceHash: 'abcdef1234567890abcdef12',
      status: 'pending',
      createdAt: 1796904000000,
      updatedAt: 1796904000000,
    };
    const confirmUrl = 'https://car.litianc.cn/r/req_abc123456?t=tok_xyz987';

    const expectedSign = await buildFeishuSign(1796904000, 'my-feishu-secret');
    const feishuPayload = await buildFeishuPayload(
      { settings: sampleSettings, request: sampleReq, confirmUrl },
      'my-feishu-secret',
      1796904000,
    );
    expect(feishuPayload.msg_type).toBe('interactive');
    expect(feishuPayload.timestamp).toBe('1796904000');
    expect(feishuPayload.sign).toBe(expectedSign);
    expect(JSON.stringify(feishuPayload)).toContain(confirmUrl);
    expect(JSON.stringify(feishuPayload)).toContain('13600001111');

    const pushPlusPayload = buildPushPlusPayload(
      { settings: sampleSettings, request: sampleReq, confirmUrl },
      'pp-token-1',
      'i8-family-topic',
    );
    expect(pushPlusPayload.token).toBe('pp-token-1');
    expect(pushPlusPayload.topic).toBe('i8-family-topic');
    expect(pushPlusPayload.template).toBe('markdown');
    expect(pushPlusPayload.content).toContain(confirmUrl);

    // Resilience: if Feishu succeeds and PushPlus returns 500, Promise.allSettled records both cleanly
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('pushplus')) {
        return new Response('upstream error', { status: 500 });
      }
      return new Response(JSON.stringify({ code: 0 }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const results = await dispatchNotifications(createTestEnv(), {
      settings: sampleSettings,
      request: sampleReq,
      confirmUrl,
    });
    expect(results).toHaveLength(2);
    expect(results.find((r) => r.channel === 'feishu')?.ok).toBe(true);
    expect(results.find((r) => r.channel === 'pushplus')?.ok).toBe(false);
  });

  it('7. Pure QR code generator creates valid square matrix with standard finder & timing patterns', () => {
    const targetUrl = 'https://car.litianc.cn/c/i8_beijing_secret_plate_token_2026';
    const qr = generateQrMatrix(targetUrl);

    expect(qr.mode).toBe('byte');
    expect(qr.size).toBe(17 + 4 * qr.version);
    expect(qr.modules.length).toBe(qr.size);
    expect(qr.modules[0]!.length).toBe(qr.size);

    // Verify 7x7 finder pattern at top-left, top-right, bottom-left + white separator border
    const assertFinderAt = (topRow: number, leftCol: number) => {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          const isOuterBorder = r === 0 || r === 6 || c === 0 || c === 6;
          const isInner3x3 = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          const expectedDark = isOuterBorder || isInner3x3;
          expect(qr.modules[topRow + r]![leftCol + c]).toBe(expectedDark);
        }
      }
    };

    assertFinderAt(0, 0);
    assertFinderAt(0, qr.size - 7);
    assertFinderAt(qr.size - 7, 0);

    // White separator lines around top-left finder (row 7 cols 0..7 and col 7 rows 0..7)
    for (let i = 0; i < 8; i++) {
      expect(qr.modules[7]![i]).toBe(false);
      expect(qr.modules[i]![7]).toBe(false);
    }

    // Timing pattern alternation between finders (row 6 and col 6, indices 8..12)
    for (let i = 8; i <= 12; i++) {
      expect(qr.modules[6]![i]).toBe(i % 2 === 0);
      expect(qr.modules[i]![6]).toBe(i % 2 === 0);
    }

    // Fixed dark module at (size - 8, 8)
    expect(qr.modules[qr.size - 8]![8]).toBe(true);

    // Also test Alphanumeric mode & SVG output
    const alphaQr = generateQrMatrix('HTTPS://CAR.LITIANC.CN/C/I8TOKEN2026');
    expect(alphaQr.mode).toBe('alphanumeric');

    const svg = renderQrSvg(targetUrl);
    expect(svg).toContain('<svg');
    expect(svg).toContain('<path');
  });

  it('8. Admin login, settings update, printable plate styles, and 1-click plate token rotation', async () => {
    const env = createTestEnv();
    const ctx = createExecutionContext();

    // Unauthenticated GET /admin shows login page, not dashboard secrets
    const unauthAdmin = await worker.fetch(new Request('https://car.litianc.cn/admin'), env, ctx);
    expect(unauthAdmin.status).toBe(200);
    const loginHtml = await unauthAdmin.text();
    expect(loginHtml).toContain('loginForm');
    expect(loginHtml).not.toContain(env.DEFAULT_PLATE_TOKEN!);

    // Wrong password returns 401
    const badLogin = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'wrong-password' }),
      }),
      env,
      ctx,
    );
    expect(badLogin.status).toBe(401);

    // Valid login sets HttpOnly signed session cookie
    const okLogin = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: env.ADMIN_PASSWORD }),
      }),
      env,
      ctx,
    );
    expect(okLogin.status).toBe(200);
    const setCookie = okLogin.headers.get('set-cookie')!;
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    const cookieHeader = setCookie.split(';')[0]!;

    // Update settings (hide plate, change mode to quick_back)
    const updateRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cookieHeader },
        body: JSON.stringify({
          carTitle: '理想 i8 · 望京临时停靠',
          showPlate: false,
          ownerMode: 'quick_back',
        }),
      }),
      env,
      ctx,
    );
    expect(updateRes.status).toBe(200);

    // Check /admin/plate contains all 3 printable plate styles and real inline QR SVG
    const plateAdminRes = await worker.fetch(
      new Request('https://car.litianc.cn/admin/plate', { headers: { cookie: cookieHeader } }),
      env,
      ctx,
    );
    expect(plateAdminRes.status).toBe(200);
    const adminHtml = await plateAdminRes.text();
    expect(adminHtml).toContain('星环暗夜黑');
    expect(adminHtml).toContain('极简冰川白');
    expect(adminHtml).toContain('暖心家庭风');
    expect(adminHtml).toContain('1063');
    expect(adminHtml).toContain('650');

    // Rotate plateToken with 1 click
    const oldToken = env.DEFAULT_PLATE_TOKEN!;
    const rotateRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/rotate-token', {
        method: 'POST',
        headers: { cookie: cookieHeader },
      }),
      env,
      ctx,
    );
    expect(rotateRes.status).toBe(200);
    const rotateJson = (await rotateRes.json()) as { ok: boolean; plateToken: string; scanUrl: string };
    expect(rotateJson.ok).toBe(true);
    expect(rotateJson.plateToken).not.toBe(oldToken);

    // Old token immediately returns 404
    const oldScanRes = await worker.fetch(
      new Request(`https://car.litianc.cn/c/${oldToken}`),
      env,
      ctx,
    );
    expect(oldScanRes.status).toBe(404);

    // New token immediately returns 200 with updated settings (hidden plate & updated title)
    const newScanRes = await worker.fetch(
      new Request(`https://car.litianc.cn/c/${rotateJson.plateToken}`),
      env,
      ctx,
    );
    expect(newScanRes.status).toBe(200);
    const newScanHtml = await newScanRes.text();
    expect(newScanHtml).toContain('理想 i8 · 望京临时停靠');
    expect(newScanHtml).toContain('临时停靠，很快回');
    expect(newScanHtml).not.toContain('京A·Q***8');
  });
});
