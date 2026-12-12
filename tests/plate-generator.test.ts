import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import {
  A4_SHEET_PX,
  BACK_MINIMAL_CAPTION,
  PLATE_DPI,
  PLATE_SIZE_PRESETS,
  QR_SIZE_PRESETS,
  computeFrontCardLayout,
  computeQrPixelLayout,
  type PlateSizeId,
  type QrSizeId,
} from '../src/plate-spec';
import { generateQrMatrix, renderQrSvg } from '../src/qrcode';
import { createExecutionContext, createTestEnv } from './helpers';

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = (CRC32_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)) >>> 0;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) {
    total += part.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function uint32BEBytes(val: number): Uint8Array {
  const buf = new Uint8Array(4);
  new DataView(buf.buffer).setUint32(0, val >>> 0, false);
  return buf;
}

function readUInt32BE(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, false);
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBuf = new TextEncoder().encode(type);
  const payload = concatBytes([typeBuf, data]);
  return concatBytes([uint32BEBytes(data.length), payload, uint32BEBytes(crc32(payload))]);
}

function encodeRgbPng(width: number, height: number, rgb: Uint8Array): Uint8Array {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 3;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOut = y * (stride + 1);
    raw[rowOut] = 0; // filter type 0
    const rowIn = y * stride;
    raw.set(rgb.subarray(rowIn, rowIn + stride), rowOut + 1);
  }
  const idat = new Uint8Array(deflateSync(raw));

  return concatBytes([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
}

function fillRgbRect(
  rgb: Uint8Array,
  canvasW: number,
  canvasH: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  r: number,
  g: number,
  b: number,
): void {
  const x0 = Math.max(0, rx);
  const y0 = Math.max(0, ry);
  const x1 = Math.min(canvasW, rx + rw);
  const y1 = Math.min(canvasH, ry + rh);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * canvasW + x) * 3;
      rgb[idx] = r;
      rgb[idx + 1] = g;
      rgb[idx + 2] = b;
    }
  }
}

function renderCrispQrRgb(
  scanUrl: string,
  targetPx: number,
): { rgb: Uint8Array; layout: ReturnType<typeof computeQrPixelLayout> } {
  const qr = generateQrMatrix(scanUrl);
  const layout = computeQrPixelLayout(qr.size, targetPx, 3);
  const rgb = new Uint8Array(targetPx * targetPx * 3);
  rgb.fill(255);

  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r]![c]) {
        fillRgbRect(
          rgb,
          targetPx,
          targetPx,
          layout.quietPx + c * layout.cellPx,
          layout.quietPx + r * layout.cellPx,
          layout.cellPx,
          layout.cellPx,
          0,
          0,
          0,
        );
      }
    }
  }
  return { rgb, layout };
}

function decodeQrWithMacOsCoreImage(pngPath: string): string[] {
  const jxaScript = [
    'ObjC.import("CoreImage");',
    'ObjC.import("Foundation");',
    'function run(argv) {',
    '  var url = $.NSURL.fileURLWithPath(argv[0]);',
    '  var img = $.CIImage.imageWithContentsOfURL(url);',
    '  var ctx = $.CIContext.context;',
    '  var opts = $({ CIDetectorAccuracy: $.CIDetectorAccuracyHigh });',
    '  var detector = $.CIDetector.detectorOfTypeContextOptions($.CIDetectorTypeQRCode, ctx, opts);',
    '  var features = detector.featuresInImage(img);',
    '  var out = [];',
    '  for (var i = 0; i < features.count; i++) {',
    '    out.push(ObjC.unwrap(features.objectAtIndex(i).messageString));',
    '  }',
    '  return JSON.stringify(out);',
    '}',
  ].join('\n');
  const stdout = execFileSync('osascript', ['-l', 'JavaScript', '-e', jxaScript, pngPath], {
    encoding: 'utf8',
  }).trim();
  return JSON.parse(stdout) as string[];
}

describe('Taobao Plan 1 车牌生成器规格、300 DPI 导出像素与 CoreImage 二维码解码验证', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-12T08:00:00Z'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('1. 300 DPI physical dimensions and QR pixel layouts match CR80 (85.5×54mm) and Business (90×55mm) specs exactly', () => {
    expect(PLATE_DPI).toBe(300);
    expect(A4_SHEET_PX).toEqual({ widthPx: 2480, heightPx: 3508 });
    expect(BACK_MINIMAL_CAPTION).toBe('正常停放中 · MaskMove');

    expect(PLATE_SIZE_PRESETS.cr80.widthMm).toBe(85.5);
    expect(PLATE_SIZE_PRESETS.cr80.heightMm).toBe(54);
    expect(PLATE_SIZE_PRESETS.cr80.widthPx).toBe(1010);
    expect(PLATE_SIZE_PRESETS.cr80.heightPx).toBe(638);

    expect(PLATE_SIZE_PRESETS.business90.widthMm).toBe(90);
    expect(PLATE_SIZE_PRESETS.business90.heightMm).toBe(55);
    expect(PLATE_SIZE_PRESETS.business90.widthPx).toBe(1063);
    expect(PLATE_SIZE_PRESETS.business90.heightPx).toBe(650);

    expect(QR_SIZE_PRESETS.compact24.sizeMm).toBe(24);
    expect(QR_SIZE_PRESETS.compact24.sizePx).toBe(283);
    expect(QR_SIZE_PRESETS.standard32.sizeMm).toBe(32);
    expect(QR_SIZE_PRESETS.standard32.sizePx).toBe(378);

    const sizes: PlateSizeId[] = ['cr80', 'business90'];
    const qrSizes: QrSizeId[] = ['compact24', 'standard32'];
    for (const sId of sizes) {
      const sizeSpec = PLATE_SIZE_PRESETS[sId];
      for (const qId of qrSizes) {
        const layout = computeFrontCardLayout(sId, qId);
        expect(layout.qrBoxSize).toBe(QR_SIZE_PRESETS[qId].sizePx);
        expect(layout.leftX).toBeGreaterThan(0);
        expect(layout.leftMaxWidth).toBeGreaterThan(450);
        expect(layout.leftX + layout.leftMaxWidth).toBeLessThan(layout.qrMountX);
        expect(layout.qrMountX + layout.qrMountWidth).toBeLessThan(sizeSpec.widthPx);
        expect(layout.qrMountY).toBeGreaterThan(0);
        expect(layout.qrMountY + layout.qrMountHeight).toBeLessThan(sizeSpec.heightPx);
      }
    }
  });

  it('2. 2.4 cm (283×283 px) pure-integer QR PNG & full CR80 (1010×638 px) dark obsidian card decode cleanly via macOS CoreImage', () => {
    const urls = [
      'https://car.litianc.cn/c/mm_AbCdEfGhIjKlMnOpQrStUv',
      'https://car.litianc.cn/c/i8_beijing_secret_plate_token_2026',
    ];

    const tempDir = mkdtempSync(join(tmpdir(), 'maskmove-qr-test-'));
    try {
      for (let idx = 0; idx < urls.length; idx++) {
        const scanUrl = urls[idx]!;
        const { rgb: qrRgb, layout: qrLayout } = renderCrispQrRgb(scanUrl, QR_SIZE_PRESETS.compact24.sizePx);
        expect(qrLayout.targetPx).toBe(283);
        expect(Number.isInteger(qrLayout.cellPx)).toBe(true);
        expect(qrLayout.cellPx).toBeGreaterThanOrEqual(5);
        expect(qrLayout.quietModules).toBeGreaterThanOrEqual(3);

        // Verify every single pixel in the 283x283 QR block is pure #000000 or pure #FFFFFF (no anti-aliasing)
        for (let i = 0; i < qrRgb.length; i += 3) {
          const r = qrRgb[i]!;
          const g = qrRgb[i + 1]!;
          const b = qrRgb[i + 2]!;
          const isBlack = r === 0 && g === 0 && b === 0;
          const isWhite = r === 255 && g === 255 && b === 255;
          expect(isBlack || isWhite).toBe(true);
        }

        // Verify pure-white quiet zone border on all 4 edges
        for (let y = 0; y < 283; y++) {
          for (let x = 0; x < 283; x++) {
            if (
              x < qrLayout.quietPx ||
              x >= qrLayout.quietPx + qrLayout.matrixPx ||
              y < qrLayout.quietPx ||
              y >= qrLayout.quietPx + qrLayout.matrixPx
            ) {
              const p = (y * 283 + x) * 3;
              expect(qrRgb[p]).toBe(255);
              expect(qrRgb[p + 1]).toBe(255);
              expect(qrRgb[p + 2]).toBe(255);
            }
          }
        }

        const standalonePng = encodeRgbPng(283, 283, qrRgb);
        expect(readUInt32BE(standalonePng, 16)).toBe(283);
        expect(readUInt32BE(standalonePng, 20)).toBe(283);
        const standalonePath = join(tempDir, `qr-24mm-${idx}.png`);
        writeFileSync(standalonePath, standalonePng);

        // Render full 1010x638 CR80 obsidian card (#0f1218 background) with white QR mount + 283x283 QR
        const cardW = PLATE_SIZE_PRESETS.cr80.widthPx;
        const cardH = PLATE_SIZE_PRESETS.cr80.heightPx;
        const cardLayout = computeFrontCardLayout('cr80', 'compact24');
        const cardRgb = new Uint8Array(cardW * cardH * 3);
        fillRgbRect(cardRgb, cardW, cardH, 0, 0, cardW, cardH, 15, 18, 24);
        fillRgbRect(
          cardRgb,
          cardW,
          cardH,
          cardLayout.qrMountX,
          cardLayout.qrMountY,
          cardLayout.qrMountWidth,
          cardLayout.qrMountHeight,
          255,
          255,
          255,
        );
        for (let y = 0; y < 283; y++) {
          for (let x = 0; x < 283; x++) {
            const src = (y * 283 + x) * 3;
            const dst = ((cardLayout.qrBoxY + y) * cardW + (cardLayout.qrBoxX + x)) * 3;
            cardRgb[dst] = qrRgb[src]!;
            cardRgb[dst + 1] = qrRgb[src + 1]!;
            cardRgb[dst + 2] = qrRgb[src + 2]!;
          }
        }
        const cardPng = encodeRgbPng(cardW, cardH, cardRgb);
        expect(readUInt32BE(cardPng, 16)).toBe(1010);
        expect(readUInt32BE(cardPng, 20)).toBe(638);
        const cardPath = join(tempDir, `cr80-card-${idx}.png`);
        writeFileSync(cardPath, cardPng);

        if (platform() === 'darwin') {
          expect(decodeQrWithMacOsCoreImage(standalonePath)).toEqual([scanUrl]);
          expect(decodeQrWithMacOsCoreImage(cardPath)).toEqual([scanUrl]);
        }

        const svg = renderQrSvg(scanUrl, { margin: 3, darkColor: '#000000', lightColor: '#ffffff' });
        expect(svg).toContain('fill="#000000"');
        expect(svg).toContain('fill="#ffffff"');
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('3. /admin/plate renders CR80 & 90×55mm presets, 2.4cm QR option, matching back-card controls, valid inline JS, and zero leaks', async () => {
    const { env } = createTestEnv();
    const ctx = createExecutionContext();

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

    const adminPlateRes = await worker.fetch(
      new Request('https://car.litianc.cn/admin/plate', {
        headers: { cookie: cookieHeader },
      }),
      env,
      ctx,
    );
    expect(adminPlateRes.status).toBe(200);
    const html = await adminPlateRes.text();

    // Brand & security hygiene
    expect(html).toContain('隐号挪车 · MaskMove');
    expect(html).not.toContain('理想 i8');
    expect(html).not.toContain('理想i8');
    expect(html).not.toMatch(/li\s*auto/i);
    expect(html).not.toContain(env.ADMIN_PASSWORD!);
    expect(html).not.toContain(env.PUSHPLUS_TOKEN!);
    expect(html).not.toContain(env.FEISHU_WEBHOOK_SECRET!);

    // Card size presets: 85.5 x 54 mm (CR80, 1010x638) and 90 x 55 mm (1063x650)
    expect(html).toContain('85.5 × 54 mm');
    expect(html).toContain('CR80');
    expect(html).toContain('1010');
    expect(html).toContain('638');
    expect(html).toContain('90 × 55 mm');
    expect(html).toContain('1063');
    expect(html).toContain('650');

    // QR size mode: 2.4 cm (283 px) anti-far-scan & 3.2 cm (378 px) standard
    expect(html).toContain('2.4 cm');
    expect(html).toContain('防远扫');
    expect(html).toContain('283');
    expect(html).toContain('3.2 cm');
    expect(html).toContain('378');

    // Matching minimalist back card controls & A4 layout options
    expect(html).toContain('正面');
    expect(html).toContain('背面');
    expect(html).toContain('导出配套素面背卡 PNG');
    expect(html).toContain('纯素面无字');
    expect(html).toContain('正常停放中 · MaskMove');
    expect(html).toContain('正面 + 素面背卡');
    expect(html).toContain('size-cr80');
    expect(html).toContain('size-business90');
    expect(html).toContain('qr-compact24');
    expect(html).toContain('qr-standard32');

    // Verify the inline <script> block parses cleanly as syntactically valid JavaScript
    const scriptMatches = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g));
    expect(scriptMatches.length).toBeGreaterThan(0);
    for (const m of scriptMatches) {
      expect(() => new Script(m[1]!)).not.toThrow();
    }

    // Public scan page /c/:plateToken stays untouched (< 25 KB, zero external CDN)
    const scanRes = await worker.fetch(
      new Request(`https://car.litianc.cn/c/${env.DEFAULT_PLATE_TOKEN}`),
      env,
      ctx,
    );
    expect(scanRes.status).toBe(200);
    const scanHtml = await scanRes.text();
    expect(new TextEncoder().encode(scanHtml).byteLength).toBeLessThan(25 * 1024);
    expect(scanHtml).not.toMatch(/https?:\/\//i);
  });
});
