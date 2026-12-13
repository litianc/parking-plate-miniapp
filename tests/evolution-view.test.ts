import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import worker from '../src/index';
import type { EvolutionBootstrapPayload } from '../src/views/evolution';
import { createExecutionContext, createTestEnv } from './helpers';

describe('Issue #7 /evolution 布局简化、提交入口前置与安全不变式回归测试', () => {
  it('1. 首屏结构顺序：提交表单置于进化计划列表与精简处理流程之前，且剔除冗长四卡片说明墙', async () => {
    const { env, kv } = createTestEnv();
    const ctx = createExecutionContext();

    kv.resetCounts();
    const res = await worker.fetch(new Request('https://car.litianc.cn/evolution'), env, ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store, no-cache, must-revalidate');
    expect(kv.readCount).toBe(0);
    expect(kv.writeCount).toBe(0);

    const html = await res.text();
    const formSectionIdx = html.indexOf('id="submit-feedback"');
    const formTagIdx = html.indexOf('<form id="evoFeedbackForm"');
    const planListIdx = html.indexOf('id="evoPlanList"');
    const loopIdx = html.indexOf('id="loop"');

    expect(formSectionIdx).toBeGreaterThan(0);
    expect(formTagIdx).toBeGreaterThan(formSectionIdx);
    expect(planListIdx).toBeGreaterThan(formTagIdx);
    expect(loopIdx).toBeGreaterThan(planListIdx);

    // Form-first grid wrapper and primary card highlight classes are present on /evolution
    expect(html).toContain('class="evo-grid-form-first"');
    expect(html).toContain('evo-form-primary');

    // Compact 4-step strip replaces old bloated .loop-grid / .loop-card wall
    expect(html).toContain('class="evo-steps"');
    const stepMatches = html.match(/<li class="evo-step">/g) ?? [];
    expect(stepMatches).toHaveLength(4);
    expect(html).not.toContain('class="loop-grid"');
    expect(html).not.toContain('class="loop-card"');
  });

  it('2. 主标题与 Hero 可读性：高对比深色标题、无渐变文字裁剪、无多余 eyebrow 徽章与冗长导语', async () => {
    const { env } = createTestEnv();
    const ctx = createExecutionContext();

    const res = await worker.fetch(new Request('https://car.litianc.cn/evolution'), env, ctx);
    expect(res.status).toBe(200);
    const html = await res.text();

    const heroMatch = /<section class="evo-hero">([\s\S]*?)<\/section>/i.exec(html);
    expect(heroMatch?.[1]).toBeTruthy();
    const heroInner = heroMatch![1]!;

    // Single concise <h1> without decorative .eyebrow pill
    const h1Matches = Array.from(html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi));
    expect(h1Matches).toHaveLength(1);
    const h1Text = (h1Matches[0]?.[1] ?? '').replace(/<[^>]+>/g, '').trim();
    expect(h1Text).toBe('问题反馈与进化看板');
    expect(h1Text.length).toBeLessThanOrEqual(20);

    expect(heroInner).not.toContain('class="eyebrow"');
    const heroPlainText = heroInner
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    expect(heroPlainText.length).toBeGreaterThan(0);
    expect(heroPlainText.length).toBeLessThanOrEqual(120);

    // High-contrast dark slate heading CSS without washed-out gradient text-fill clipping
    const styleMatch = /<style>([\s\S]*?)<\/style>/i.exec(html);
    expect(styleMatch?.[1]).toBeTruthy();
    const css = styleMatch![1]!;
    expect(css).toMatch(/\.evo-hero h1\{[^}]*color:#0F172A/i);
    expect(css).not.toMatch(/background-clip\s*:\s*text/i);
    expect(css).not.toMatch(/-webkit-background-clip\s*:\s*text/i);
    expect(css).not.toMatch(/\.evo-hero\s+h1[^}]*color\s*:\s*transparent/i);
  });

  it('3. 功能完整性、SSR 注入、安全门禁与 MaskMove 品牌纯度不变式验证', async () => {
    const { env, kv } = createTestEnv();
    const ctx = createExecutionContext();

    // Seed one structured plan with Issue #7 & PR #8 links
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
              id: 'plan_evo_layout_clarity',
              category: 'ux',
              publicTitle: '简化公开反馈页排版与突出提交入口',
              publicSummary: '精简说明文案、提升主标题清晰度并将提交表单置于首屏主位',
              status: 'in_progress',
              tier: 'auto',
              mergedCount: 1,
              issueNumber: 7,
              issueUrl: 'https://github.com/litianc/parking-plate-miniapp/issues/7',
              prNumber: 8,
              prUrl: 'https://github.com/litianc/parking-plate-miniapp/pull/8',
            },
          ],
        }),
      }),
      env,
      ctx,
    );
    expect(syncRes.status).toBe(200);

    kv.resetCounts();
    const res = await worker.fetch(new Request('https://car.litianc.cn/evolution'), env, ctx);
    expect(res.status).toBe(200);
    expect(kv.readCount).toBe(0);
    expect(kv.writeCount).toBe(0);

    const html = await res.text();

    // #evolution-bootstrap JSON hydration payload
    const bootstrapMatch =
      /<script\s+type="application\/json"\s+id="evolution-bootstrap">([\s\S]*?)<\/script>/i.exec(html);
    expect(bootstrapMatch?.[1]).toBeTruthy();
    const bootstrap = JSON.parse(bootstrapMatch![1]!) as EvolutionBootstrapPayload;
    expect(bootstrap.ok).toBe(true);
    expect(bootstrap.enabled).toBe(true);
    expect(typeof bootstrap.formTicket).toBe('string');
    expect(bootstrap.items.map((item) => item.id)).toEqual(['plan_evo_layout_clarity']);

    // Required interactive IDs, filter tabs, stats, honeypot, privacy tip, receipts, and Issue/PR links
    expect(html).toContain('id="evoFilterTabs"');
    for (const st of ['all', 'planned', 'in_progress', 'shipped', 'declined']) {
      expect(html).toContain(`data-status="${st}"`);
    }
    expect(html).toContain('id="evoRefreshBtn"');
    expect(html).toContain('id="evoPendingCount">0<');
    expect(html).toContain('id="evoPlannedCount">0<');
    expect(html).toContain('id="evoInProgressCount">1<');
    expect(html).toContain('id="evoShippedCount">0<');
    expect(html).toContain('id="evoLastTriagedAt"');
    expect(html).toMatch(/class="evo-hp"[^>]*>[\s\S]*?id="evoWebsiteTrap"/);
    expect(html).toContain('class="evo-privacy-tip"');
    expect(html).toContain('id="evoReceiptHost"');
    expect(html).toContain('id="evoReceiptList"');
    expect(html).toContain('href="https://github.com/litianc/parking-plate-miniapp/issues/7"');
    expect(html).toContain('href="https://github.com/litianc/parking-plate-miniapp/pull/8"');

    // Inline <script> syntax check + zero innerHTML + zero external CDN URLs
    const scriptMatches = Array.from(html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi));
    expect(scriptMatches.length).toBeGreaterThanOrEqual(2);
    let executableCount = 0;
    for (const match of scriptMatches) {
      const attrs = match[1] ?? '';
      const body = match[2] ?? '';
      expect(attrs).not.toMatch(/\bsrc\s*=/i);
      if (/\btype\s*=\s*["']?application\/json["']?/i.test(attrs)) {
        expect(() => JSON.parse(body) as unknown).not.toThrow();
        continue;
      }
      executableCount += 1;
      expect(body).not.toContain('innerHTML');
      expect(() => new Script(body, { filename: 'evolution-inline.js' })).not.toThrow();
    }
    expect(executableCount).toBe(1);

    // Zero external non-GitHub-repo http(s):// URLs
    const urls = html.match(/https?:\/\/[^\s"'<>]+/gi) ?? [];
    for (const rawUrl of urls) {
      const normalized = rawUrl.replace(/\\+\./g, '.');
      expect(normalized.startsWith('https://github.com/litianc/parking-plate-miniapp'), rawUrl).toBe(true);
    }

    // MaskMove brand purity
    expect(html).toContain('隐号挪车');
    expect(html).toContain('MaskMove');
    expect(html).not.toContain('litianc.cn');
    expect(html).not.toContain('理想 i8');
    expect(html).not.toContain('理想i8');
    expect(html).not.toMatch(/li\s*auto/i);
    expect(html).not.toMatch(/\bi8\b/i);
    expect(html).not.toMatch(/\b1[3-9]\d{9}\b/);

    // Disabled FEEDBACK_KV graceful fallback
    const { env: unboundEnv, kv: unboundKv } = createTestEnv({ FEEDBACK_KV: undefined });
    unboundKv.resetCounts();
    const disabledRes = await worker.fetch(new Request('https://car.litianc.cn/evolution'), unboundEnv, ctx);
    expect(disabledRes.status).toBe(200);
    expect(unboundKv.readCount).toBe(0);
    expect(unboundKv.writeCount).toBe(0);
    const disabledHtml = await disabledRes.text();
    expect(disabledHtml).toContain('class="evo-notice show" id="evoDisabledNotice"');
    expect(disabledHtml).toMatch(/id="evoSubmitBtn"\s+disabled\b/);
  });

  it('4. 落地页 GET / 复用进化看板组件兼容性：关键容器、表单与内联脚本均正常渲染且零 MOVE_CAR_KV 访问', async () => {
    const { env, kv } = createTestEnv();
    const ctx = createExecutionContext();

    kv.resetCounts();
    const res = await worker.fetch(new Request('https://car.litianc.cn/'), env, ctx);
    expect(res.status).toBe(200);
    expect(kv.readCount).toBe(0);
    expect(kv.writeCount).toBe(0);

    const html = await res.text();
    expect(html).toContain('id="evoSummaryStrip"');
    expect(html).toContain('id="evoPlanList"');
    expect(html).toContain('id="evoFeedbackForm"');
    expect(html).toContain('id="evoViewAllLink"');

    const scriptMatches = Array.from(html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi));
    expect(scriptMatches.length).toBeGreaterThanOrEqual(2);
    for (const match of scriptMatches) {
      const attrs = match[1] ?? '';
      const body = match[2] ?? '';
      expect(attrs).not.toMatch(/\bsrc\s*=/i);
      expect(() => new Script(body, { filename: 'landing-inline.js' })).not.toThrow();
    }
  });
});
