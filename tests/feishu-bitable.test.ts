import type { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTriagePlan, formatApplyReport, parseApplyArgs } from '../scripts/evolution-apply.mjs';
import {
  buildFeishuPlanStatusSyncActions,
  buildFeishuUpsertActions,
  resolveFeishuBitableConfig,
  syncTriageToFeishuBitable,
} from '../scripts/evolution-feishu.mjs';
import {
  FEISHU_OPEN_API_ORIGIN,
  buildFeishuSubmissionFields,
  resetFeishuTokenCacheForTests,
  syncFeedbackSubmissionToFeishu,
} from '../src/feishu-bitable';
import worker from '../src/index';
import type { FeedbackSubmission, PublicEvolutionPlanItem } from '../src/types';
import { createExecutionContext, createTestEnv } from './helpers';

const MOCK_FEISHU_ENV = {
  FEISHU_APP_ID: 'cli_mock_maskmove_app',
  FEISHU_APP_SECRET: 'test-unit-placeholder',
  FEISHU_BITABLE_APP_TOKEN: 'app_mock_bitable_01',
  FEISHU_BITABLE_TABLE_ID: 'tbl_mock_feedback_01',
};

function makeSubmission(overrides: Partial<FeedbackSubmission> = {}): FeedbackSubmission {
  const now = 1_797_120_000_000;
  return {
    id: 'fb_test_sync_001',
    category: 'ux',
    pageContext: 'landing',
    title: '首页暗色对比度希望再清晰一些',
    detail: '在地下车库弱光环境下，卡片边框对比度可以稍微加强，联系 138****8000 说明。',
    nickname: '热心车主',
    deviceHash: 'secret_device_hash_never_send',
    status: 'new',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeBoardPlan(overrides: Partial<PublicEvolutionPlanItem> = {}): PublicEvolutionPlanItem {
  const now = 1_797_000_000_000;
  return {
    id: 'plan_contrast_01',
    category: 'ux',
    publicTitle: '优化落地页卡片边框对比度',
    publicSummary: '增强弱光场景下的卡片边框可辨识度',
    status: 'planned',
    tier: 'auto',
    mergedCount: 2,
    issueNumber: 12,
    issueUrl: 'https://github.com/litianc/parking-plate-miniapp/issues/12',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function extractBodyObject(init?: RequestInit): Record<string, unknown> {
  if (typeof init?.body !== 'string') {
    return {};
  }
  return JSON.parse(init.body) as Record<string, unknown>;
}

function extractFetchUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

describe('Scheme B: Worker 飞书多维表格实时异步推送 & 夜间对账回写测试', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-13T10:00:00Z'));
    resetFeishuTokenCacheForTests();
  });

  afterEach(() => {
    resetFeishuTokenCacheForTests();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('1. Worker 飞书配置缺失时优雅跳过且零网络请求，非法 ID 拒绝出站', async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const sub = makeSubmission();

    const skipMissing = await syncFeedbackSubmissionToFeishu(
      {
        FEISHU_APP_ID: MOCK_FEISHU_ENV.FEISHU_APP_ID,
        FEISHU_APP_SECRET: MOCK_FEISHU_ENV.FEISHU_APP_SECRET,
        FEISHU_BITABLE_APP_TOKEN: '   ',
        FEISHU_BITABLE_TABLE_ID: MOCK_FEISHU_ENV.FEISHU_BITABLE_TABLE_ID,
      },
      sub,
      fetchSpy,
    );
    expect(skipMissing).toEqual({ ok: false, skipped: true });
    expect(fetchSpy).not.toHaveBeenCalled();

    const invalidTokenRes = await syncFeedbackSubmissionToFeishu(
      {
        ...MOCK_FEISHU_ENV,
        FEISHU_BITABLE_APP_TOKEN: '../bad/path',
      },
      sub,
      fetchSpy,
    );
    expect(invalidTokenRes).toEqual({ ok: false, error: 'invalid_bitable_identifier' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('2. Worker 推送精确映射字段（零 deviceHash、毫秒提交时间、待分拣）并缓存/刷新 tenant_access_token', async () => {
    let authCalls = 0;
    const recordRequests: Array<{ url: string; auth: string; body: Record<string, unknown> }> = [];

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = extractFetchUrl(input);
      if (url === `${FEISHU_OPEN_API_ORIGIN}/open-apis/auth/v3/tenant_access_token/internal`) {
        authCalls += 1;
        return new Response(
          JSON.stringify({
            code: 0,
            msg: 'ok',
            tenant_access_token: `t-mock-token-${authCalls}`,
            expire: 7200,
          }),
          { status: 200 },
        );
      }
      if (
        url ===
        `${FEISHU_OPEN_API_ORIGIN}/open-apis/bitable/v1/apps/${MOCK_FEISHU_ENV.FEISHU_BITABLE_APP_TOKEN}/tables/${MOCK_FEISHU_ENV.FEISHU_BITABLE_TABLE_ID}/records`
      ) {
        const headers = new Headers(init?.headers);
        recordRequests.push({
          url,
          auth: headers.get('authorization') ?? '',
          body: extractBodyObject(init),
        });
        if (recordRequests.length === 3) {
          // Simulate expired/revoked cached token on 3rd call -> triggers single refresh & retry
          return new Response(JSON.stringify({ code: 99991663, msg: 'invalid token' }), { status: 401 });
        }
        return new Response(
          JSON.stringify({
            code: 0,
            msg: 'success',
            data: { record: { record_id: `rec_${recordRequests.length}` } },
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const sub = makeSubmission();
    const t0 = Date.now();
    const res1 = await syncFeedbackSubmissionToFeishu(MOCK_FEISHU_ENV, sub, fetchMock, t0);
    expect(res1).toEqual({ ok: true, recordId: 'rec_1' });
    expect(authCalls).toBe(1);

    // 2nd call within cache window reuses t-mock-token-1
    const res2 = await syncFeedbackSubmissionToFeishu(
      MOCK_FEISHU_ENV,
      makeSubmission({ id: 'fb_test_sync_002', nickname: undefined }),
      fetchMock,
      t0 + 60_000,
    );
    expect(res2).toEqual({ ok: true, recordId: 'rec_2' });
    expect(authCalls).toBe(1);

    // Inspect exact mapped fields & confirm zero deviceHash
    const sentFields = recordRequests[0]?.body.fields as Record<string, unknown>;
    expect(sentFields).toEqual({
      feedbackId: sub.id,
      原始标题: sub.title,
      原始详情: sub.detail,
      分类: 'ux',
      页面模块: 'landing',
      访客昵称: '热心车主',
      提交时间: sub.createdAt,
      当前状态: '待分拣',
    });
    expect('deviceHash' in sentFields).toBe(false);
    expect(JSON.stringify(recordRequests[0]?.body)).not.toContain(sub.deviceHash);
    expect((recordRequests[1]?.body.fields as Record<string, unknown>)['访客昵称']).toBe('');

    // 3rd call hits 99991663 from cache -> evicts cache, fetches t-mock-token-2, retries once
    const res3 = await syncFeedbackSubmissionToFeishu(
      MOCK_FEISHU_ENV,
      makeSubmission({ id: 'fb_test_sync_003' }),
      fetchMock,
      t0 + 120_000,
    );
    expect(res3).toEqual({ ok: true, recordId: 'rec_4' });
    expect(authCalls).toBe(2);
    expect(recordRequests[3]?.auth).toBe('Bearer t-mock-token-2');

    // Within 5-minute refresh buffer (7200s - 200s = 7000s > 6900s buffer) -> triggers proactive refresh
    const res4 = await syncFeedbackSubmissionToFeishu(
      MOCK_FEISHU_ENV,
      makeSubmission({ id: 'fb_test_sync_004' }),
      fetchMock,
      t0 + 120_000 + 6_900_000,
    );
    expect(res4).toEqual({ ok: true, recordId: 'rec_5' });
    expect(authCalls).toBe(3);

    // Pure field mapper check
    expect(buildFeishuSubmissionFields(sub)).toEqual(sentFields);
  });

  it('3. Worker 吸收 Feishu 500/超时异常且脱敏密钥，静态检查确认零 MOVE_CAR_KV 与零外链风险', async () => {
    const sub = makeSubmission();
    const errorFetch = vi.fn<typeof fetch>(async (input) => {
      const url = extractFetchUrl(input);
      if (url.includes('tenant_access_token')) {
        return new Response(
          JSON.stringify({ code: 0, tenant_access_token: 't-leak-guard-token-xyz', expire: 7200 }),
          { status: 200 },
        );
      }
      return new Response(
        `Internal failure secret=${MOCK_FEISHU_ENV.FEISHU_APP_SECRET} token=t-leak-guard-token-xyz https://open.feishu.cn/secret`,
        { status: 500 },
      );
    });

    const errRes = await syncFeedbackSubmissionToFeishu(MOCK_FEISHU_ENV, sub, errorFetch);
    expect(errRes.ok).toBe(false);
    if (!errRes.ok && !errRes.skipped) {
      expect(errRes.error).not.toContain(MOCK_FEISHU_ENV.FEISHU_APP_SECRET);
      expect(errRes.error).not.toContain('t-leak-guard-token-xyz');
      expect(errRes.error).not.toContain('https://open.feishu.cn/secret');
    }

    // Timeout (> 5000ms) aborts cleanly without throwing
    resetFeishuTokenCacheForTests();
    const timeoutFetch = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('The operation was aborted due to timeout'));
          });
        }),
    );
    const timeoutPromise = syncFeedbackSubmissionToFeishu(MOCK_FEISHU_ENV, sub, timeoutFetch);
    await vi.advanceTimersByTimeAsync(5_100);
    const timeoutRes = await timeoutPromise;
    expect(timeoutRes.ok).toBe(false);
    if (!timeoutRes.ok && !timeoutRes.skipped) {
      expect(timeoutRes.error.toLowerCase()).toContain('abort');
    }

    // Static isolation check on src/feishu-bitable.ts (stripping comments)
    const source = readFileSync(join(import.meta.dirname, '..', 'src', 'feishu-bitable.ts'), 'utf8');
    const codeOnly = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(codeOnly).not.toContain('MOVE_CAR_KV');
    expect(codeOnly).not.toContain('./store');
    expect(codeOnly).not.toMatch(/\bimport\s+(?:type\s+)?\{[^}]*\bEnv\b/);
    expect(codeOnly).toContain('https://open.feishu.cn');
  });

  it('4. POST /api/feedback 集成 ctx.waitUntil：零延迟返回 200，Feishu 失败不影响提交，MOVE_CAR_KV 保持零读写', async () => {
    const { env, kv } = createTestEnv({ ...MOCK_FEISHU_ENV });
    const ctx = createExecutionContext();

    // Helper to get valid formTicket and wait 3s
    const getTicket = async (): Promise<string> => {
      const pubRes = await worker.fetch(new Request('https://car.litianc.cn/api/feedback/public'), env, ctx);
      const data = await pubRes.json<{ formTicket: string }>();
      vi.advanceTimersByTime(3_500);
      return data.formTicket;
    };

    const capturedPromises: Promise<unknown>[] = [];
    const capturingCtx = {
      waitUntil: (p: Promise<unknown>) => {
        capturedPromises.push(p);
      },
      passThroughOnException: () => {},
      props: {},
    } as unknown as ExecutionContext;

    const feishuPayloads: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = extractFetchUrl(input);
        if (url.includes('tenant_access_token')) {
          return new Response(
            JSON.stringify({ code: 0, tenant_access_token: 't-worker-sync-token', expire: 7200 }),
            { status: 200 },
          );
        }
        if (url.includes('/bitable/v1/')) {
          feishuPayloads.push(extractBodyObject(init));
          return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec_live_1' } } }), {
            status: 200,
          });
        }
        return new Response('unexpected', { status: 500 });
      }),
    );

    const ticket1 = await getTicket();
    kv.resetCounts();
    const res1 = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://car.litianc.cn',
          'cf-connecting-ip': '203.0.113.101',
          'user-agent': 'FeishuIntegrationUA/1.0',
        },
        body: JSON.stringify({
          category: 'bug',
          pageContext: 'landing',
          title: '反馈异步同步测试13800138000',
          detail: '请检查手机13912345678掩码后是否通过waitUntil推送到多维表格。',
          nickname: '小李',
          formTicket: ticket1,
        }),
      }),
      env,
      capturingCtx,
    );
    expect(res1.status).toBe(200);
    const json1 = await res1.json<{ ok: boolean; feedbackId: string }>();
    expect(json1.ok).toBe(true);
    expect(capturedPromises).toHaveLength(1);
    await expect(Promise.all(capturedPromises)).resolves.toBeDefined();
    expect(kv.readCount).toBe(0);
    expect(kv.writeCount).toBe(0);
    expect(feishuPayloads).toHaveLength(1);
    const fields1 = feishuPayloads[0]?.fields as Record<string, unknown>;
    expect(fields1.feedbackId).toBe(json1.feedbackId);
    expect(fields1['原始标题']).toBe('反馈异步同步测试138****8000');
    expect(fields1['原始详情']).toContain('139****5678');
    expect(fields1['原始详情']).not.toContain('13912345678');
    expect(fields1['当前状态']).toBe('待分拣');
    expect('deviceHash' in fields1).toBe(false);

    // Feishu upstream 500 -> POST /api/feedback still returns 200 and waitUntil resolves cleanly
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ code: 500, msg: 'feishu down' }), { status: 500 })),
    );
    capturedPromises.length = 0;
    const ticket2 = await getTicket();
    kv.resetCounts();
    const res2 = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://car.litianc.cn',
          'cf-connecting-ip': '203.0.113.102',
          'user-agent': 'FeishuIntegrationUA/1.0',
        },
        body: JSON.stringify({
          category: 'ux',
          pageContext: 'demo',
          title: '飞书故障降级验证',
          detail: '即使飞书多维表格返回500，访客提交接口依然应当返回成功。',
          formTicket: ticket2,
        }),
      }),
      env,
      capturingCtx,
    );
    expect(res2.status).toBe(200);
    expect(capturedPromises).toHaveLength(1);
    await expect(capturedPromises[0]).resolves.toEqual({ ok: false, error: 'code=500 feishu down' });
    expect(kv.readCount).toBe(0);
    expect(kv.writeCount).toBe(0);

    // Honeypot must NOT invoke waitUntil
    capturedPromises.length = 0;
    const honeypotRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://car.litianc.cn' },
        body: JSON.stringify({
          category: 'feature',
          title: 'spam',
          detail: 'spam bot detail',
          website: 'https://spam.example',
        }),
      }),
      env,
      capturingCtx,
    );
    expect(honeypotRes.status).toBe(200);
    expect(capturedPromises).toHaveLength(0);

    // Calling worker.fetch without ctx works cleanly
    const ticket3 = await getTicket();
    const noCtxRes = await worker.fetch(
      new Request('https://car.litianc.cn/api/feedback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://car.litianc.cn',
          'cf-connecting-ip': '203.0.113.103',
          'user-agent': 'FeishuIntegrationUA/1.0',
        },
        body: JSON.stringify({
          category: 'copy',
          pageContext: 'other',
          title: '无 ExecutionContext 调用测试',
          detail: '测试单元测试直接调用 fetch 而不传第三个参数 ctx 时不报错。',
          formTicket: ticket3,
        }),
      }),
      env,
    );
    expect(noCtxRes.status).toBe(200);
  });

  it('5. buildFeishuUpsertActions & buildFeishuPlanStatusSyncActions 覆盖全部状态映射、URL 对象与零 deviceHash', () => {
    const subPlanned = makeSubmission({ id: 'fb_01_planned', pageContext: 'landing' });
    const subDup = makeSubmission({ id: 'fb_02_dup', pageContext: 'demo' });
    const subRejected = makeSubmission({ id: 'fb_03_rej', pageContext: 'other', title: '垃圾推广' });
    const subShipped = makeSubmission({
      id: 'fb_04_ship',
      pageContext: 'landing',
      nickname: '测试13800138000',
    });
    const subDeclined = makeSubmission({ id: 'fb_05_decl', pageContext: 'other' });

    const existingDupPlan = makeBoardPlan({
      id: 'plan_existing_dup',
      publicTitle: '原有公开计划标题',
      status: 'planned',
      tier: 'auto',
      issueNumber: 12,
      issueUrl: 'https://github.com/litianc/parking-plate-miniapp/issues/12',
    });

    const actions = buildFeishuUpsertActions({
      pendingSnapshot: [subPlanned, subDup, subRejected, subShipped, subDeclined],
      boardSnapshot: [existingDupPlan],
      updates: [
        { feedbackId: subPlanned.id, status: 'triaged', planId: 'plan_new_01', triageReason: '已建单' },
        { feedbackId: subDup.id, status: 'duplicate', planId: existingDupPlan.id, triageReason: '重复' },
        { feedbackId: subRejected.id, status: 'rejected', triageReason: '广告外链 13800138000' },
        { feedbackId: subShipped.id, status: 'triaged', planId: 'plan_shipped_04' },
        { feedbackId: subDeclined.id, status: 'triaged', planId: 'plan_declined_05' },
      ],
      upsertPlans: [
        {
          id: 'plan_new_01',
          category: 'ux',
          publicTitle: '改进首页焦点样式',
          publicSummary: '补齐卡片焦点环',
          status: 'planned',
          tier: 'auto',
          mergedCount: 1,
          issueNumber: 21,
          issueUrl: 'https://github.com/litianc/parking-plate-miniapp/issues/21',
        },
        {
          id: existingDupPlan.id,
          category: 'ux',
          publicTitle: existingDupPlan.publicTitle,
          publicSummary: existingDupPlan.publicSummary,
          status: 'in_progress',
          tier: 'auto',
          mergedCount: 3,
          issueNumber: 12,
          issueUrl: 'https://github.com/litianc/parking-plate-miniapp/issues/12',
          prNumber: 33,
          prUrl: 'https://github.com/litianc/parking-plate-miniapp/pull/33',
        },
        {
          id: 'plan_shipped_04',
          category: 'feature',
          publicTitle: '已上线的进化看板功能',
          publicSummary: '支持反馈收集与看板追踪',
          status: 'shipped',
          tier: 'human-review',
          mergedCount: 1,
          issueNumber: 34,
          issueUrl: 'https://github.com/litianc/parking-plate-miniapp/issues/34',
          prNumber: 35,
          prUrl: 'https://github.com/litianc/parking-plate-miniapp/pull/35',
        },
        {
          id: 'plan_declined_05',
          category: 'feature',
          publicTitle: '超出范围的功能需求',
          publicSummary: '经评估暂不纳入本仓库范围',
          status: 'declined',
          tier: 'human-review',
          mergedCount: 1,
          issueNumber: 99,
          // Foreign URL must be ignored cleanly
          issueUrl: 'https://github.com/evil/other-repo/issues/99',
        },
      ],
    });

    expect(actions).toHaveLength(5);

    const plannedAct = actions.find((a) => a.feedbackId === subPlanned.id)!;
    expect(plannedAct.feishuStatus).toBe('已立项');
    expect(plannedAct.updateFields).toEqual({
      当前状态: '已立项',
      风险分级: 'tier:auto',
      公开计划标题: '改进首页焦点样式',
      'GitHub Issue': { text: '#21', link: 'https://github.com/litianc/parking-plate-miniapp/issues/21' },
      处理备注: '已建单',
    });
    expect('deviceHash' in plannedAct.createFields).toBe(false);

    const dupAct = actions.find((a) => a.feedbackId === subDup.id)!;
    expect(dupAct.feishuStatus).toBe('重复合并');
    expect(dupAct.updateFields['GitHub PR']).toEqual({
      text: 'PR #33',
      link: 'https://github.com/litianc/parking-plate-miniapp/pull/33',
    });

    const rejAct = actions.find((a) => a.feedbackId === subRejected.id)!;
    expect(rejAct.feishuStatus).toBe('垃圾拦截');
    expect(rejAct.updateFields['风险分级']).toBeUndefined();
    expect(rejAct.updateFields['公开计划标题']).toBeUndefined();
    expect(rejAct.updateFields['处理备注']).toBe('广告外链 138****8000');

    const shippedAct = actions.find((a) => a.feedbackId === subShipped.id)!;
    expect(shippedAct.feishuStatus).toBe('已上线');
    expect(shippedAct.updateFields['风险分级']).toBe('tier:human-review');
    expect(shippedAct.updateFields['GitHub Issue']).toEqual({
      text: '#34',
      link: 'https://github.com/litianc/parking-plate-miniapp/issues/34',
    });
    expect(shippedAct.updateFields['GitHub PR']).toEqual({
      text: 'PR #35',
      link: 'https://github.com/litianc/parking-plate-miniapp/pull/35',
    });
    expect(shippedAct.createFields['访客昵称']).toBe('测试138****8000');

    const declinedAct = actions.find((a) => a.feedbackId === subDeclined.id)!;
    expect(declinedAct.feishuStatus).toBe('垃圾拦截');
    expect(declinedAct.updateFields['处理备注']).toContain('declined');
    expect(declinedAct.updateFields['GitHub Issue']).toBeUndefined();

    // Board drift actions preserve 重复合并 status via duplicateUpdateFields
    const planSyncActions = buildFeishuPlanStatusSyncActions({
      boardSnapshot: [existingDupPlan],
      upsertPlans: [
        {
          ...existingDupPlan,
          status: 'shipped',
          prNumber: 33,
          prUrl: 'https://github.com/litianc/parking-plate-miniapp/pull/33',
        },
      ],
    });
    expect(planSyncActions).toHaveLength(1);
    expect(planSyncActions[0]?.feishuStatus).toBe('已上线');
    expect(planSyncActions[0]?.updateFields['当前状态']).toBe('已上线');
    expect('当前状态' in (planSyncActions[0]?.duplicateUpdateFields ?? {})).toBe(false);
    expect(planSyncActions[0]?.duplicateUpdateFields['GitHub PR']).toEqual({
      text: 'PR #33',
      link: 'https://github.com/litianc/parking-plate-miniapp/pull/33',
    });
  });

  it('6. resolveFeishuBitableConfig 支持 env > lark-cli + Keychain + bitable json 优先级并优雅降级', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'maskmove-feishu-cfg-'));
    try {
      const larkConfigPath = join(tmpDir, 'lark-config.json');
      const bitableConfigPath = join(tmpDir, 'feishu-bitable.json');
      writeFileSync(
        larkConfigPath,
        JSON.stringify({
          apps: [
            {
              name: 'personal-maskmove',
              appId: 'cli_from_lark_cli',
              appSecret: { source: 'keychain', id: 'opaque_id' },
            },
          ],
        }),
        'utf8',
      );
      writeFileSync(
        bitableConfigPath,
        JSON.stringify({
          appToken: 'app_from_bitable_json',
          tableId: 'tbl_from_bitable_json',
        }),
        'utf8',
      );

      const keychainMock = vi.fn(() => 'test-keychain-placeholder\n');
      const resolvedFallback = resolveFeishuBitableConfig({
        env: {
          FEISHU_LARK_CONFIG_PATH: larkConfigPath,
          FEISHU_BITABLE_CONFIG: bitableConfigPath,
        },
        execFileSyncImpl: keychainMock as unknown as typeof execFileSync,
        platform: 'darwin',
      });
      expect(resolvedFallback.configured).toBe(true);
      if (resolvedFallback.configured) {
        expect(resolvedFallback.appId).toBe('cli_from_lark_cli');
        expect(resolvedFallback.appSecret).toBe('test-keychain-placeholder');
        expect(resolvedFallback.appToken).toBe('app_from_bitable_json');
        expect(resolvedFallback.tableId).toBe('tbl_from_bitable_json');
        expect(resolvedFallback.sources).toEqual({
          appId: 'lark-cli',
          appSecret: 'keychain',
          appToken: 'config',
          tableId: 'config',
        });
      }

      // Env overrides fallbacks without touching Keychain
      const keychainUnused = vi.fn();
      const resolvedEnv = resolveFeishuBitableConfig({
        env: {
          ...MOCK_FEISHU_ENV,
          FEISHU_LARK_CONFIG_PATH: larkConfigPath,
          FEISHU_BITABLE_CONFIG: bitableConfigPath,
        },
        execFileSyncImpl: keychainUnused as unknown as typeof execFileSync,
        platform: 'darwin',
      });
      expect(keychainUnused).not.toHaveBeenCalled();
      expect(resolvedEnv.configured).toBe(true);
      if (resolvedEnv.configured) {
        expect(resolvedEnv.appId).toBe(MOCK_FEISHU_ENV.FEISHU_APP_ID);
        expect(resolvedEnv.sources).toEqual({
          appId: 'env',
          appSecret: 'env',
          appToken: 'env',
          tableId: 'env',
        });
      }

      // Missing credentials return unresolved without throwing
      const unresolved = resolveFeishuBitableConfig({
        env: {
          FEISHU_LARK_CONFIG_PATH: join(tmpDir, 'nonexistent.json'),
          FEISHU_BITABLE_CONFIG: join(tmpDir, 'nonexistent2.json'),
        },
        platform: 'linux',
      });
      expect(unresolved.configured).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('7. syncTriageToFeishuBitable：存在记录执行 PUT 更新、缺失记录执行 POST 补录、board 漂移同步、未配置静默跳过', async () => {
    const subExisting = makeSubmission({ id: 'fb_exists_01' });
    const subMissing = makeSubmission({ id: 'fb_missing_02', title: '遗漏补录反馈' });
    const existingBoardPlan = makeBoardPlan({
      id: 'plan_drift_01',
      publicTitle: '看板既有计划',
      status: 'planned',
    });

    const apiCalls: Array<{ method: string; url: string; body: Record<string, unknown> }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = extractFetchUrl(input);
      const method = init?.method ?? 'GET';
      const body = extractBodyObject(init);
      apiCalls.push({ method, url, body });

      if (url.endsWith('/tenant_access_token/internal')) {
        return new Response(
          JSON.stringify({ code: 0, tenant_access_token: 't-cli-reconcile-tok', expire: 7200 }),
          { status: 200 },
        );
      }

      if (url.endsWith('/records/search')) {
        const filterObj = body.filter as
          { conditions?: Array<{ field_name?: string; value?: string[] }> } | undefined;
        const cond = filterObj?.conditions?.[0];
        if (cond?.field_name === 'feedbackId' && cond.value?.[0] === subExisting.id) {
          return new Response(
            JSON.stringify({ code: 0, data: { items: [{ record_id: 'rec_existing_01', fields: {} }] } }),
            { status: 200 },
          );
        }
        if (cond?.field_name === 'feedbackId' && cond.value?.[0] === subMissing.id) {
          return new Response(JSON.stringify({ code: 0, data: { items: [] } }), { status: 200 });
        }
        if (cond?.field_name === '公开计划标题' && cond.value?.[0] === '看板既有计划') {
          return new Response(
            JSON.stringify({
              code: 0,
              data: {
                items: [
                  { record_id: 'rec_board_primary', fields: { 当前状态: '已立项' } },
                  { record_id: 'rec_board_dup', fields: { 当前状态: '重复合并' } },
                ],
              },
            }),
            { status: 200 },
          );
        }
      }

      if (method === 'PUT' && url.includes('/records/')) {
        return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'ok' } } }), {
          status: 200,
        });
      }
      if (method === 'POST' && url.endsWith('/records')) {
        return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec_created_02' } } }), {
          status: 200,
        });
      }

      return new Response('not found', { status: 404 });
    });

    const liveRes = await syncTriageToFeishuBitable({
      pendingSnapshot: [subExisting, subMissing],
      boardSnapshot: [existingBoardPlan],
      updates: [
        { feedbackId: subExisting.id, status: 'triaged', planId: 'plan_new_x' },
        { feedbackId: subMissing.id, status: 'rejected', triageReason: '无效灌水' },
      ],
      upsertPlans: [
        {
          id: 'plan_new_x',
          category: 'ux',
          publicTitle: '新立项体验优化',
          publicSummary: '优化页面视觉层级',
          status: 'planned',
          tier: 'auto',
          mergedCount: 1,
          issueNumber: 40,
          issueUrl: 'https://github.com/litianc/parking-plate-miniapp/issues/40',
        },
        {
          ...existingBoardPlan,
          status: 'shipped',
          prNumber: 41,
          prUrl: 'https://github.com/litianc/parking-plate-miniapp/pull/41',
        },
      ],
      env: MOCK_FEISHU_ENV,
      fetchImpl: fetchMock,
    });

    expect(liveRes.ok).toBe(true);
    expect(liveRes.skipped).toBe(false);
    expect(liveRes.created).toBe(1);
    expect(liveRes.updated).toBe(3); // rec_existing_01 + rec_board_primary + rec_board_dup
    expect(liveRes.failed).toBe(0);

    // Existing record updated via PUT
    const putExisting = apiCalls.find((c) => c.method === 'PUT' && c.url.endsWith('/rec_existing_01'));
    expect(putExisting).toBeDefined();
    expect((putExisting?.body.fields as Record<string, unknown>)['当前状态']).toBe('已立项');

    // Missing record created via POST with full original + triage fields
    const postMissing = apiCalls.find((c) => c.method === 'POST' && c.url.endsWith('/records'));
    expect(postMissing).toBeDefined();
    expect((postMissing?.body.fields as Record<string, unknown>).feedbackId).toBe(subMissing.id);
    expect((postMissing?.body.fields as Record<string, unknown>)['原始标题']).toBe('遗漏补录反馈');
    expect((postMissing?.body.fields as Record<string, unknown>)['当前状态']).toBe('垃圾拦截');

    // Board drift preserves 重复合并 status while adding PR URL
    const putBoardDup = apiCalls.find((c) => c.method === 'PUT' && c.url.endsWith('/rec_board_dup'));
    expect(putBoardDup).toBeDefined();
    expect((putBoardDup?.body.fields as Record<string, unknown>)['当前状态']).toBeUndefined();
    expect((putBoardDup?.body.fields as Record<string, unknown>)['GitHub PR']).toEqual({
      text: 'PR #41',
      link: 'https://github.com/litianc/parking-plate-miniapp/pull/41',
    });

    // Unconfigured live run logs skip cleanly and makes 0 HTTP requests
    const neverFetch = vi.fn<typeof fetch>();
    const logSpy = vi.fn();
    const skippedRes = await syncTriageToFeishuBitable({
      pendingSnapshot: [subExisting],
      boardSnapshot: [],
      updates: [{ feedbackId: subExisting.id, status: 'rejected', triageReason: 'test' }],
      upsertPlans: [],
      env: {
        FEISHU_LARK_CONFIG_PATH: '/nonexistent/lark.json',
        FEISHU_BITABLE_CONFIG: '/nonexistent/bitable.json',
      },
      platform: 'linux',
      fetchImpl: neverFetch,
      logger: logSpy,
    });
    expect(skippedRes.ok).toBe(true);
    expect(skippedRes.skipped).toBe(true);
    expect(neverFetch).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith('[evolution-feishu] skipped: not configured');

    // --dry-run makes zero HTTP and zero exec calls
    const neverExec = vi.fn();
    const dryRes = await syncTriageToFeishuBitable({
      pendingSnapshot: [subExisting],
      boardSnapshot: [],
      updates: [{ feedbackId: subExisting.id, status: 'rejected', triageReason: 'test' }],
      upsertPlans: [],
      dryRun: true,
      fetchImpl: neverFetch,
      execFileSyncImpl: neverExec as unknown as typeof execFileSync,
    });
    expect(dryRes.ok).toBe(true);
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.actions).toHaveLength(1);
    expect(neverFetch).not.toHaveBeenCalled();
    expect(neverExec).not.toHaveBeenCalled();
  });

  it('8. evolution-apply 集成：--dry-run 输出 Feishu 计划零外呼，live 支持 --skip-feishu 且 Feishu 异常不回滚 Issue/KV', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'maskmove-apply-feishu-'));
    try {
      const inputPath = join(tmpDir, 'decisions.json');
      const sub1 = makeSubmission({ id: 'fb_apply_01', pageContext: 'landing' });
      const shippedBoard = makeBoardPlan({
        id: 'plan_shipped_99',
        publicTitle: '原有计划等待上线',
        status: 'in_progress',
        issueNumber: 55,
        issueUrl: 'https://github.com/litianc/parking-plate-miniapp/issues/55',
      });

      writeFileSync(
        inputPath,
        JSON.stringify({
          pendingSnapshot: [sub1],
          boardSnapshot: [shippedBoard],
          decisions: {
            updates: [{ feedbackId: sub1.id, status: 'triaged', planId: 'plan_apply_new' }],
            newPlans: [
              {
                id: 'plan_apply_new',
                category: 'ux',
                publicTitle: '优化落地页卡片边线',
                publicSummary: '提升卡片边线清晰度',
                tier: 'auto',
                mergedFeedbackIds: [sub1.id],
                issueBodySummary: '低风险落地页视觉微调。',
                targetFilesHint: ['src/views/landing.ts'],
              },
            ],
            planStatusUpdates: [
              {
                id: shippedBoard.id,
                status: 'shipped',
                prNumber: 77,
                prUrl: 'https://github.com/litianc/parking-plate-miniapp/pull/77',
              },
            ],
          },
        }),
        'utf8',
      );

      expect(parseApplyArgs(['--input', inputPath, '--skip-feishu']).skipFeishu).toBe(true);

      // Dry-run: zero fetch & zero execFileSync, report includes Feishu plan
      const neverFetch = vi.fn<typeof fetch>();
      const neverExec = vi.fn();
      const dryResult = await applyTriagePlan({
        inputPath,
        dryRun: true,
        fetchImpl: neverFetch,
        execFileSyncImpl: neverExec as unknown as typeof execFileSync,
      });
      expect(dryResult.ok).toBe(true);
      expect(neverFetch).not.toHaveBeenCalled();
      expect(neverExec).not.toHaveBeenCalled();
      expect(dryResult.feishuSync?.actions).toHaveLength(1);
      expect(dryResult.feishuSync?.planSyncActions).toHaveLength(1);
      const report = formatApplyReport(dryResult);
      expect(report).toContain('Feishu Bitable Upsert Plan:');
      expect(report).toContain('fb_apply_01: 已立项');
      expect(report).toContain('plan_shipped_99');

      // Live with --skip-feishu: creates Issue & syncs KV without calling Feishu
      const ghCreateMock = vi.fn(() => 'https://github.com/litianc/parking-plate-miniapp/issues/88\n');
      const liveSkipFetch = vi.fn<typeof fetch>(async (input) => {
        const url = extractFetchUrl(input);
        if (url.endsWith('/api/evolution/sync')) {
          return new Response(
            JSON.stringify({ ok: true, pendingCount: 0, boardCount: 2, lastTriagedAt: 1_797_200_000_000 }),
            { status: 200 },
          );
        }
        throw new Error(`Should not call ${url}`);
      });

      const liveSkipRes = await applyTriagePlan({
        inputPath,
        dryRun: false,
        skipFeishu: true,
        env: { EVOLUTION_API_TOKEN: 'evo-test-tok', ...MOCK_FEISHU_ENV },
        fetchImpl: liveSkipFetch,
        execFileSyncImpl: ghCreateMock as unknown as typeof execFileSync,
      });
      expect(liveSkipRes.ok).toBe(true);
      expect(liveSkipRes.createdIssues).toHaveLength(1);
      expect(liveSkipRes.feishuSync?.skipped).toBe(true);

      // Live when Feishu fails with 500 -> Issue + KV sync still succeed, warning recorded
      const liveFailFeishuFetch = vi.fn<typeof fetch>(async (input) => {
        const url = extractFetchUrl(input);
        if (url.endsWith('/api/evolution/sync')) {
          return new Response(
            JSON.stringify({ ok: true, pendingCount: 0, boardCount: 2, lastTriagedAt: 1_797_200_000_000 }),
            { status: 200 },
          );
        }
        if (url.includes('open.feishu.cn')) {
          return new Response(JSON.stringify({ code: 500, msg: 'bitable outage' }), { status: 500 });
        }
        return new Response('unexpected', { status: 500 });
      });

      const liveFailRes = await applyTriagePlan({
        inputPath,
        dryRun: false,
        env: { EVOLUTION_API_TOKEN: 'evo-test-tok', ...MOCK_FEISHU_ENV },
        fetchImpl: liveFailFeishuFetch,
        execFileSyncImpl: ghCreateMock as unknown as typeof execFileSync,
      });
      expect(liveFailRes.ok).toBe(true);
      expect(liveFailRes.createdIssues).toHaveLength(1);
      expect(liveFailRes.syncResponses).toHaveLength(1);
      expect(liveFailRes.feishuSync?.ok).toBe(false);
      expect(liveFailRes.warnings.some((w) => w.includes('[evolution-feishu]'))).toBe(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
