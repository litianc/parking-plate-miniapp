import type { execFileSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ROLLBACK_MESSAGE,
  formatDeployVerifiedReport,
  parseDeployVerifiedArgs,
  parseDeployVersionId,
  runDeployVerified,
  verifyLiveDeployment,
} from '../scripts/deploy-verified.mjs';
import {
  EvolutionConfigError,
  fetchHttpWithRetry,
  parseCurlIncludeResponse,
} from '../scripts/evolution-common.mjs';

const BASE_URL = 'https://car.litianc.cn';

function buildHealthyRoutes(): Record<string, () => Response> {
  const bootstrapJson = JSON.stringify({
    ok: true,
    enabled: true,
    pendingCount: 0,
    lastTriagedAt: 1_797_200_000_000,
    formTicket: 'ticket_ok',
    items: [],
  });
  return {
    '/': () =>
      new Response('<!doctype html><html><body>隐号挪车 MaskMove</body></html>', {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'public, max-age=300, stale-while-revalidate=3600',
        },
      }),
    '/demo': () =>
      new Response('<!doctype html><html><body>Demo Sandbox</body></html>', {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'public, max-age=300, stale-while-revalidate=3600',
        },
      }),
    '/evolution': () =>
      new Response(
        `<!doctype html><html><body><script type="application/json" id="evolution-bootstrap">${bootstrapJson}</script></body></html>`,
        {
          status: 200,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store, no-cache, must-revalidate',
          },
        },
      ),
    '/api/feedback/public': () =>
      new Response(JSON.stringify({ ok: true, enabled: true, pendingCount: 0, items: [] }), {
        status: 200,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store, no-cache, must-revalidate',
        },
      }),
    '/c/invalid-deploy-probe': () =>
      new Response(
        '<!doctype html><html><body><div class="code">404</div><div>页面不存在</div></body></html>',
        {
          status: 404,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store, no-cache, must-revalidate',
          },
        },
      ),
  };
}

function createRouteFetchMock(overrides: Record<string, () => Response | Promise<Response>> = {}) {
  const routes = { ...buildHealthyRoutes(), ...overrides };
  return vi.fn(async (input: string | URL | Request) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const pathname = new URL(rawUrl).pathname;
    const factory = routes[pathname];
    if (!factory) {
      return new Response('Unexpected URL', { status: 500 });
    }
    return factory();
  });
}

describe('Phase 2 发布后健康守卫与自动回滚测试 (deploy-verified & fetchHttpWithRetry)', () => {
  it('1. 全部 5 项实时探针通过：部署成功且不触发回滚', async () => {
    const versionUuid = '3f7c4f21-8c9d-4d6e-91ab-1234567890ef';
    const execMock = vi.fn((cmd: string, args?: readonly string[]) => {
      if (cmd === 'npx' && args?.[0] === 'wrangler' && args[1] === 'deploy') {
        return `Deployed parking-plate-miniapp triggers\n  https://car.litianc.cn\nCurrent Version ID: ${versionUuid}\n`;
      }
      throw new Error(`Unexpected command: ${cmd} ${(args ?? []).join(' ')}`);
    });
    const fetchMock = createRouteFetchMock();

    const res = await runDeployVerified({
      baseUrl: BASE_URL,
      execFileSyncImpl: execMock as unknown as typeof execFileSync,
      fetchImpl: fetchMock as unknown as typeof fetch,
      sleepImpl: async () => {},
      logger: () => {},
    });

    expect(res.ok).toBe(true);
    expect(res.exitCode).toBe(0);
    expect(res.mode).toBe('deploy');
    expect(res.deployed).toBe(true);
    expect(res.rolledBack).toBe(false);
    expect(res.versionId).toBe(versionUuid);
    expect(res.passedCount).toBe(5);
    expect(res.totalCount).toBe(5);
    expect(res.probes.every((p) => p.ok)).toBe(true);
    expect(execMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(formatDeployVerifiedReport(res)).toContain(versionUuid);
    expect(formatDeployVerifiedReport(res)).toContain('PASS (5/5 probes');
  });

  it('2. /evolution 返回 HTTP 500：自动执行非交互 wrangler rollback 并返回失败', async () => {
    const versionUuid = 'aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb';
    const calls: Array<{ cmd: string; args: string[] }> = [];
    const execMock = vi.fn((cmd: string, args?: readonly string[]) => {
      const argList = [...(args ?? [])];
      calls.push({ cmd, args: argList });
      if (argList[0] === 'wrangler' && argList[1] === 'deploy') {
        return `Current Version ID: ${versionUuid}\n`;
      }
      if (argList[0] === 'wrangler' && argList[1] === 'rollback') {
        return 'Successfully rolled back to previous version 00000000-1111-2222-3333-444444444444';
      }
      throw new Error('Unexpected exec call');
    });
    const fetchMock = createRouteFetchMock({
      '/evolution': () => new Response('Internal Error', { status: 500 }),
    });

    const res = await runDeployVerified({
      baseUrl: BASE_URL,
      execFileSyncImpl: execMock as unknown as typeof execFileSync,
      fetchImpl: fetchMock as unknown as typeof fetch,
      sleepImpl: async () => {},
      logger: () => {},
    });

    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(1);
    expect(res.deployed).toBe(true);
    expect(res.rolledBack).toBe(true);
    expect(res.rollbackError).toBeNull();
    expect(res.rollbackOutput).toContain('Successfully rolled back');
    expect(res.passedCount).toBe(4);
    expect(res.probes.find((p) => p.path === '/evolution')?.ok).toBe(false);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.cmd).toBe('npx');
    expect(calls[1]?.args.slice(0, 4)).toEqual(['wrangler', 'rollback', '--yes', '--message']);
    expect(calls[1]?.args[4]).toContain(DEFAULT_ROLLBACK_MESSAGE);
    expect(calls[1]?.args[4]).toContain('/evolution');

    const report = formatDeployVerifiedReport(res);
    expect(report).toContain('Auto-rollback: SUCCEEDED');
    expect(report).toContain('/evolution');
  });

  it('3. /evolution bootstrap JSON 损坏或 enabled=false 或缺少 no-store 时触发回滚', async () => {
    const cases: Array<{ label: string; response: () => Response }> = [
      {
        label: 'corrupted json',
        response: () =>
          new Response('<script type="application/json" id="evolution-bootstrap">{not-json</script>', {
            status: 200,
            headers: { 'cache-control': 'no-store' },
          }),
      },
      {
        label: 'enabled=false',
        response: () =>
          new Response(
            `<script type="application/json" id="evolution-bootstrap">${JSON.stringify({ ok: true, enabled: false })}</script>`,
            {
              status: 200,
              headers: { 'cache-control': 'no-store' },
            },
          ),
      },
      {
        label: 'missing no-store',
        response: () =>
          new Response(
            `<script type="application/json" id="evolution-bootstrap">${JSON.stringify({ ok: true, enabled: true })}</script>`,
            {
              status: 200,
              headers: { 'cache-control': 'public, max-age=300' },
            },
          ),
      },
    ];

    for (const item of cases) {
      const execMock = vi.fn((_cmd: string, args?: readonly string[]) => {
        if (args?.[1] === 'deploy') return 'Current Version ID: 11111111-2222-3333-4444-555555555555';
        if (args?.[1] === 'rollback') return 'Rolled back cleanly';
        throw new Error('Unexpected exec');
      });
      const fetchMock = createRouteFetchMock({ '/evolution': item.response });

      const res = await runDeployVerified({
        baseUrl: BASE_URL,
        execFileSyncImpl: execMock as unknown as typeof execFileSync,
        fetchImpl: fetchMock as unknown as typeof fetch,
        sleepImpl: async () => {},
        logger: () => {},
      });

      expect(res.ok, item.label).toBe(false);
      expect(res.rolledBack, item.label).toBe(true);
      expect(execMock).toHaveBeenCalledTimes(2);
    }
  });

  it('4. /c/invalid-deploy-probe 返回 200 或在 404 中泄露品牌特征时触发回滚', async () => {
    for (const badProbe of [
      () => new Response('<html>unexpected 200</html>', { status: 200 }),
      () => new Response('<html>404 隐号挪车 leaked</html>', { status: 404 }),
    ]) {
      const execMock = vi.fn((_cmd: string, args?: readonly string[]) => {
        if (args?.[1] === 'deploy') return 'Current Version ID: 99999999-8888-7777-6666-555555555555';
        if (args?.[1] === 'rollback') return 'Rollback complete';
        throw new Error('Unexpected exec');
      });
      const fetchMock = createRouteFetchMock({ '/c/invalid-deploy-probe': badProbe });

      const res = await runDeployVerified({
        baseUrl: BASE_URL,
        execFileSyncImpl: execMock as unknown as typeof execFileSync,
        fetchImpl: fetchMock as unknown as typeof fetch,
        sleepImpl: async () => {},
        logger: () => {},
      });

      expect(res.ok).toBe(false);
      expect(res.rolledBack).toBe(true);
      expect(res.probes.find((p) => p.path === '/c/invalid-deploy-probe')?.ok).toBe(false);
      expect(execMock).toHaveBeenCalledTimes(2);
    }
  });

  it('5. 探针瞬时抖动（TypeError + 503）经重试恢复：5/5 通过且绝不误触发回滚', async () => {
    let landingCalls = 0;
    let evoCalls = 0;
    const sleepCalls: number[] = [];
    const execMock = vi.fn((_cmd: string, args?: readonly string[]) => {
      if (args?.[1] === 'deploy') return 'Current Version ID: 77777777-6666-5555-4444-333333333333';
      throw new Error('Rollback must not run on transient glitch');
    });

    const healthy = buildHealthyRoutes();
    const fetchMock = createRouteFetchMock({
      '/': () => {
        landingCalls += 1;
        if (landingCalls === 1) {
          throw new TypeError('fetch failed');
        }
        return healthy['/']!();
      },
      '/evolution': () => {
        evoCalls += 1;
        if (evoCalls <= 2) {
          return new Response('Edge busy', { status: 503 });
        }
        return healthy['/evolution']!();
      },
    });

    const res = await runDeployVerified({
      baseUrl: BASE_URL,
      execFileSyncImpl: execMock as unknown as typeof execFileSync,
      fetchImpl: fetchMock as unknown as typeof fetch,
      sleepImpl: async (ms) => {
        sleepCalls.push(ms);
      },
      logger: () => {},
    });

    expect(res.ok).toBe(true);
    expect(res.rolledBack).toBe(false);
    expect(res.passedCount).toBe(5);
    expect(res.probes.find((p) => p.path === '/')?.attempts).toBe(2);
    expect(res.probes.find((p) => p.path === '/evolution')?.attempts).toBe(3);
    expect(sleepCalls).toEqual([1000, 1000, 2000]);
    expect(execMock).toHaveBeenCalledTimes(1);
  });

  it('6. --verify-only 与 --dry-run 模式：绝不执行 wrangler deploy 或 rollback', async () => {
    const neverExec = vi.fn();
    const healthyFetch = createRouteFetchMock();

    const verifyPass = await runDeployVerified({
      baseUrl: BASE_URL,
      verifyOnly: true,
      execFileSyncImpl: neverExec as unknown as typeof execFileSync,
      fetchImpl: healthyFetch as unknown as typeof fetch,
      sleepImpl: async () => {},
      logger: () => {},
    });
    expect(verifyPass.ok).toBe(true);
    expect(verifyPass.exitCode).toBe(0);
    expect(verifyPass.mode).toBe('verify-only');
    expect(verifyPass.deployed).toBe(false);
    expect(verifyPass.rolledBack).toBe(false);
    expect(neverExec).not.toHaveBeenCalled();

    const failingFetch = createRouteFetchMock({
      '/api/feedback/public': () =>
        new Response(JSON.stringify({ ok: true, enabled: false }), { status: 200 }),
    });
    const verifyFail = await runDeployVerified({
      baseUrl: BASE_URL,
      verifyOnly: true,
      execFileSyncImpl: neverExec as unknown as typeof execFileSync,
      fetchImpl: failingFetch as unknown as typeof fetch,
      sleepImpl: async () => {},
      logger: () => {},
    });
    expect(verifyFail.ok).toBe(false);
    expect(verifyFail.exitCode).toBe(1);
    expect(verifyFail.rolledBack).toBe(false);
    expect(neverExec).not.toHaveBeenCalled();

    const neverFetch = vi.fn();
    const dryRunRes = await runDeployVerified({
      baseUrl: BASE_URL,
      dryRun: true,
      execFileSyncImpl: neverExec as unknown as typeof execFileSync,
      fetchImpl: neverFetch as unknown as typeof fetch,
    });
    expect(dryRunRes.ok).toBe(true);
    expect(dryRunRes.exitCode).toBe(0);
    expect(dryRunRes.mode).toBe('dry-run');
    expect(dryRunRes.plannedSteps?.length).toBeGreaterThanOrEqual(3);
    expect(neverExec).not.toHaveBeenCalled();
    expect(neverFetch).not.toHaveBeenCalled();
    expect(formatDeployVerifiedReport(dryRunRes)).toContain('DRY-RUN');
  });

  it('7. wrangler deploy 本身失败时不调用 rollback，并脱敏环境变量密钥', async () => {
    const cfSecret = 'cf-api-secret-should-never-appear-999';
    const execMock = vi.fn((_cmd: string, args?: readonly string[]) => {
      if (args?.[1] === 'deploy') {
        const err = new Error(`deploy failed using token ${cfSecret}`) as Error & { stderr?: string };
        err.stderr = `Authentication error with ${cfSecret}`;
        throw err;
      }
      throw new Error('rollback must not be called when deploy failed');
    });
    const neverFetch = vi.fn();

    const res = await runDeployVerified({
      baseUrl: BASE_URL,
      env: { CLOUDFLARE_API_TOKEN: cfSecret },
      execFileSyncImpl: execMock as unknown as typeof execFileSync,
      fetchImpl: neverFetch as unknown as typeof fetch,
    });

    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(1);
    expect(res.deployed).toBe(false);
    expect(res.rolledBack).toBe(false);
    expect(res.deployError).toContain('[REDACTED]');
    expect(res.deployError).not.toContain(cfSecret);
    expect(execMock).toHaveBeenCalledTimes(1);
    expect(neverFetch).not.toHaveBeenCalled();
  });

  it('8. 其他探针契约（/ 缓存头、/demo 状态、/api/feedback/public、rollback 异常）与 CLI 参数校验', async () => {
    // 8a. Landing missing cache-control + /demo 500 + rollback throws
    const execRollbackFail = vi.fn((_cmd: string, args?: readonly string[]) => {
      if (args?.[1] === 'deploy') return 'Version ID: 12345678-1234-1234-1234-1234567890ab';
      if (args?.[1] === 'rollback') {
        throw new Error('rollback API unavailable');
      }
      throw new Error('unexpected');
    });
    const badLandingAndDemoFetch = createRouteFetchMock({
      '/': () => new Response('隐号挪车', { status: 200, headers: { 'cache-control': 'no-store' } }),
      '/demo': () => new Response('down', { status: 500 }),
    });

    const res = await runDeployVerified({
      baseUrl: BASE_URL,
      execFileSyncImpl: execRollbackFail as unknown as typeof execFileSync,
      fetchImpl: badLandingAndDemoFetch as unknown as typeof fetch,
      sleepImpl: async () => {},
      logger: () => {},
    });
    expect(res.ok).toBe(false);
    expect(res.rolledBack).toBe(false);
    expect(res.rollbackError).toContain('rollback API unavailable');
    expect(res.passedCount).toBe(3);
    expect(formatDeployVerifiedReport(res)).toContain('CRITICAL ALERT: Auto-rollback FAILED');

    // 8b. verifyLiveDeployment handles fetch network exhaustion gracefully per probe
    const networkFailFetch = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const liveRes = await verifyLiveDeployment({
      baseUrl: BASE_URL,
      fetchImpl: networkFailFetch as unknown as typeof fetch,
      maxAttempts: 2,
      sleepImpl: async () => {},
      logger: () => {},
      enableCurlFallback: false,
    });
    expect(liveRes.ok).toBe(false);
    expect(liveRes.failedCount).toBe(5);
    expect(liveRes.probes.every((p) => p.status === null && !p.ok)).toBe(true);

    // 8c. parseDeployVersionId & parseDeployVerifiedArgs
    expect(parseDeployVersionId('Current Version ID: abcdef12-3456-7890-abcd-ef1234567890\n')).toBe(
      'abcdef12-3456-7890-abcd-ef1234567890',
    );
    expect(parseDeployVersionId('no version here')).toBeNull();
    expect(parseDeployVerifiedArgs(['--verify-only', '--base-url', 'https://car.litianc.cn/'])).toEqual({
      baseUrl: 'https://car.litianc.cn',
      verifyOnly: true,
      dryRun: false,
      json: false,
      help: false,
    });
    expect(() => parseDeployVerifiedArgs(['--verify-only', '--dry-run'])).toThrow(EvolutionConfigError);
    expect(() => parseDeployVerifiedArgs(['--unknown'])).toThrow(EvolutionConfigError);
  });

  it('9. fetchHttpWithRetry 支持 curl --include 响应头回退与 1xx 块安全解析', async () => {
    // 9a. parseCurlIncludeResponse handles interim 100 Continue + final headers + body containing \r\n\r\n
    const rawCurl = [
      'HTTP/1.1 100 Continue',
      '',
      'HTTP/1.1 200 OK',
      'Content-Type: text/html; charset=utf-8',
      'Cache-Control: public, max-age=300',
      '',
      '<html>隐号挪车',
      '',
      'HTTP/1.1 404 fake body line</html>',
    ].join('\r\n');
    const parsed = parseCurlIncludeResponse(rawCurl);
    expect(parsed.status).toBe(200);
    expect(parsed.headers['cache-control']).toBe('public, max-age=300');
    expect(parsed.text).toContain('HTTP/1.1 404 fake body line</html>');

    // 9b. fetchHttpWithRetry recovers via curl fallback when fetch fails
    const fetchFail = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const execCurlMock = vi.fn(() =>
      [
        'HTTP/1.1 404 Not Found',
        'Cache-Control: no-store, no-cache, must-revalidate',
        '',
        '<div>404 Not Found</div>',
      ].join('\r\n'),
    );

    const res = await fetchHttpWithRetry(
      `${BASE_URL}/c/invalid-deploy-probe`,
      { method: 'GET' },
      {
        maxAttempts: 2,
        fetchImpl: fetchFail as unknown as typeof fetch,
        sleepImpl: async () => {},
        logger: () => {},
        enableCurlFallback: true,
        execFileSyncImpl: execCurlMock as unknown as typeof execFileSync,
      },
    );

    expect(res.ok).toBe(false);
    expect(res.status).toBe(404);
    expect(res.transport).toBe('curl');
    expect(res.attempts).toBe(3);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.text).toContain('404 Not Found');
    expect(execCurlMock).toHaveBeenCalledTimes(1);
    const [, curlArgs] = execCurlMock.mock.calls[0] as unknown as [string, string[]];
    expect(curlArgs).toContain('--include');
    expect(curlArgs).toContain('--http1.1');
    expect(curlArgs).toContain('--ipv4');
  });
});
