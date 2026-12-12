import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FB_PENDING_IDS_KEY,
  FB_PUBLIC_BOARD_KEY,
  FB_SIGNING_SECRET_KEY,
  FEEDBACK_DEVICE_DAILY_LIMIT,
  FEEDBACK_GLOBAL_DAILY_LIMIT,
  FEEDBACK_ITEM_TTL_SECONDS,
  FEEDBACK_RATE_LIMIT_TTL_SECONDS,
  getPublicEvolutionBoardPayload,
  toPublicEvolutionBoard,
} from '../src/feedback';
import worker from '../src/index';
import type { FeedbackSubmission, PublicEvolutionBoard, StoredEvolutionBoard } from '../src/types';
import {
  type EvolutionBootstrapPayload,
  renderEvolutionPage,
  serializeInlineJson,
} from '../src/views/evolution';
import { createExecutionContext, createTestEnv } from './helpers';

async function getFormTicket(
  env: ReturnType<typeof createTestEnv>['env'],
  ctx: ExecutionContext,
): Promise<string> {
  const res = await worker.fetch(new Request('https://car.litianc.cn/api/feedback/public'), env, ctx);
  expect(res.status).toBe(200);
  const data = await res.json<{ ok: boolean; enabled: boolean; formTicket: string | null }>();
  expect(data.ok).toBe(true);
  expect(data.enabled).toBe(true);
  expect(typeof data.formTicket).toBe('string');
  return data.formTicket!;
}

describe('Step B 公开反馈后端、FEEDBACK_KV 物理隔离与进化看板同步测试', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-12T10:00:00Z'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('1. 物理隔离与优雅降级：FEEDBACK_KV 未绑定时公开读降级关闭，写与同步接口 Fail-Closed 503，MOVE_CAR_KV 全程零读写', async () => {
    const { env, kv } = createTestEnv({ FEEDBACK_KV: undefined });
    const ctx = createExecutionContext();

    kv.resetCounts();
    const pubRes = await worker.fetch(new Request('https://car.litianc.cn/api/feedback/public'), env, ctx);
    expect(pubRes.status).toBe(200);
    const pubJson = await pubRes.json<PublicEvolutionBoard & { ok: boolean }>();
    expect(pubJson).toEqual({
      ok: true,
      enabled: false,
      pendingCount: 0,
      lastTriagedAt: null,
      formTicket: null,
      items: [],
    });

    const postRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://car.litianc.cn' },
        body: JSON.stringify({
          category: 'feature',
          title: '测试未绑定降级',
          detail: '这里是一段超过十个字的正常测试描述信息',
        }),
      }),
      env,
      ctx,
    );
    expect(postRes.status).toBe(503);

    const pendingRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/evolution/pending', {
        headers: { authorization: `Bearer ${env.EVOLUTION_API_TOKEN}` },
      }),
      env,
      ctx,
    );
    expect(pendingRes.status).toBe(503);

    const syncRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/evolution/sync', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${env.EVOLUTION_API_TOKEN}`,
        },
        body: JSON.stringify({ updates: [], upsertPlans: [] }),
      }),
      env,
      ctx,
    );
    expect(syncRes.status).toBe(503);

    expect(kv.readCount).toBe(0);
    expect(kv.writeCount).toBe(0);
  });

  it('2. POST /api/feedback 请求边界防护：CSRF 403、非 JSON 415、>8KB 流式 413、蜜罐零写入静默拒绝', async () => {
    const { env, kv, feedbackKv } = createTestEnv();
    const ctx = createExecutionContext();

    // Cross-origin -> 403
    const evilOrigin = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://evil.example.com' },
        body: JSON.stringify({ title: 'bad', detail: 'bad detail string' }),
      }),
      env,
      ctx,
    );
    expect(evilOrigin.status).toBe(403);

    // Null origin -> 403
    const nullOrigin = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'null' },
        body: JSON.stringify({ title: 'bad', detail: 'bad detail string' }),
      }),
      env,
      ctx,
    );
    expect(nullOrigin.status).toBe(403);

    // Sec-Fetch-Site: cross-site -> 403
    const crossSite = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
        body: JSON.stringify({ title: 'bad', detail: 'bad detail string' }),
      }),
      env,
      ctx,
    );
    expect(crossSite.status).toBe(403);

    // Non-JSON Content-Type -> 415
    const formRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://car.litianc.cn' },
        body: 'title=abc',
      }),
      env,
      ctx,
    );
    expect(formRes.status).toBe(415);

    // > 8 KB streaming payload -> 413
    const bigDetail = 'A'.repeat(10 * 1024);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ detail: bigDetail })));
        controller.close();
      },
    });
    const tooLarge = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://car.litianc.cn' },
        body: stream,
        duplex: 'half',
      } as RequestInit),
      env,
      ctx,
    );
    expect(tooLarge.status).toBe(413);

    // Honeypot non-empty -> 200 silent discard with 0 writes to FEEDBACK_KV
    feedbackKv.resetCounts();
    const honeypotRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://car.litianc.cn' },
        body: JSON.stringify({
          category: 'feature',
          title: 'spam bot title',
          detail: 'spam bot detail content that should be discarded',
          website: 'https://spam-seo.example',
        }),
      }),
      env,
      ctx,
    );
    expect(honeypotRes.status).toBe(200);
    const honeypotJson = await honeypotRes.json<{ ok: boolean; feedbackId: string; pendingCount: number }>();
    expect(honeypotJson).toEqual({ ok: true, feedbackId: 'fb_received', pendingCount: 0 });
    expect(feedbackKv.writeCount).toBe(0);
    expect(kv.readCount).toBe(0);
    expect(kv.writeCount).toBe(0);
  });

  it('3. HMAC 停留票据校验（<3s 返回 425、篡改/过期返回 400）、字段校验与 11 位手机号自动脱敏', async () => {
    const { env, kv, feedbackKv } = createTestEnv();
    const ctx = createExecutionContext();

    // Missing/invalid ticket on fresh KV makes 0 writes
    feedbackKv.resetCounts();
    const badTicketRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://car.litianc.cn' },
        body: JSON.stringify({
          category: 'ux',
          title: '正常标题测试',
          detail: '这里是一段合法的反馈详情文本。',
          formTicket: '1700000000000.noncestr.fakesig1234567890',
        }),
      }),
      env,
      ctx,
    );
    expect(badTicketRes.status).toBe(400);
    expect(feedbackKv.writeCount).toBe(0);

    // Issue real ticket, then submit within 1s -> 425
    const ticket = await getFormTicket(env, ctx);
    vi.advanceTimersByTime(1_000);
    const fastRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://car.litianc.cn' },
        body: JSON.stringify({
          category: 'ux',
          pageContext: 'demo',
          title: '快速提交拦截测试',
          detail: '这里是一段超过十个字符的反馈说明。',
          formTicket: ticket,
        }),
      }),
      env,
      ctx,
    );
    expect(fastRes.status).toBe(425);
    const fastJson = await fastRes.json<{ code: string; waitSeconds: number }>();
    expect(fastJson.code).toBe('FORM_TOO_FAST');
    expect(fastJson.waitSeconds).toBe(2);

    // Wait >= 3s -> check tampered ticket still returns 400
    vi.advanceTimersByTime(2_500);
    const tampered = `${ticket.slice(0, -3)}zzz`;
    const tamperedRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://car.litianc.cn' },
        body: JSON.stringify({
          category: 'ux',
          title: '篡改票据测试',
          detail: '这里是一段超过十个字符的反馈说明。',
          formTicket: tampered,
        }),
      }),
      env,
      ctx,
    );
    expect(tamperedRes.status).toBe(400);

    // Invalid title length -> 400
    const shortTitleRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://car.litianc.cn' },
        body: JSON.stringify({
          category: 'bug',
          title: '短',
          detail: '这里是一段超过十个字符的反馈说明。',
          formTicket: ticket,
        }),
      }),
      env,
      ctx,
    );
    expect(shortTitleRes.status).toBe(400);

    // Valid submit with 11-digit phone number + control chars + Unicode bidi -> stored sanitized & masked
    const okRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://car.litianc.cn',
          'cf-connecting-ip': '203.0.113.10',
          'user-agent': 'TestBrowser/1.0',
        },
        body: JSON.stringify({
          category: 'bug',
          pageContext: 'scan_flow',
          title: '联系我13800138000核实问题\u202E',
          detail: '在地下车库打开时页面卡顿\u0000，我的电话 13912345678 请勿公开。',
          nickname: '测试车主13688889999',
          formTicket: ticket,
        }),
      }),
      env,
      ctx,
    );
    expect(okRes.status).toBe(200);
    const okJson = await okRes.json<{ ok: boolean; feedbackId: string; pendingCount: number }>();
    expect(okJson.ok).toBe(true);
    expect(okJson.feedbackId.startsWith('fb_')).toBe(true);
    expect(okJson.pendingCount).toBe(1);

    const rawEntry = feedbackKv.inspectRawEntry(`fb:item:${okJson.feedbackId}`);
    expect(rawEntry?.ttlSeconds).toBe(FEEDBACK_ITEM_TTL_SECONDS);
    const stored = JSON.parse(rawEntry!.value) as FeedbackSubmission;
    expect(stored.title).toBe('联系我138****8000核实问题');
    expect(stored.detail).toContain('139****5678');
    expect(stored.detail).not.toContain('13912345678');
    expect(stored.detail).not.toContain('\u0000');
    expect(stored.title).not.toContain('\u202E');
    expect(stored.nickname).toBe('测试车主136****9999');
    expect(stored.deviceHash).toMatch(/^[a-f0-9]{24}$/);

    // Public board NEVER exposes unreviewed feedback title/detail or deviceHash
    const pubText = await (
      await worker.fetch(new Request('https://car.litianc.cn/api/feedback/public'), env, ctx)
    ).text();
    expect(pubText).not.toContain('地下车库打开时页面卡顿');
    expect(pubText).not.toContain(stored.deviceHash);
    expect(pubText).not.toContain('139****5678');

    // Expired ticket (> 2 hours) -> 400
    vi.advanceTimersByTime(2 * 60 * 60 * 1000 + 1000);
    const expiredRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://car.litianc.cn' },
        body: JSON.stringify({
          category: 'ux',
          title: '过期票据测试标题',
          detail: '这是一段超过十个字符的过期票据测试文本。',
          formTicket: ticket,
        }),
      }),
      env,
      ctx,
    );
    expect(expiredRes.status).toBe(400);

    expect(kv.readCount).toBe(0);
    expect(kv.writeCount).toBe(0);
  });

  it('4. 限流熔断契约：单设备 60s 冷却、单设备 5 条/日上限、全站 100 条/日硬熔断', async () => {
    const { env, feedbackKv } = createTestEnv();
    const ctx = createExecutionContext();

    const submitAs = async (ip: string, idx: number): Promise<Response> => {
      const ticket = await getFormTicket(env, ctx);
      vi.advanceTimersByTime(3_500);
      return worker.fetch(
        new Request('https://car.litianc.cn/api/feedback', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'https://car.litianc.cn',
            'cf-connecting-ip': ip,
            'user-agent': 'RateLimitTest/1.0',
          },
          body: JSON.stringify({
            category: 'feature',
            title: `限流测试标题第 ${idx} 条`,
            detail: `这是第 ${idx} 条用于验证限流冷却与每日上限的合法详情文本。`,
            formTicket: ticket,
          }),
        }),
        env,
        ctx,
      );
    };

    const first = await submitAs('198.51.100.1', 1);
    expect(first.status).toBe(200);

    // Within 60s -> 429 DEVICE_COOLDOWN
    const secondTooFast = await submitAs('198.51.100.1', 2);
    expect(secondTooFast.status).toBe(429);
    const secondJson = await secondTooFast.json<{ code: string; retryAfter: number }>();
    expect(secondJson.code).toBe('DEVICE_COOLDOWN');
    expect(secondJson.retryAfter).toBeGreaterThan(0);
    expect(Number(secondTooFast.headers.get('retry-after'))).toBeGreaterThan(0);

    // Exhaust remaining 4 daily device submissions (total 5)
    for (let i = 2; i <= FEEDBACK_DEVICE_DAILY_LIMIT; i++) {
      vi.advanceTimersByTime(61_000);
      const res = await submitAs('198.51.100.1', i);
      expect(res.status).toBe(200);
    }

    // 6th submission from same device after cooldown -> 429 DEVICE_DAILY_LIMIT
    vi.advanceTimersByTime(61_000);
    const sixth = await submitAs('198.51.100.1', 6);
    expect(sixth.status).toBe(429);
    const sixthJson = await sixth.json<{ code: string }>();
    expect(sixthJson.code).toBe('DEVICE_DAILY_LIMIT');

    // Verify 48h TTL on rate limit keys
    const rlEntries = Array.from({ length: 1 }, () => feedbackKv.inspectRawEntry('fb:rl:global:2026-12-12'));
    expect(rlEntries[0]?.ttlSeconds).toBe(FEEDBACK_RATE_LIMIT_TTL_SECONDS);

    // Simulate global counter hitting 100/day -> another IP gets 429 GLOBAL_DAILY_LIMIT
    await feedbackKv.put('fb:rl:global:2026-12-12', String(FEEDBACK_GLOBAL_DAILY_LIMIT), {
      expirationTtl: FEEDBACK_RATE_LIMIT_TTL_SECONDS,
    });
    const globalBlocked = await submitAs('198.51.100.99', 99);
    expect(globalBlocked.status).toBe(429);
    const globalJson = await globalBlocked.json<{ code: string }>();
    expect(globalJson.code).toBe('GLOBAL_DAILY_LIMIT');
  });

  it('5. 进化接口鉴权边界：缺失密钥 Fail-Closed 503、无凭证 401、EVOLUTION_API_TOKEN 越权访问 /api/admin/* 被拒、Cookie+CSRF 双重校验', async () => {
    const ctx = createExecutionContext();

    // Missing both EVOLUTION_API_TOKEN & ADMIN_PASSWORD -> Fail-Closed 503
    const { env: noAuthEnv } = createTestEnv({ EVOLUTION_API_TOKEN: ' ', ADMIN_PASSWORD: ' ' });
    const unconfPending = await worker.fetch(
      new Request('https://car.litianc.cn/api/evolution/pending'),
      noAuthEnv,
      ctx,
    );
    expect(unconfPending.status).toBe(503);

    const { env, kv } = createTestEnv();

    // Unauthenticated -> 401
    const unauthPending = await worker.fetch(
      new Request('https://car.litianc.cn/api/evolution/pending'),
      env,
      ctx,
    );
    expect(unauthPending.status).toBe(401);

    // Wrong Bearer -> 401
    const wrongBearer = await worker.fetch(
      new Request('https://car.litianc.cn/api/evolution/pending', {
        headers: { authorization: 'Bearer wrong-token' },
      }),
      env,
      ctx,
    );
    expect(wrongBearer.status).toBe(401);

    // Valid Bearer token works on /api/evolution/pending
    const okBearerPending = await worker.fetch(
      new Request('https://car.litianc.cn/api/evolution/pending', {
        headers: { authorization: `Bearer ${env.EVOLUTION_API_TOKEN}` },
      }),
      env,
      ctx,
    );
    expect(okBearerPending.status).toBe(200);

    // Valid EVOLUTION_API_TOKEN MUST NOT grant access to /api/admin/*
    const escalateAdminRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/admin/rotate-token', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.EVOLUTION_API_TOKEN}`,
          origin: 'https://car.litianc.cn',
        },
      }),
      env,
      ctx,
    );
    expect(escalateAdminRes.status).toBe(401);

    // Valid Admin Session Cookie works on /api/evolution/* when same-origin, blocked on cross-origin POST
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
    const cookie = loginRes.headers.get('set-cookie')!.split(';')[0]!;

    const cookiePending = await worker.fetch(
      new Request('https://car.litianc.cn/api/evolution/pending', {
        headers: { cookie },
      }),
      env,
      ctx,
    );
    expect(cookiePending.status).toBe(200);

    const crossSiteCookieSync = await worker.fetch(
      new Request('https://car.litianc.cn/api/evolution/sync', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
          origin: 'https://evil-attacker.example',
        },
        body: JSON.stringify({ updates: [], upsertPlans: [] }),
      }),
      env,
      ctx,
    );
    expect(crossSiteCookieSync.status).toBe(403);

    // Ensure kv.readCount was only from admin login/rotate check, NOT from evolution calls
    kv.resetCounts();
    const sameOriginCookieSync = await worker.fetch(
      new Request('https://car.litianc.cn/api/evolution/sync', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
          origin: 'https://car.litianc.cn',
        },
        body: JSON.stringify({ updates: [], upsertPlans: [] }),
      }),
      env,
      ctx,
    );
    expect(sameOriginCookieSync.status).toBe(200);
    expect(kv.readCount).toBe(0);
    expect(kv.writeCount).toBe(0);
  });

  it('6. /api/evolution/sync 严格清洗、外链白名单拦截、看板聚合与 removePlanIds 撤下契约', async () => {
    const { env, kv, feedbackKv } = createTestEnv();
    const ctx = createExecutionContext();

    // Seed two pending submissions
    const submitFeedback = async (ip: string, title: string, detail: string): Promise<string> => {
      const ticket = await getFormTicket(env, ctx);
      vi.advanceTimersByTime(3_500);
      const res = await worker.fetch(
        new Request('https://car.litianc.cn/api/feedback', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'https://car.litianc.cn',
            'cf-connecting-ip': ip,
            'user-agent': 'VisitorUA/1.0',
          },
          body: JSON.stringify({
            category: 'ux',
            pageContext: 'plate',
            title,
            detail,
            formTicket: ticket,
          }),
        }),
        env,
        ctx,
      );
      expect(res.status).toBe(200);
      const json = await res.json<{ feedbackId: string }>();
      return json.feedbackId;
    };

    const fb1 = await submitFeedback(
      '198.51.100.21',
      '未审核原始标题-不得公开A',
      '这是一条尚未分拣处理的原始详情文本A，包含敏感关键词提示。',
    );
    const fb2 = await submitFeedback(
      '198.51.100.22',
      '未审核原始标题-垃圾广告B',
      '请访问钓鱼链接或联系某微信号查看优惠详情。',
    );

    kv.resetCounts();

    // Pending endpoint exposes raw pending items to authorized triage worker
    const pendingRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/evolution/pending', {
        headers: { authorization: `Bearer ${env.EVOLUTION_API_TOKEN}` },
      }),
      env,
      ctx,
    );
    expect(pendingRes.status).toBe(200);
    const pendingJson = await pendingRes.json<{
      ok: boolean;
      pending: FeedbackSubmission[];
      board: StoredEvolutionBoard;
    }>();
    expect(pendingJson.pending.map((p) => p.id)).toEqual([fb1, fb2]);

    // Sync rejects non-JSON (415) & oversized body (413)
    const syncNonJson = await worker.fetch(
      new Request('https://car.litianc.cn/api/evolution/sync', {
        method: 'POST',
        headers: {
          'content-type': 'text/plain',
          authorization: `Bearer ${env.EVOLUTION_API_TOKEN}`,
        },
        body: 'bad',
      }),
      env,
      ctx,
    );
    expect(syncNonJson.status).toBe(415);

    const syncBig = await worker.fetch(
      new Request('https://car.litianc.cn/api/evolution/sync', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${env.EVOLUTION_API_TOKEN}`,
        },
        body: JSON.stringify({ junk: 'x'.repeat(10 * 1024) }),
      }),
      env,
      ctx,
    );
    expect(syncBig.status).toBe(413);

    // Sync rejects unsafe publicTitle / publicSummary / issueUrl / prUrl with 400 and 0 writes
    const badSyncPayloads = [
      {
        upsertPlans: [
          {
            id: 'plan_bad_url',
            category: 'ux',
            publicTitle: '访问 https://phish.example 查看',
            publicSummary: '合法摘要',
            status: 'planned',
            tier: 'auto',
            mergedCount: 1,
          },
        ],
      },
      {
        upsertPlans: [
          {
            id: 'plan_bad_html',
            category: 'ux',
            publicTitle: '合法标题',
            publicSummary: '含标签 <img src=x onerror=alert(1)> 摘要',
            status: 'planned',
            tier: 'auto',
            mergedCount: 1,
          },
        ],
      },
      {
        upsertPlans: [
          {
            id: 'plan_bad_md',
            category: 'ux',
            publicTitle: '合法标题',
            publicSummary: '点击 [这里](https://evil.example) 领取',
            status: 'planned',
            tier: 'auto',
            mergedCount: 1,
          },
        ],
      },
      {
        upsertPlans: [
          {
            id: 'plan_bad_issue',
            category: 'ux',
            publicTitle: '合法标题',
            publicSummary: '合法摘要',
            status: 'planned',
            tier: 'auto',
            mergedCount: 1,
            issueUrl: 'https://github.com/evil-org/other-repo/issues/99',
          },
        ],
      },
    ];

    for (const payload of badSyncPayloads) {
      feedbackKv.resetCounts();
      const badRes = await worker.fetch(
        new Request('https://car.litianc.cn/api/evolution/sync', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${env.EVOLUTION_API_TOKEN}`,
          },
          body: JSON.stringify(payload),
        }),
        env,
        ctx,
      );
      expect(badRes.status).toBe(400);
      expect(feedbackKv.writeCount).toBe(0);
    }

    // Valid sync: triage fb1 into plan_plate_contrast, reject fb2, add a second shipped plan
    const validSyncRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/evolution/sync', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${env.EVOLUTION_API_TOKEN}`,
        },
        body: JSON.stringify({
          updates: [
            { feedbackId: fb1, status: 'triaged', planId: 'plan_plate_contrast' },
            { feedbackId: fb2, status: 'rejected', triageReason: '垃圾广告' },
          ],
          upsertPlans: [
            {
              id: 'plan_plate_contrast',
              category: 'ux',
              publicTitle: '优化打印码牌卡片预览对比度 (< 25 KB 零影响)',
              publicSummary: '在码牌预览区增加深浅背景对比度提示与打印裁切辅助说明',
              status: 'planned',
              tier: 'auto',
              mergedCount: 1,
              issueNumber: 12,
              issueUrl: 'https://github.com/litianc/parking-plate-miniapp/issues/12',
            },
            {
              id: 'plan_shipped_demo',
              category: 'feature',
              publicTitle: '新增双端沙盒演示页面',
              publicSummary: '支持 0 秒通知与 30 秒语音叫醒交互演示',
              status: 'shipped',
              tier: 'human-review',
              mergedCount: 2,
              issueNumber: 8,
              issueUrl: 'https://github.com/litianc/parking-plate-miniapp/issues/8',
              prNumber: 9,
              prUrl: 'https://github.com/litianc/parking-plate-miniapp/pull/9',
            },
          ],
        }),
      }),
      env,
      ctx,
    );
    expect(validSyncRes.status).toBe(200);
    const syncJson = await validSyncRes.json<{ ok: boolean; pendingCount: number; boardCount: number }>();
    expect(syncJson.ok).toBe(true);
    expect(syncJson.pendingCount).toBe(0);
    expect(syncJson.boardCount).toBe(2);

    // Public board reflects structured plans and NEVER leaks raw feedback text or triageReason
    const publicRes = await worker.fetch(new Request('https://car.litianc.cn/api/feedback/public'), env, ctx);
    expect(publicRes.status).toBe(200);
    const publicText = await publicRes.text();
    expect(publicText).toContain('优化打印码牌卡片预览对比度');
    expect(publicText).toContain('新增双端沙盒演示页面');
    expect(publicText).not.toContain('未审核原始标题-不得公开A');
    expect(publicText).not.toContain('未审核原始标题-垃圾广告B');
    expect(publicText).not.toContain('垃圾广告');

    // Kill-switch removePlanIds removes target plan cleanly
    const removeRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/evolution/sync', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${env.EVOLUTION_API_TOKEN}`,
        },
        body: JSON.stringify({
          removePlanIds: ['plan_plate_contrast'],
        }),
      }),
      env,
      ctx,
    );
    expect(removeRes.status).toBe(200);
    const afterRemove = await (
      await worker.fetch(new Request('https://car.litianc.cn/api/feedback/public'), env, ctx)
    ).json<PublicEvolutionBoard>();
    expect(afterRemove.items.map((i) => i.id)).toEqual(['plan_shipped_demo']);

    // Direct DTO helper strips unexpected internal properties
    const dto = toPublicEvolutionBoard(
      {
        lastTriagedAt: 1797000000000,
        items: [
          {
            id: 'plan_1',
            category: 'copy',
            publicTitle: '文案微调',
            publicSummary: '优化说明文字可读性',
            status: 'planned',
            tier: 'auto',
            mergedCount: 1,
            createdAt: 1000,
            updatedAt: 2000,
            // @ts-expect-error verify runtime allowlist strips unexpected properties
            deviceHash: 'secret-device-hash',
            triageReason: 'internal-note',
          },
        ],
      },
      { enabled: true, pendingCount: 0, formTicket: 't.n.s' },
    );
    expect('deviceHash' in (dto.items[0] as unknown as Record<string, unknown>)).toBe(false);
    expect('triageReason' in (dto.items[0] as unknown as Record<string, unknown>)).toBe(false);

    expect(kv.readCount).toBe(0);
    expect(kv.writeCount).toBe(0);
  });

  it('7. getPublicEvolutionBoardPayload 并发读取 fb:pending_ids:v1 / fb:public_board:v1 / fb:signing_secret:v1', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const requestedKeys: string[] = [];

    const kvData: Record<string, unknown> = {
      [FB_PENDING_IDS_KEY]: ['fb_parallel_1', 'fb_parallel_2'],
      [FB_PUBLIC_BOARD_KEY]: {
        lastTriagedAt: 1797000000000,
        items: [
          {
            id: 'plan_parallel_1',
            category: 'ux',
            publicTitle: '并发读取验证项',
            publicSummary: '验证三键同时发起 KV 读取以减少跨境往返延迟',
            status: 'planned',
            tier: 'auto',
            mergedCount: 2,
            createdAt: 1796990000000,
            updatedAt: 1797000000000,
          },
        ],
      },
      [FB_SIGNING_SECRET_KEY]: 'parallel-test-signing-secret-2026',
    };

    const spyKv = {
      async get(key: string): Promise<unknown> {
        requestedKeys.push(key);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await Promise.resolve();
        await Promise.resolve();
        inFlight -= 1;
        return kvData[key] ?? null;
      },
    } as unknown as KVNamespace;

    const payload = await getPublicEvolutionBoardPayload(spyKv, 1797001000000);
    expect(maxInFlight).toBe(3);
    expect(new Set(requestedKeys)).toEqual(
      new Set([FB_PENDING_IDS_KEY, FB_PUBLIC_BOARD_KEY, FB_SIGNING_SECRET_KEY]),
    );
    expect(payload.enabled).toBe(true);
    expect(payload.pendingCount).toBe(2);
    expect(payload.lastTriagedAt).toBe(1797000000000);
    expect(payload.items).toHaveLength(1);
    expect(payload.items[0]?.id).toBe('plan_parallel_1');
    expect(typeof payload.formTicket).toBe('string');
    expect(payload.formTicket?.startsWith('1797001000000.')).toBe(true);
  });

  it('8. GET /evolution SSR 首屏注入：一次请求直出看板与 formTicket、严禁泄露未审核原文、支持未绑定降级', async () => {
    const { env, kv, feedbackKv } = createTestEnv();
    const ctx = createExecutionContext();

    // Sync a public plan item first
    const syncRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/evolution/sync', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${env.EVOLUTION_API_TOKEN}`,
        },
        body: JSON.stringify({
          upsertPlans: [
            {
              id: 'plan_ssr_1',
              category: 'ux',
              publicTitle: 'SSR 零二次请求首屏直出',
              publicSummary: '首屏直接内嵌白名单看板与安全票据，消除二次跨境请求延迟',
              status: 'planned',
              tier: 'auto',
              mergedCount: 3,
              issueNumber: 25,
              issueUrl: 'https://github.com/litianc/parking-plate-miniapp/issues/25',
            },
          ],
        }),
      }),
      env,
      ctx,
    );
    expect(syncRes.status).toBe(200);

    // Seed one unreviewed pending feedback submission
    const initialTicket = await getFormTicket(env, ctx);
    vi.advanceTimersByTime(3_500);
    const rawSecretTitle = '未审核原始标题-SSR不得泄露';
    const rawSecretDetail = '这是一条未分拣原文，绝对不能出现在 SSR HTML 中。';
    const submitPendingRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://car.litianc.cn',
          'cf-connecting-ip': '203.0.113.55',
          'user-agent': 'SsrTestUA/1.0',
        },
        body: JSON.stringify({
          category: 'feature',
          pageContext: 'landing',
          title: rawSecretTitle,
          detail: rawSecretDetail,
          formTicket: initialTicket,
        }),
      }),
      env,
      ctx,
    );
    expect(submitPendingRes.status).toBe(200);
    const { feedbackId } = await submitPendingRes.json<{ feedbackId: string }>();
    const rawStored = JSON.parse(
      feedbackKv.inspectRawEntry(`fb:item:${feedbackId}`)!.value,
    ) as FeedbackSubmission;

    // GET /evolution returns 200, no-store, 0 MOVE_CAR_KV ops, and hydrated #evolution-bootstrap
    kv.resetCounts();
    const evoRes = await worker.fetch(new Request('https://car.litianc.cn/evolution'), env, ctx);
    expect(evoRes.status).toBe(200);
    expect(evoRes.headers.get('cache-control')).toBe('no-store, no-cache, must-revalidate');
    expect(kv.readCount).toBe(0);
    expect(kv.writeCount).toBe(0);

    const evoHtml = await evoRes.text();
    const bootstrapMatch =
      /<script\s+type="application\/json"\s+id="evolution-bootstrap">([\s\S]*?)<\/script>/i.exec(evoHtml);
    expect(bootstrapMatch?.[1]).toBeTruthy();
    const bootstrap = JSON.parse(bootstrapMatch![1]!) as EvolutionBootstrapPayload;
    expect(bootstrap.ok).toBe(true);
    expect(bootstrap.enabled).toBe(true);
    expect(bootstrap.pendingCount).toBe(1);
    expect(bootstrap.items.map((item) => item.id)).toEqual(['plan_ssr_1']);
    expect(typeof bootstrap.formTicket).toBe('string');

    // SSR HTML displays real counts & plan title immediately with no loading flash
    expect(evoHtml).toContain('id="evoPendingCount">1<');
    expect(evoHtml).toContain('id="evoPlannedCount">1<');
    expect(evoHtml).toContain('SSR 零二次请求首屏直出');
    expect(evoHtml).not.toContain('正在加载已审核的公开进化记录');
    expect(evoHtml).not.toContain(rawSecretTitle);
    expect(evoHtml).not.toContain(rawSecretDetail);
    expect(evoHtml).not.toContain(rawStored.deviceHash);

    // SSR formTicket works end-to-end for 1-RTT feedback submission without calling /api/feedback/public
    vi.advanceTimersByTime(3_500);
    const ssrSubmitRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://car.litianc.cn',
          'cf-connecting-ip': '203.0.113.56',
          'user-agent': 'SsrTestUA/2.0',
        },
        body: JSON.stringify({
          category: 'ux',
          pageContext: 'landing',
          title: '使用 SSR 票据直接提交',
          detail: '无需第二次请求 /api/feedback/public 即可提交反馈。',
          formTicket: bootstrap.formTicket,
        }),
      }),
      env,
      ctx,
    );
    expect(ssrSubmitRes.status).toBe(200);

    // Unbound FEEDBACK_KV degrades gracefully on GET /evolution
    const { env: unboundEnv, kv: unboundKv } = createTestEnv({ FEEDBACK_KV: undefined });
    unboundKv.resetCounts();
    const disabledRes = await worker.fetch(new Request('https://car.litianc.cn/evolution'), unboundEnv, ctx);
    expect(disabledRes.status).toBe(200);
    expect(disabledRes.headers.get('cache-control')).toBe('no-store, no-cache, must-revalidate');
    expect(unboundKv.readCount).toBe(0);
    expect(unboundKv.writeCount).toBe(0);

    const disabledHtml = await disabledRes.text();
    const disabledMatch =
      /<script\s+type="application\/json"\s+id="evolution-bootstrap">([\s\S]*?)<\/script>/i.exec(
        disabledHtml,
      );
    expect(disabledMatch?.[1]).toBeTruthy();
    expect(JSON.parse(disabledMatch![1]!)).toEqual({
      ok: true,
      enabled: false,
      pendingCount: 0,
      lastTriagedAt: null,
      formTicket: null,
      items: [],
    });
    expect(disabledHtml).toContain('class="evo-notice show" id="evoDisabledNotice"');
    expect(disabledHtml).toMatch(/id="evoSubmitBtn"\s+disabled\b/);
  });

  it('9. serializeInlineJson 与 renderEvolutionPage XSS 防护及 DTO 强制投影', () => {
    const adversarialText = '</script><img src=x onerror=alert(1)> & \u2028 \u2029';
    const serialized = serializeInlineJson({ text: adversarialText });
    expect(serialized).not.toContain('<');
    expect(serialized).not.toContain('>');
    expect(serialized).not.toContain('&');
    expect(serialized).not.toContain('\u2028');
    expect(serialized).not.toContain('\u2029');
    expect(serialized).toContain('\\u003c/script\\u003e');
    expect(serialized).toContain('\\u0026');
    expect(serialized).toContain('\\u2028');
    expect(serialized).toContain('\\u2029');
    expect(JSON.parse(serialized)).toEqual({ text: adversarialText });

    const rendered = renderEvolutionPage({
      ok: true,
      enabled: true,
      pendingCount: 2,
      lastTriagedAt: 1797000000000,
      formTicket: '1797000000000.nonce123.sig_abcdef_1234567890',
      items: [
        {
          id: 'plan_xss_1',
          category: 'bug',
          publicTitle: '</script><script>alert(1)</script>',
          publicSummary: '测试 <img src=x onerror=alert(2)> & 转义',
          status: 'planned',
          tier: 'auto',
          mergedCount: 1,
          createdAt: 1796990000000,
          updatedAt: 1797000000000,
          // @ts-expect-error verify runtime DTO projection strips internal fields
          deviceHash: 'secret-device-hash',
          triageReason: 'internal-only-note',
        },
      ],
    });

    expect(rendered).not.toContain('</script><script>alert(1)</script>');
    expect(rendered).toContain('&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(rendered).toContain('\\u003c/script\\u003e\\u003cscript\\u003ealert(1)\\u003c/script\\u003e');
    expect(rendered).not.toContain('secret-device-hash');
    expect(rendered).not.toContain('internal-only-note');

    const match = /<script\s+type="application\/json"\s+id="evolution-bootstrap">([\s\S]*?)<\/script>/i.exec(
      rendered,
    );
    expect(match?.[1]).toBeTruthy();
    const parsedBootstrap = JSON.parse(match![1]!) as EvolutionBootstrapPayload;
    expect(parsedBootstrap.items[0]?.publicTitle).toBe('</script><script>alert(1)</script>');
    expect('deviceHash' in (parsedBootstrap.items[0] as unknown as Record<string, unknown>)).toBe(false);
    expect('triageReason' in (parsedBootstrap.items[0] as unknown as Record<string, unknown>)).toBe(false);
  });
});
