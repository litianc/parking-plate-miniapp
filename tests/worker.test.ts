import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAmapUrl, buildBaiduMapsUrl, buildGeoPoint, gcj02ToBd09, wgs84ToGcj02 } from '../src/geo';
import worker from '../src/index';
import {
  buildFeishuPayload,
  buildFeishuSign,
  buildPushPlusEscalationPayload,
  buildPushPlusPayload,
  dispatchNotifications,
} from '../src/notify';
import { generateQrMatrix, renderQrSvg } from '../src/qrcode';
import { MAX_DAILY_PAID_ESCALATIONS } from '../src/store';
import type { MoveRequestRecord } from '../src/types';
import { createExecutionContext, createTestEnv } from './helpers';

describe('隐号挪车 · MaskMove 隐私挪车牌核心功能', () => {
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

  it('1. Root /, /demo workbench are zero-secret showcases; unknown routes & /c/bad return neutral minimal 404', async () => {
    const { env } = createTestEnv();
    const ctx = createExecutionContext();

    const rootRes = await worker.fetch(new Request('https://car.litianc.cn/'), env, ctx);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get('content-security-policy')).toContain("frame-src 'self'");
    expect(rootRes.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    const rootHtml = await rootRes.text();
    expect(rootHtml).toContain('隐号挪车');
    expect(rootHtml).toContain('MaskMove');
    expect(rootHtml).toContain('不留明文号');
    expect(rootHtml).toContain('/demo');
    expect(rootHtml).toContain('https://github.com/litianc/parking-plate-miniapp');
    expect(rootHtml).not.toMatch(/(?:https?:)?\/\/litianc\.cn\b/i);
    expect(rootHtml).not.toContain('litianc.cn');
    expect(rootHtml).not.toContain('骁哥主页');
    expect(rootHtml).not.toContain('骁哥个人博客');
    expect(rootHtml).not.toContain('个人主页');
    expect(rootHtml).not.toContain('理想 i8');
    expect(rootHtml).not.toContain('理想i8');
    expect(rootHtml).not.toMatch(/li\s*auto/i);
    expect(rootHtml).not.toMatch(/\bi8\b/i);
    expect(rootHtml).toContain('/demo/requester');
    expect(rootHtml).toContain('新能源 SUV · Demo 模拟车辆');
    expect(rootHtml).toContain('沪A·D***8');
    // Root showcase MUST NEVER leak production secrets, real tokens, real plate, or raw 11-digit phones
    expect(rootHtml).not.toContain(env.DEFAULT_PLATE_TOKEN!);
    expect(rootHtml).not.toContain('示例·8***8');
    expect(rootHtml).not.toContain('京A·Q***8');
    expect(rootHtml).not.toContain(env.ADMIN_PASSWORD!);
    expect(rootHtml).not.toContain(env.PUSHPLUS_TOKEN!);
    expect(rootHtml).not.toContain(env.FEISHU_WEBHOOK_SECRET!);
    expect(rootHtml).not.toMatch(/\b1[3-9]\d{9}\b/);

    const demoRes = await worker.fetch(new Request('https://car.litianc.cn/demo'), env, ctx);
    expect(demoRes.status).toBe(200);
    const demoHtml = await demoRes.text();
    expect(demoHtml).toContain('隐号挪车');
    expect(demoHtml).toContain('MaskMove');
    expect(demoHtml).toContain('/demo/requester');
    expect(demoHtml).not.toMatch(/(?:https?:)?\/\/litianc\.cn\b/i);
    expect(demoHtml).not.toContain('litianc.cn');
    expect(demoHtml).not.toContain('骁哥主页');
    expect(demoHtml).not.toContain('骁哥个人博客');
    expect(demoHtml).not.toContain('个人主页');
    expect(demoHtml).not.toContain('理想 i8');
    expect(demoHtml).not.toContain('理想i8');
    expect(demoHtml).not.toMatch(/li\s*auto/i);
    expect(demoHtml).not.toMatch(/\bi8\b/i);

    const demoReqRes = await worker.fetch(new Request('https://car.litianc.cn/demo/requester'), env, ctx);
    expect(demoReqRes.status).toBe(200);
    expect(demoReqRes.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(demoReqRes.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
    const demoReqHtml = await demoReqRes.text();
    expect(demoReqHtml).toContain('隐号挪车');
    expect(demoReqHtml).toContain('MaskMove');
    expect(demoReqHtml).toContain('新能源 SUV · Demo 模拟车辆');
    expect(demoReqHtml).toContain('沪A·D***8');
    expect(demoReqHtml).toContain('demo_preview_only');
    expect(demoReqHtml).not.toContain(env.DEFAULT_PLATE_TOKEN!);
    expect(demoReqHtml).not.toContain('示例·8***8');
    expect(demoReqHtml).not.toContain('京A·Q***8');
    expect(demoReqHtml).not.toContain('litianc.cn');
    expect(demoReqHtml).not.toContain('个人主页');
    expect(demoReqHtml).not.toContain('理想 i8');
    expect(demoReqHtml).not.toContain('理想i8');
    expect(demoReqHtml).not.toMatch(/li\s*auto/i);
    expect(demoReqHtml).not.toMatch(/\bi8\b/i);

    const demoOwnerRes = await worker.fetch(
      new Request('https://car.litianc.cn/demo/owner?scenario=blocked&hasLoc=1'),
      env,
      ctx,
    );
    expect(demoOwnerRes.status).toBe(200);
    expect(demoOwnerRes.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    const demoOwnerHtml = await demoOwnerRes.text();
    expect(demoOwnerHtml).toContain('隐号挪车');
    expect(demoOwnerHtml).toContain('MaskMove');
    expect(demoOwnerHtml).toContain('新能源 SUV · Demo 模拟车辆');
    expect(demoOwnerHtml).toContain('shareContactChk');
    expect(demoOwnerHtml).toContain('138****8888');
    expect(demoOwnerHtml).not.toContain(env.DEFAULT_PLATE_TOKEN!);
    expect(demoOwnerHtml).not.toContain('litianc.cn');
    expect(demoOwnerHtml).not.toContain('个人主页');
    expect(demoOwnerHtml).not.toContain('理想 i8');
    expect(demoOwnerHtml).not.toContain('理想i8');
    expect(demoOwnerHtml).not.toMatch(/li\s*auto/i);
    expect(demoOwnerHtml).not.toMatch(/\bi8\b/i);

    const unknownRes = await worker.fetch(new Request('https://car.litianc.cn/unknown-probe-path'), env, ctx);
    expect(unknownRes.status).toBe(404);
    const unknownHtml = await unknownRes.text();
    expect(unknownHtml).toContain('404');
    expect(unknownHtml).not.toContain('隐号挪车');
    expect(unknownHtml).not.toContain('MaskMove');
    expect(unknownHtml).not.toContain('理想');
    expect(unknownHtml).not.toContain('沪A');
    expect(unknownHtml).not.toContain('京A');
    expect(unknownHtml).not.toContain(env.DEFAULT_PLATE_TOKEN!);

    const badRes = await worker.fetch(new Request('https://car.litianc.cn/c/bad-guessed-token'), env, ctx);
    expect(badRes.status).toBe(404);
    const badHtml = await badRes.text();
    expect(badHtml).not.toContain('隐号挪车');
    expect(badHtml).not.toContain('MaskMove');
    expect(badHtml).not.toContain('理想 i8');
    expect(badHtml).not.toContain('沪A');
    expect(badHtml).not.toContain('京A');
  });

  it('2. Public scan page is <25KB, zero external CDNs, and never exposes owner phone or secrets', async () => {
    const { env } = createTestEnv();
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
    expect(html).toContain('隐号挪车 · 临时停靠');
    expect(html).toContain('隐号挪车 · MaskMove');
    expect(html).toContain('示例·8***8');
    expect(html).not.toContain('理想 i8');
    expect(html).not.toMatch(/li\s*auto/i);
    expect(html).toContain('第 1 步');
    expect(html).toContain('NO_LOC_DELAY = 0');
    expect(html).toContain('URGE_AFTER_SEC = 30');
    expect(html).toContain('enableHighAccuracy:true');
    expect(html).toContain('/api/location');
    expect(html).toContain('contactShared');
    expect(html).toContain('format-detection');
    expect(html).toContain('contactCard');
    expect(html).toContain('contactNum');
    expect(html).toContain('copyPhoneBtn');
    expect(html).toContain('一键呼叫');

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
    const notifyData = await notifyRes.json<{
      ok: boolean;
      requestId: string;
      confirmToken?: string;
    }>();
    expect(notifyData.ok).toBe(true);
    expect(notifyData.confirmToken).toBeUndefined();

    const statusRes = await worker.fetch(
      new Request(`https://car.litianc.cn/api/status/${notifyData.requestId}`),
      env,
      ctx,
    );
    expect(statusRes.status).toBe(200);
    const statusText = await statusRes.text();
    expect(statusText).not.toContain('13800138000');
    expect(statusText).not.toContain('confirmToken');
    expect(statusText).not.toContain(env.ADMIN_PASSWORD!);
    expect(statusText).not.toContain(env.PUSHPLUS_TOKEN!);

    // Existing owner KV configuration remains 100% backwards-compatible on /c/:plateToken
    const customEnv = createTestEnv({ FALLBACK_OWNER_CONTACT: '13900001234' });
    await customEnv.env.MOVE_CAR_KV.put(
      'settings:v1',
      JSON.stringify({
        carTitle: '车主自定义爱车',
        maskedPlate: '粤B·9***1',
        showPlate: true,
        slogan: '自定义临时停靠语，扫码立刻下楼',
        ownerMode: 'active',
        cooldownSeconds: 60,
        noLocDelaySeconds: 0,
        dailyLimit: 12,
        pushplusChannels: ['wechat'],
        urgeAfterSeconds: 30,
        escalationMode: 'voice',
        fallbackPhoneEnabled: true,
        fallbackAfterUrgeSeconds: 60,
        plateToken: 'legacy_custom_owner_tok',
        updatedAt: Date.now(),
      }),
    );
    const customScanRes = await worker.fetch(
      new Request('https://car.litianc.cn/c/legacy_custom_owner_tok'),
      customEnv.env,
      ctx,
    );
    expect(customScanRes.status).toBe(200);
    const customScanHtml = await customScanRes.text();
    expect(new TextEncoder().encode(customScanHtml).byteLength).toBeLessThan(25 * 1024);
    expect(customScanHtml).not.toMatch(/https?:\/\//i);
    expect(customScanHtml).toContain('车主自定义爱车');
    expect(customScanHtml).toContain('粤B·9***1');
    expect(customScanHtml).toContain('自定义临时停靠语，扫码立刻下楼');
    expect(customScanHtml).not.toContain('13900001234');
    expect(customScanHtml).not.toMatch(/\b1[3-9]\d{9}\b/);
  });

  it('3. WGS-84 -> GCJ-02 Mars coordinate conversion is accurate on Beijing coordinates', () => {
    const tiananmen = wgs84ToGcj02(39.908722, 116.397499);
    const dLat = tiananmen.gcjLat - 39.908722;
    const dLng = tiananmen.gcjLng - 116.397499;
    expect(dLat).toBeGreaterThan(0.0011);
    expect(dLat).toBeLessThan(0.0017);
    expect(dLng).toBeGreaterThan(0.0058);
    expect(dLng).toBeLessThan(0.0066);

    const chaoyang = buildGeoPoint(39.9219, 116.4435, 12.4);
    expect(chaoyang).toBeDefined();
    expect(chaoyang!.gcjLat).toBeCloseTo(39.9233, 3);
    expect(chaoyang!.gcjLng).toBeCloseTo(116.4497, 3);
    expect(chaoyang!.bdLat).toBeCloseTo(chaoyang!.gcjLat + 0.006, 2);
    expect(chaoyang!.bdLng).toBeCloseTo(chaoyang!.gcjLng + 0.0065, 2);
    expect(chaoyang!.accuracy).toBe(12);

    const bd = gcj02ToBd09(chaoyang!.gcjLat, chaoyang!.gcjLng);
    expect(bd.bdLat).toBe(chaoyang!.bdLat);
    expect(bd.bdLng).toBe(chaoyang!.bdLng);

    const amap = buildAmapUrl(chaoyang!, '理想 i8');
    expect(amap).toContain(`${chaoyang!.gcjLng},${chaoyang!.gcjLat}`);
    expect(amap).toContain('coordinate=gaode');

    const baidu = buildBaiduMapsUrl(chaoyang!, '理想 i8');
    expect(baidu).toContain('api.map.baidu.com/marker');
    expect(baidu).toContain(`location=${chaoyang!.bdLat},${chaoyang!.bdLng}`);
    expect(baidu).toContain('coord_type=bd09ll');

    const overseas = wgs84ToGcj02(37.7749, -122.4194);
    expect(overseas.gcjLat).toBe(37.7749);
    expect(overseas.gcjLng).toBe(-122.4194);
    const overseasBd = gcj02ToBd09(37.7749, -122.4194);
    expect(overseasBd.bdLat).toBe(37.7749);
    expect(overseasBd.bdLng).toBe(-122.4194);
  });

  it('4. Enforces 0s default no-loc notify, optional 25s no-loc delay, 60s cooldown, daily limit, 30-day blocklist, and admin unblock', async () => {
    const { env } = createTestEnv();
    const ctx = createExecutionContext();

    // Default noLocDelaySeconds = 0 sends immediately even without GPS coordinates
    const instantNoLocRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '223.104.3.199',
          'user-agent': 'DeviceZeroDelay',
        },
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          note: '默认0秒无定位直发',
        }),
      }),
      env,
      ctx,
    );
    expect(instantNoLocRes.status).toBe(200);

    // Enable 25s noLocDelaySeconds in admin settings and verify signed ticket enforcement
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
        body: JSON.stringify({ noLocDelaySeconds: 25 }),
      }),
      env,
      ctx,
    );

    const headersA = {
      'content-type': 'application/json',
      'cf-connecting-ip': '223.104.3.88',
      'user-agent': 'DeviceA-Android',
    };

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
    const earlyData = await earlyRes.json<{
      ok: boolean;
      code: string;
      waitSeconds: number;
      delayTicket: string;
    }>();
    expect(earlyData.code).toBe('NO_LOC_DELAY_REQUIRED');
    expect(earlyData.waitSeconds).toBe(25);
    expect(earlyData.delayTicket).toBeTruthy();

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
    const cooldownData = await cooldownRes.json<{ code: string; retryAfter: number }>();
    expect(cooldownData.code).toBe('COOLDOWN');
    expect(cooldownData.retryAfter).toBe(45);

    await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({ dailyLimit: 2 }),
      }),
      env,
      ctx,
    );

    vi.advanceTimersByTime(50 * 1000);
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
    const secondData = await secondRes.json<{ requestId: string }>();

    vi.advanceTimersByTime(65 * 1000);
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
    const dailyJson = await dailyLimitRes.json<{ code: string }>();
    expect(dailyJson.code).toBe('DAILY_LIMIT');

    const storedReq = await env.MOVE_CAR_KV.get<MoveRequestRecord>(`req:${secondData.requestId}`, 'json');
    expect(storedReq).toBeTruthy();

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
          requestId: storedReq!.id,
          token: storedReq!.confirmToken,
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
    const blockedJson = await blockedAttempt.json<{ code: string }>();
    expect(blockedJson.code).toBe('BLOCKED');

    const unblockRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/unblock', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({ deviceHash: storedReq!.deviceHash }),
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
    const { env } = createTestEnv();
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
    const { requestId } = await createRes.json<{ requestId: string }>();
    const stored = (await env.MOVE_CAR_KV.get<MoveRequestRecord>(`req:${requestId}`, 'json'))!;

    const badConfirmPage = await worker.fetch(
      new Request(`https://car.litianc.cn/r/${requestId}?t=wrong_token`),
      env,
      ctx,
    );
    expect(badConfirmPage.status).toBe(404);

    const ownerPage = await worker.fetch(
      new Request(`https://car.litianc.cn/r/${requestId}?t=${stored.confirmToken}`),
      env,
      ctx,
    );
    expect(ownerPage.status).toBe(200);
    const ownerHtml = await ownerPage.text();
    expect(ownerHtml).toContain('tel:13912345678');
    expect(ownerHtml).toContain('api.map.baidu.com/marker');
    expect(ownerHtml).toContain('uri.amap.com/marker');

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
    const ownerClaimJson = await ownerClaimRes.json<{
      ok: boolean;
      previousClaimedBy?: string;
      request: { status: string; claimedBy: string; eta: string; ownerReply: string };
    }>();
    expect(ownerClaimJson.previousClaimedBy).toBeUndefined();
    expect(ownerClaimJson.request.status).toBe('claimed');
    expect(ownerClaimJson.request.claimedBy).toBe('车主');

    const poll1 = await worker.fetch(new Request(`https://car.litianc.cn/api/status/${requestId}`), env, ctx);
    const poll1Json = await poll1.json<{
      request: { status: string; claimedBy: string; eta: string; ownerReply: string };
    }>();
    expect(poll1Json.request.status).toBe('claimed');
    expect(poll1Json.request.claimedBy).toBe('车主');
    expect(poll1Json.request.eta).toBe('约 3 分钟');
    expect(poll1Json.request.ownerReply).toBe('感谢提醒！马上下来看充电桩');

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
    const familyClaimJson = await familyClaimRes.json<{ previousClaimedBy?: string; message: string }>();
    expect(familyClaimJson.previousClaimedBy).toBe('车主');
    expect(familyClaimJson.message).toContain('此前 车主 已接单');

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

    const poll2 = await worker.fetch(new Request(`https://car.litianc.cn/api/status/${requestId}`), env, ctx);
    const poll2Json = await poll2.json<{ request: { status: string; completedAt?: number } }>();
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
      noLocDelaySeconds: 0,
      dailyLimit: 12,
      pushplusChannels: ['wechat' as const],
      urgeAfterSeconds: 30,
      escalationMode: 'voice' as const,
      fallbackPhoneEnabled: true,
      fallbackAfterUrgeSeconds: 60,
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
    expect(JSON.stringify(feishuPayload)).toContain('api.map.baidu.com/marker');

    const pushPlusPayload = buildPushPlusPayload(
      { settings: sampleSettings, request: sampleReq, confirmUrl },
      'pp-token-1',
      'i8-family-topic',
    );
    expect(pushPlusPayload.token).toBe('pp-token-1');
    expect(pushPlusPayload.topic).toBe('i8-family-topic');
    expect(pushPlusPayload.template).toBe('markdown');
    expect(pushPlusPayload.title).toContain('📍带定位');
    expect(pushPlusPayload.content).toContain(confirmUrl);
    expect(pushPlusPayload.content).toContain('api.map.baidu.com/marker');

    const locSupPayload = buildPushPlusPayload(
      { settings: sampleSettings, request: sampleReq, confirmUrl, isLocationUpdate: true },
      'pp-token-1',
    );
    expect(locSupPayload.title).toContain('[📍位置补充] ');
    expect(locSupPayload.title).toContain('📍带定位');

    const voicePayload = buildPushPlusEscalationPayload(
      { settings: sampleSettings, request: sampleReq, confirmUrl, isUrge: true },
      'pp-token-1',
      'voice',
    );
    expect(voicePayload.channel).toBe('voice');
    expect(voicePayload.template).toBe('txt');
    expect(voicePayload.title!.length).toBeLessThanOrEqual(32);
    expect(voicePayload.title).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);

    const smsPayload = buildPushPlusEscalationPayload(
      { settings: sampleSettings, request: sampleReq, confirmUrl, isUrge: true },
      'pp-token-1',
      'sms',
    );
    expect(smsPayload.channel).toBe('sms');
    expect(smsPayload.content).toContain(confirmUrl);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const u = input instanceof Request ? input.url : input instanceof URL ? input.toString() : input;
      if (u.includes('pushplus')) {
        return new Response('upstream error', { status: 500 });
      }
      return new Response(JSON.stringify({ code: 0 }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { env } = createTestEnv();
    const results = await dispatchNotifications(env, {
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

    for (let i = 0; i < 8; i++) {
      expect(qr.modules[7]![i]).toBe(false);
      expect(qr.modules[i]![7]).toBe(false);
    }

    for (let i = 8; i <= 12; i++) {
      expect(qr.modules[6]![i]).toBe(i % 2 === 0);
      expect(qr.modules[i]![6]).toBe(i % 2 === 0);
    }

    expect(qr.modules[qr.size - 8]![8]).toBe(true);

    const alphaQr = generateQrMatrix('HTTPS://CAR.LITIANC.CN/C/I8TOKEN2026');
    expect(alphaQr.mode).toBe('alphanumeric');

    const svg = renderQrSvg(targetUrl);
    expect(svg).toContain('<svg');
    expect(svg).toContain('<path');
  });

  it('8. Admin login, settings update, printable plate styles, and 1-click plate token rotation', async () => {
    const { env } = createTestEnv();
    const ctx = createExecutionContext();

    const unauthAdmin = await worker.fetch(new Request('https://car.litianc.cn/admin'), env, ctx);
    expect(unauthAdmin.status).toBe(200);
    const loginHtml = await unauthAdmin.text();
    expect(loginHtml).toContain('loginForm');
    expect(loginHtml).toContain('隐号挪车');
    expect(loginHtml).toContain('MaskMove');
    expect(loginHtml).not.toContain('理想 i8');
    expect(loginHtml).not.toMatch(/li\s*auto/i);
    expect(loginHtml).not.toContain(env.DEFAULT_PLATE_TOKEN!);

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
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Secure');
    const cookieHeader = setCookie.split(';')[0]!;

    const updateRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cookieHeader },
        body: JSON.stringify({
          carTitle: '我的爱车 · 临时停靠',
          showPlate: false,
          ownerMode: 'quick_back',
        }),
      }),
      env,
      ctx,
    );
    expect(updateRes.status).toBe(200);

    const plateAdminRes = await worker.fetch(
      new Request('https://car.litianc.cn/admin/plate', { headers: { cookie: cookieHeader } }),
      env,
      ctx,
    );
    expect(plateAdminRes.status).toBe(200);
    const adminHtml = await plateAdminRes.text();
    expect(adminHtml).toContain('隐号挪车');
    expect(adminHtml).toContain('MaskMove');
    expect(adminHtml).not.toContain('理想 i8');
    expect(adminHtml).not.toMatch(/li\s*auto/i);
    expect(adminHtml).toContain('星环暗夜黑');
    expect(adminHtml).toContain('极简冰川白');
    expect(adminHtml).toContain('暖心家庭风');
    expect(adminHtml).toContain('1063');
    expect(adminHtml).toContain('650');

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
    const rotateJson = await rotateRes.json<{ ok: boolean; plateToken: string; scanUrl: string }>();
    expect(rotateJson.ok).toBe(true);
    expect(rotateJson.plateToken).not.toBe(oldToken);
    expect(rotateJson.plateToken.startsWith('mm_')).toBe(true);

    const oldScanRes = await worker.fetch(new Request(`https://car.litianc.cn/c/${oldToken}`), env, ctx);
    expect(oldScanRes.status).toBe(404);

    const newScanRes = await worker.fetch(
      new Request(`https://car.litianc.cn/c/${rotateJson.plateToken}`),
      env,
      ctx,
    );
    expect(newScanRes.status).toBe(200);
    const newScanHtml = await newScanRes.text();
    expect(newScanHtml).toContain('我的爱车 · 临时停靠');
    expect(newScanHtml).toContain('临时停靠，很快回');
    expect(newScanHtml).not.toContain('示例·8***8');
  });

  it('9. PushPlus multi-channel + 60s escalation (/api/urge) + daily paid circuit breaker', async () => {
    const { env } = createTestEnv({ FEISHU_WEBHOOK_URL: '' });
    const ctx = createExecutionContext();

    // Capture all outgoing PushPlus requests
    const sentPayloads: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.body && typeof init.body === 'string') {
          sentPayloads.push(JSON.parse(init.body) as Record<string, unknown>);
        }
        return new Response(JSON.stringify({ code: 200, msg: 'ok' }), { status: 200 });
      }),
    );

    // Login as admin & configure PushPlus multi-channel ['wechat', 'app'] + voice escalation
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

    const cfgRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({
          pushplusChannels: ['wechat', 'app'],
          urgeAfterSeconds: 60,
          escalationMode: 'voice',
        }),
      }),
      env,
      ctx,
    );
    expect(cfgRes.status).toBe(200);

    // First scan sends free channels only (wechat + app), NOT voice
    const createRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '114.247.88.1',
          'user-agent': 'UrgeTester-1',
        },
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          note: '挡住出口准备离开',
          lat: 39.9087,
          lng: 116.3975,
        }),
      }),
      env,
      ctx,
    );
    expect(createRes.status).toBe(200);
    const { requestId } = await createRes.json<{ requestId: string }>();
    expect(sentPayloads).toHaveLength(2);
    expect(sentPayloads.some((p) => p.channel === undefined)).toBe(true); // default wechat
    expect(sentPayloads.some((p) => p.channel === 'app')).toBe(true);
    expect(sentPayloads.some((p) => p.channel === 'voice')).toBe(false);

    // Urge before 60s -> 425 URGE_TOO_EARLY
    vi.advanceTimersByTime(30 * 1000);
    const earlyUrge = await worker.fetch(
      new Request('https://car.litianc.cn/api/urge', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '114.247.88.1',
          'user-agent': 'UrgeTester-1',
        },
        body: JSON.stringify({ requestId, plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect(earlyUrge.status).toBe(425);
    const earlyJson = await earlyUrge.json<{ code: string; waitSeconds: number }>();
    expect(earlyJson.code).toBe('URGE_TOO_EARLY');

    // Advance past 60s -> 200 triggers free channels + PushPlus voice
    vi.advanceTimersByTime(31 * 1000);
    sentPayloads.length = 0;
    const urgeRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/urge', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '114.247.88.1',
          'user-agent': 'UrgeTester-1',
        },
        body: JSON.stringify({ requestId, plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect(urgeRes.status).toBe(200);
    const urgeJson = await urgeRes.json<{
      ok: boolean;
      paidEscalationTriggered: boolean;
      request: { urgedAt?: number };
    }>();
    expect(urgeJson.ok).toBe(true);
    expect(urgeJson.paidEscalationTriggered).toBe(true);
    expect(urgeJson.request.urgedAt).toBeTypeOf('number');
    expect(sentPayloads).toHaveLength(3);
    expect(sentPayloads.some((p) => p.channel === 'voice')).toBe(true);

    // Second urge on same request -> 429 ALREADY_URGED
    const dupUrge = await worker.fetch(
      new Request('https://car.litianc.cn/api/urge', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '114.247.88.1',
          'user-agent': 'UrgeTester-1',
        },
        body: JSON.stringify({ requestId, plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect(dupUrge.status).toBe(429);
    const dupJson = await dupUrge.json<{ code: string }>();
    expect(dupJson.code).toBe('ALREADY_URGED');

    // Already claimed request -> 409 ALREADY_HANDLED
    const createRes2 = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '114.247.88.2',
          'user-agent': 'UrgeTester-2',
        },
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          lat: 39.9087,
          lng: 116.3975,
        }),
      }),
      env,
      ctx,
    );
    const { requestId: req2Id } = await createRes2.json<{ requestId: string }>();
    const stored2 = (await env.MOVE_CAR_KV.get<MoveRequestRecord>(`req:${req2Id}`, 'json'))!;
    await worker.fetch(
      new Request('https://car.litianc.cn/api/owner/respond', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          requestId: req2Id,
          token: stored2.confirmToken,
          action: 'claim',
          claimedBy: '车主',
          eta: '马上到',
        }),
      }),
      env,
      ctx,
    );
    vi.advanceTimersByTime(65 * 1000);
    const claimedUrge = await worker.fetch(
      new Request('https://car.litianc.cn/api/urge', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '114.247.88.2',
          'user-agent': 'UrgeTester-2',
        },
        body: JSON.stringify({ requestId: req2Id, plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect(claimedUrge.status).toBe(409);

    // Exhaust remaining paid escalation quota (already used 1 out of MAX_DAILY_PAID_ESCALATIONS=8)
    for (let i = 2; i <= MAX_DAILY_PAID_ESCALATIONS + 1; i++) {
      const r = await worker.fetch(
        new Request('https://car.litianc.cn/api/notify', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'cf-connecting-ip': `114.247.99.${i}`,
            'user-agent': `QuotaBot-${i}`,
          },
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
      const { requestId: rid } = await r.json<{ requestId: string }>();
      vi.advanceTimersByTime(65 * 1000);
      sentPayloads.length = 0;
      const u = await worker.fetch(
        new Request('https://car.litianc.cn/api/urge', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'cf-connecting-ip': `114.247.99.${i}`,
            'user-agent': `QuotaBot-${i}`,
          },
          body: JSON.stringify({ requestId: rid, plateToken: env.DEFAULT_PLATE_TOKEN }),
        }),
        env,
        ctx,
      );
      expect(u.status).toBe(200);
      const uJson = await u.json<{ paidEscalationTriggered: boolean }>();
      if (i <= MAX_DAILY_PAID_ESCALATIONS) {
        expect(uJson.paidEscalationTriggered).toBe(true);
        expect(sentPayloads.some((p) => p.channel === 'voice')).toBe(true);
      } else {
        // 9th escalation gracefully degrades to free channels only
        expect(uJson.paidEscalationTriggered).toBe(false);
        expect(sentPayloads.some((p) => p.channel === 'voice')).toBe(false);
        expect(sentPayloads.some((p) => p.channel === 'app')).toBe(true);
      }
    }
  });

  it('10. Stage 3 fallback contact: unlocks owner phone 60s after 30s urge if still pending', async () => {
    const { env, kv } = createTestEnv({ FALLBACK_OWNER_CONTACT: '13501018888' });
    const ctx = createExecutionContext();

    // Stage 1 (t=0): Create request
    const createRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '114.247.55.1',
          'user-agent': 'FallbackFlowUA',
        },
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          note: '挡住通道',
          lat: 39.9087,
          lng: 116.3975,
        }),
      }),
      env,
      ctx,
    );
    expect(createRes.status).toBe(200);
    const { requestId } = await createRes.json<{ requestId: string }>();

    // Calling fallback-contact BEFORE urge -> 403 URGE_REQUIRED_FIRST
    const beforeUrgeRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/fallback-contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect(beforeUrgeRes.status).toBe(403);
    expect((await beforeUrgeRes.json<{ code: string }>()).code).toBe('URGE_REQUIRED_FIRST');

    // Stage 2 (t=31s): Trigger urge (phone wakeup)
    vi.advanceTimersByTime(31 * 1000);
    const urgeRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/urge', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect(urgeRes.status).toBe(200);
    const urgeData = await urgeRes.json<{
      urgedAt: number;
      request: { fallbackUnlockAt?: number };
    }>();
    expect(urgeData.request.fallbackUnlockAt).toBe(urgeData.urgedAt + 60_000);

    // Passive GET /api/status still NEVER returns the phone number
    const statusText = await (
      await worker.fetch(new Request(`https://car.litianc.cn/api/status/${requestId}`), env, ctx)
    ).text();
    expect(statusText).not.toContain('13501018888');

    // At t = 31s + 20s (40s remaining) -> 425 FALLBACK_TOO_EARLY
    vi.advanceTimersByTime(20 * 1000);
    const earlyFallback = await worker.fetch(
      new Request('https://car.litianc.cn/api/fallback-contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect(earlyFallback.status).toBe(425);
    const earlyFbJson = await earlyFallback.json<{ code: string; waitSeconds: number }>();
    expect(earlyFbJson.code).toBe('FALLBACK_TOO_EARLY');
    expect(earlyFbJson.waitSeconds).toBe(40);

    // At t = 31s + 61s (60s elapsed after urge, still pending) -> 200 unlocks contactPhone
    vi.advanceTimersByTime(41 * 1000);
    const unlockRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/fallback-contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect(unlockRes.status).toBe(200);
    const unlockJson = await unlockRes.json<{
      ok: boolean;
      contactPhone: string;
      unlockedAt: number;
    }>();
    expect(unlockJson.ok).toBe(true);
    expect(unlockJson.contactPhone).toBe('13501018888');

    // KV record tracks fallbackUnlockedAt for audit, while KV STILL never stores raw phone number
    const stored = (await env.MOVE_CAR_KV.get<MoveRequestRecord>(`req:${requestId}`, 'json'))!;
    expect(stored.fallbackUnlockedAt).toBe(unlockJson.unlockedAt);
    for (const v of kv.dumpAllValues()) {
      expect(v).not.toContain('13501018888');
    }

    // Once owner claims -> /api/fallback-contact immediately blocks with 409 ALREADY_HANDLED
    await worker.fetch(
      new Request('https://car.litianc.cn/api/owner/respond', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          requestId,
          token: stored.confirmToken,
          action: 'claim',
          claimedBy: '车主',
          eta: '马上到',
        }),
      }),
      env,
      ctx,
    );
    const afterClaimFallback = await worker.fetch(
      new Request('https://car.litianc.cn/api/fallback-contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect(afterClaimFallback.status).toBe(409);

    // Also test admin disabling fallbackPhoneEnabled blocks un-claimed requests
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
        body: JSON.stringify({ fallbackPhoneEnabled: false }),
      }),
      env,
      ctx,
    );

    const disabledFallback = await worker.fetch(
      new Request('https://car.litianc.cn/api/fallback-contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect(disabledFallback.status).toBe(403);
    expect((await disabledFallback.json<{ code: string }>()).code).toBe('FALLBACK_DISABLED');
  });

  it('11. Late-arriving location supplement (POST /api/location): attaches GPS to pending request, pushes map links, rejects cross-device spoof, and renders in /admin', async () => {
    const { env } = createTestEnv({ FEISHU_WEBHOOK_URL: '' });
    const ctx = createExecutionContext();

    const sentPayloads: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.body && typeof init.body === 'string') {
          sentPayloads.push(JSON.parse(init.body) as Record<string, unknown>);
        }
        return new Response(JSON.stringify({ code: 200, msg: 'ok' }), { status: 200 });
      }),
    );

    const sameDeviceHeaders = {
      'content-type': 'application/json',
      'cf-connecting-ip': '114.247.1.1',
      'user-agent': 'MobileScanUA/1.0',
    };

    // Create request without GPS coordinates (hasLocation: false)
    const createRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: sameDeviceHeaders,
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          note: '先通知，定位晚一秒获取到',
        }),
      }),
      env,
      ctx,
    );
    expect(createRes.status).toBe(200);
    const { requestId } = await createRes.json<{ requestId: string }>();

    const initialStored = (await env.MOVE_CAR_KV.get<MoveRequestRecord>(`req:${requestId}`, 'json'))!;
    expect(initialStored.hasLocation).toBe(false);
    expect(sentPayloads).toHaveLength(1);
    expect(String(sentPayloads[0]!.title)).not.toContain('📍带定位');

    // Cross-device spoof MUST be rejected with 403 DEVICE_MISMATCH
    const spoofRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/location', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '114.247.1.2',
          'user-agent': 'AttackerUA/1.0',
        },
        body: JSON.stringify({
          requestId,
          plateToken: env.DEFAULT_PLATE_TOKEN,
          lat: 39.9087,
          lng: 116.3975,
        }),
      }),
      env,
      ctx,
    );
    expect(spoofRes.status).toBe(403);
    expect((await spoofRes.json<{ code: string }>()).code).toBe('DEVICE_MISMATCH');

    // Same device late-attaches Beijing GPS -> 200 + free PushPlus supplement notification
    sentPayloads.length = 0;
    const attachRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/location', {
        method: 'POST',
        headers: sameDeviceHeaders,
        body: JSON.stringify({
          requestId,
          plateToken: env.DEFAULT_PLATE_TOKEN,
          lat: 39.9087,
          lng: 116.3975,
          accuracy: 18,
        }),
      }),
      env,
      ctx,
    );
    expect(attachRes.status).toBe(200);
    expect(await attachRes.json<{ ok: boolean; hasLocation: boolean }>()).toEqual({
      ok: true,
      hasLocation: true,
    });

    expect(sentPayloads).toHaveLength(1);
    expect(String(sentPayloads[0]!.title)).toContain('[📍位置补充]');
    expect(String(sentPayloads[0]!.title)).toContain('📍带定位');
    expect(String(sentPayloads[0]!.content)).toContain('api.map.baidu.com/marker');
    expect(String(sentPayloads[0]!.content)).toContain('uri.amap.com/marker');
    expect(sentPayloads.some((p) => p.channel === 'voice' || p.channel === 'sms')).toBe(false);

    const updatedStored = (await env.MOVE_CAR_KV.get<MoveRequestRecord>(`req:${requestId}`, 'json'))!;
    expect(updatedStored.hasLocation).toBe(true);
    expect(updatedStored.location?.gcjLat).toBeCloseTo(39.9101, 3);
    expect(updatedStored.location?.bdLat).toBeCloseTo(39.9164, 3);

    // Duplicate late-attach returns 200 idempotently without re-notifying
    sentPayloads.length = 0;
    const dupRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/location', {
        method: 'POST',
        headers: sameDeviceHeaders,
        body: JSON.stringify({
          requestId,
          plateToken: env.DEFAULT_PLATE_TOKEN,
          lat: 39.9087,
          lng: 116.3975,
        }),
      }),
      env,
      ctx,
    );
    expect(dupRes.status).toBe(200);
    expect(await dupRes.json<{ ok: boolean; alreadyAttached?: boolean }>()).toMatchObject({
      ok: true,
      alreadyAttached: true,
    });
    expect(sentPayloads).toHaveLength(0);

    // Verify /admin records table renders map links for the supplemented record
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
    const adminRes = await worker.fetch(
      new Request('https://car.litianc.cn/admin', { headers: { cookie: adminCookie } }),
      env,
      ctx,
    );
    expect(adminRes.status).toBe(200);
    const adminHtml = await adminRes.text();
    expect(adminHtml).toContain('现场位置');
    expect(adminHtml).toContain('api.map.baidu.com/marker');
    expect(adminHtml).toContain('uri.amap.com/marker');
  });

  it('12. Owner opt-in phone sharing on claim: immediately unlocks contactPhone without urge, revokes on complete, and never leaks in KV or /api/status', async () => {
    const { env, kv } = createTestEnv({ FALLBACK_OWNER_CONTACT: '13501018888' });
    const ctx = createExecutionContext();

    // Even when automatic Stage 3 timeout fallbackPhoneEnabled is false, owner explicit opt-in sharing still works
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
        body: JSON.stringify({ fallbackPhoneEnabled: false }),
      }),
      env,
      ctx,
    );

    const createRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '114.247.66.1',
          'user-agent': 'ShareOptInUA',
        },
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          lat: 39.9087,
          lng: 116.3975,
        }),
      }),
      env,
      ctx,
    );
    expect(createRes.status).toBe(200);
    const { requestId } = await createRes.json<{ requestId: string }>();
    const storedBefore = (await env.MOVE_CAR_KV.get<MoveRequestRecord>(`req:${requestId}`, 'json'))!;

    // /r/:id renders shareContactChk with masked contact (135****8888) and zero raw phone digits
    const confirmPage = await worker.fetch(
      new Request(`https://car.litianc.cn/r/${requestId}?t=${storedBefore.confirmToken}`),
      env,
      ctx,
    );
    expect(confirmPage.status).toBe(200);
    const confirmHtml = await confirmPage.text();
    expect(confirmHtml).toContain('shareContactChk');
    expect(confirmHtml).toContain('135****8888');
    expect(confirmHtml).not.toContain('13501018888');

    // Owner claims at t=0 (NO urge) with shareContact: true
    const claimRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/owner/respond', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          requestId,
          token: storedBefore.confirmToken,
          action: 'claim',
          claimedBy: '车主',
          eta: '约 3 分钟',
          ownerReply: '马上下楼，急事可先电话联系',
          shareContact: true,
        }),
      }),
      env,
      ctx,
    );
    expect(claimRes.status).toBe(200);
    const claimJson = await claimRes.json<{
      ok: boolean;
      message: string;
      request: { status: string; contactShared?: boolean };
    }>();
    expect(claimJson.request.status).toBe('claimed');
    expect(claimJson.request.contactShared).toBe(true);
    expect(claimJson.message).toContain('默认联系电话');

    // Passive GET /api/status returns boolean contactShared: true and NEVER raw digits
    const statusRes = await worker.fetch(
      new Request(`https://car.litianc.cn/api/status/${requestId}`),
      env,
      ctx,
    );
    const statusText = await statusRes.text();
    expect(statusText).toContain('"contactShared":true');
    expect(statusText).not.toContain('13501018888');

    // POST /api/fallback-contact immediately returns 200 at t=0 without needing urge
    const fbRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/fallback-contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect(fbRes.status).toBe(200);
    const fbJson = await fbRes.json<{
      ok: boolean;
      contactPhone: string;
      sharedByOwner: boolean;
    }>();
    expect(fbJson.ok).toBe(true);
    expect(fbJson.contactPhone).toBe('13501018888');
    expect(fbJson.sharedByOwner).toBe(true);

    // KV STILL never stores raw phone digits
    for (const v of kv.dumpAllValues()) {
      expect(v).not.toContain('13501018888');
    }

    // Completing the request automatically revokes contactShared and locks /api/fallback-contact
    const completeRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/owner/respond', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          requestId,
          token: storedBefore.confirmToken,
          action: 'complete',
        }),
      }),
      env,
      ctx,
    );
    expect(completeRes.status).toBe(200);
    const completeJson = await completeRes.json<{ request: { contactShared?: boolean } }>();
    expect(completeJson.request.contactShared).toBeUndefined();

    const afterCompleteFb = await worker.fetch(
      new Request('https://car.litianc.cn/api/fallback-contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect(afterCompleteFb.status).toBe(403);
  });

  it('13. Owner custom temporary phone on claim: serves custom number instead of default secret, validates format, switches back to default when cleared, and wipes from KV on complete', async () => {
    const { env, kv } = createTestEnv({ FALLBACK_OWNER_CONTACT: '13501018888' });
    const ctx = createExecutionContext();

    const createRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/notify', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '114.247.77.1',
          'user-agent': 'CustomPhoneUA',
        },
        body: JSON.stringify({
          plateToken: env.DEFAULT_PLATE_TOKEN,
          scenario: 'blocked',
          lat: 39.9087,
          lng: 116.3975,
        }),
      }),
      env,
      ctx,
    );
    expect(createRes.status).toBe(200);
    const { requestId } = await createRes.json<{ requestId: string }>();
    const stored = (await env.MOVE_CAR_KV.get<MoveRequestRecord>(`req:${requestId}`, 'json'))!;

    const confirmHtml = await (
      await worker.fetch(
        new Request(`https://car.litianc.cn/r/${requestId}?t=${stored.confirmToken}`),
        env,
        ctx,
      )
    ).text();
    expect(confirmHtml).toContain('customContactInput');
    expect(confirmHtml).toContain('135****8888');
    expect(confirmHtml).not.toContain('13501018888');

    // Invalid phone format -> 400
    const badCustomRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/owner/respond', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          requestId,
          token: stored.confirmToken,
          action: 'claim',
          claimedBy: '家人',
          eta: '马上到',
          shareContact: true,
          shareContactPhone: 'invalid-phone',
        }),
      }),
      env,
      ctx,
    );
    expect(badCustomRes.status).toBe(400);

    // Valid custom temporary phone overrides default secret while keeping default secret absent from KV
    const claimCustomRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/owner/respond', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          requestId,
          token: stored.confirmToken,
          action: 'claim',
          claimedBy: '家人',
          eta: '约 3 分钟',
          shareContact: true,
          shareContactPhone: '13800009999',
        }),
      }),
      env,
      ctx,
    );
    expect(claimCustomRes.status).toBe(200);
    const claimCustomJson = await claimCustomRes.json<{
      message: string;
      request: { contactShared?: boolean };
    }>();
    expect(claimCustomJson.request.contactShared).toBe(true);
    expect(claimCustomJson.message).toContain('临时联系电话');

    // /api/status still returns boolean only, NEVER raw digits
    const statusText = await (
      await worker.fetch(new Request(`https://car.litianc.cn/api/status/${requestId}`), env, ctx)
    ).text();
    expect(statusText).toContain('"contactShared":true');
    expect(statusText).not.toContain('13800009999');
    expect(statusText).not.toContain('13501018888');

    // /api/fallback-contact returns the custom temporary number
    const fbCustomRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/fallback-contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect(fbCustomRes.status).toBe(200);
    expect(await fbCustomRes.json<{ contactPhone: string; sharedByOwner: boolean }>()).toMatchObject({
      contactPhone: '13800009999',
      sharedByOwner: true,
    });

    // Clearing custom phone reverts to default FALLBACK_OWNER_CONTACT and removes override from KV
    await worker.fetch(
      new Request('https://car.litianc.cn/api/owner/respond', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          requestId,
          token: stored.confirmToken,
          action: 'claim',
          claimedBy: '车主',
          eta: '约 3 分钟',
          shareContact: true,
          shareContactPhone: '',
        }),
      }),
      env,
      ctx,
    );
    for (const v of kv.dumpAllValues()) {
      expect(v).not.toContain('13800009999');
      expect(v).not.toContain('13501018888');
    }
    const fbDefaultRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/fallback-contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, plateToken: env.DEFAULT_PLATE_TOKEN }),
      }),
      env,
      ctx,
    );
    expect((await fbDefaultRes.json<{ contactPhone: string }>()).contactPhone).toBe('13501018888');

    // Custom phone is also wiped cleanly from KV upon completion
    await worker.fetch(
      new Request('https://car.litianc.cn/api/owner/respond', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          requestId,
          token: stored.confirmToken,
          action: 'claim',
          shareContact: true,
          shareContactPhone: '13900007777',
        }),
      }),
      env,
      ctx,
    );
    await worker.fetch(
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
    for (const v of kv.dumpAllValues()) {
      expect(v).not.toContain('13900007777');
      expect(v).not.toContain('13501018888');
    }
  });
});
