import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import worker from '../src/index';
import { LANDING_VIDEO } from '../src/landing-video';
import { createTestEnv } from './helpers';

it('首页按需播放同源演示，保留互动入口与无视频回退', async () => {
  const { env, kv } = createTestEnv();
  const response = await worker.fetch(new Request('https://example.org/'), env);
  expect(response.headers.get('content-security-policy')).toContain("media-src 'self'");
  const html = await response.text();
  expect(html).toMatch(/class="hero"[\s\S]*href="#video"[\s\S]*id="video"[\s\S]*<video[\s\S]*id="demo"/);
  const section = html.split('id="video"')[1]?.split('</section>')[0] ?? '';
  const video = section.match(/<video\b[^>]*>/)?.[0] ?? '';
  for (const attribute of [
    'controls',
    'playsinline',
    'webkit-playsinline',
    'preload="none"',
    'aria-labelledby="film-title"',
    `src="${LANDING_VIDEO}"`,
  ]) {
    expect(video).toContain(' ' + attribute);
  }
  expect(video).not.toContain('autoplay');
  expect(section).toContain("video.addEventListener('error', showError)");
  expect(section).toContain('href="/demo"');
  expect(section).toContain(`href="${LANDING_VIDEO}"`);
  expect(kv.readCount + kv.writeCount).toBe(0);

  const poster = video.match(/poster="(\/media\/[\w.-]+\.webp)"/)?.[1];
  expect(poster).toBeDefined();
  for (const [path, budget] of [
    [poster, 120_000],
    [LANDING_VIDEO, 8_000_000],
  ] as const) {
    const data = readFileSync(new URL(`../public${path}`, import.meta.url));
    expect(data.length).toBeLessThanOrEqual(budget);
    expect(path).toContain(createHash('sha256').update(data).digest('hex').slice(0, 8));
    if (path === LANDING_VIDEO) {
      expect(data.indexOf('moov')).toBeGreaterThan(0);
      expect(data.indexOf('moov')).toBeLessThan(data.indexOf('mdat'));
    }
  }
});

it.each(['/demo', '/demo/requester', '/demo/owner', '/evolution'])('%s 保持原有媒体限制', async (path) => {
  const { env } = createTestEnv();
  const response = await worker.fetch(new Request('https://example.org' + path), env);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-security-policy')).not.toContain('media-src');
  expect(await response.text()).not.toMatch(/<video|\/media\//);
});
