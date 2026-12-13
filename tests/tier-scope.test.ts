import { describe, expect, it } from 'vitest';
import { classifyPath, evaluateTierScope } from '../scripts/check-tier-scope.mjs';

describe('tier:auto 作用域护栏单元测试 (check-tier-scope)', () => {
  it('1. 仅放行显式 tier:auto 白名单路径', () => {
    const allowedPaths = [
      'src/views/landing.ts',
      'src/views/evolution.ts',
      'README.md',
      'docs/01-竞品调研与初步需求分析.md',
      'docs/02-多流派产品做法与开源极客方案拆解.md',
      'docs/04-自进化闭环运行手册.md',
      'docs/guides/quickstart.md',
      'tests/landing.test.ts',
      'tests/landing-copy.test.ts',
      'tests/evolution.test.ts',
      'tests/evolution-board.test.ts',
      './src/views/landing.ts',
    ];

    for (const p of allowedPaths) {
      expect(classifyPath(p).classification, `expected auto-allowed for ${p}`).toBe('auto-allowed');
    }

    const result = evaluateTierScope(allowedPaths, 'auto');
    expect(result.ok).toBe(true);
    expect(result.recommendedTier).toBe('auto');
    expect(result.violations).toHaveLength(0);
    expect(result.allowed.length).toBeGreaterThan(0);
  });

  it('2. 触碰任何红线黑名单路径在 tier:auto 下必须阻断', () => {
    const redlinePaths = [
      'src/security.ts',
      'src/store.ts',
      'src/index.ts',
      'src/notify.ts',
      'src/geo.ts',
      'src/qrcode.ts',
      'src/plate-spec.ts',
      'src/types.ts',
      'src/feedback.ts',
      'src/feishu-bitable.ts',
      'src/views/requester.ts',
      'src/views/owner.ts',
      'src/views/admin.ts',
      'wrangler.jsonc',
      'package.json',
      'package-lock.json',
      'eslint.config.mjs',
      'tsconfig.json',
      'AGENTS.md',
      'docs/03-安全边界与工程迭代规范.md',
      'docs/03-安全边界与工程迭代规范.md'.normalize('NFD'),
      'tests/security-boundaries.test.ts',
      '.github/workflows/ci.yml',
      'scripts/check-tier-scope.mjs',
      'scripts/smoke-local.mjs',
    ];

    for (const p of redlinePaths) {
      expect(classifyPath(p).classification, `expected redline for ${p}`).toBe('redline');
      const evalSingle = evaluateTierScope([p], 'auto');
      expect(evalSingle.ok, `expected tier:auto rejection for ${p}`).toBe(false);
      expect(evalSingle.recommendedTier).toBe('human-review');
      expect(evalSingle.redline).toHaveLength(1);
    }

    // Mixed diff containing one allowlisted file and one redline file MUST still fail under tier:auto
    const mixed = evaluateTierScope(['README.md', 'docs/03-安全边界与工程迭代规范.md'], 'auto');
    expect(mixed.ok).toBe(false);
    expect(mixed.recommendedTier).toBe('human-review');
    expect(mixed.allowed).toHaveLength(1);
    expect(mixed.redline).toHaveLength(1);
  });

  it('3. 未知路径与目录穿越路径按 Fail-Closed 拒绝', () => {
    const unknownPaths = [
      'tests/worker.test.ts',
      'tests/helpers.ts',
      'tests/tier-scope.test.ts',
      'tests/landing/nested.test.ts',
      'src/new-file.ts',
      '.dev.vars.example',
      '../README.md',
      'docs/../AGENTS.md',
      '/etc/passwd',
    ];

    for (const p of unknownPaths) {
      expect(classifyPath(p).classification, `expected unknown for ${p}`).toBe('unknown');
      const evalSingle = evaluateTierScope([p], 'auto');
      expect(evalSingle.ok, `expected fail-closed rejection for ${p}`).toBe(false);
      expect(evalSingle.recommendedTier).toBe('human-review');
      expect(evalSingle.unknown).toHaveLength(1);
    }
  });

  it('4. tier:human-review 模式输出分类汇总并返回 0 通过状态', () => {
    const files = ['README.md', 'package.json', 'scripts/check-tier-scope.mjs', 'tests/tier-scope.test.ts'];
    const result = evaluateTierScope(files, 'human-review');
    expect(result.ok).toBe(true);
    expect(result.tier).toBe('human-review');
    expect(result.recommendedTier).toBe('human-review');
    expect(result.totalFiles).toBe(4);
    expect(result.allowed.map((f) => f.path)).toEqual(['README.md']);
    expect(result.redline.map((f) => f.path)).toEqual(['package.json', 'scripts/check-tier-scope.mjs']);
    expect(result.unknown.map((f) => f.path)).toEqual(['tests/tier-scope.test.ts']);
  });
});
