/**
 * Shared 300 DPI physical dimensions, QR pixel-grid layout, and front/back card geometry
 * for the MaskMove printable car plate generator (/admin).
 */

export type PlateSizeId = 'cr80' | 'business90';

export type QrSizeId = 'compact24' | 'standard32';

export type CardSide = 'front' | 'back';

export type BackCaptionMode = 'blank' | 'minimal';

export type A4LayoutMode = 'front_back' | 'double_front';

export interface PlateSizePreset {
  id: PlateSizeId;
  label: string;
  shortLabel: string;
  widthMm: number;
  heightMm: number;
  widthPx: number;
  heightPx: number;
  previewWidthPx: number;
  previewHeightPx: number;
  cornerRadiusMm: number;
  cornerRadiusPx: number;
  fileSuffix: string;
  badge: string;
}

export interface QrSizePreset {
  id: QrSizeId;
  sizeMm: number;
  sizePx: number;
  previewSizePx: number;
  quietModulesMin: number;
  fileSuffix: string;
  name: string;
  badge: string;
  description: string;
}

export interface QrPixelLayout {
  qrSize: number;
  targetPx: number;
  cellPx: number;
  matrixPx: number;
  quietPx: number;
  quietModules: number;
}

export interface FrontCardLayout {
  leftX: number;
  leftMaxWidth: number;
  rightMargin: number;
  gapBetween: number;
  qrBoxSize: number;
  tipStripHeight: number;
  qrMountWidth: number;
  qrMountHeight: number;
  qrMountX: number;
  qrMountY: number;
  qrMountRadiusPx: number;
  qrBoxX: number;
  qrBoxY: number;
  qrTipY: number;
  qrTipFontPx: number;
}

export const PLATE_DPI = 300;
export const PREVIEW_PX_PER_MM = 4.8;
export const BACK_MINIMAL_CAPTION = '正常停放中 · MaskMove';
export const A4_SHEET_PX = { widthPx: 2480, heightPx: 3508 } as const;

export const PLATE_SIZE_PRESETS: Record<PlateSizeId, PlateSizePreset> = {
  cr80: {
    id: 'cr80',
    label: '85.5 × 54 mm（淘宝 PVC 银行卡直印 · CR80 标准）',
    shortLabel: '85.5 × 54 mm · CR80',
    widthMm: 85.5,
    heightMm: 54,
    widthPx: 1010,
    heightPx: 638,
    previewWidthPx: 410,
    previewHeightPx: 259,
    cornerRadiusMm: 3.18,
    cornerRadiusPx: 38,
    fileSuffix: '85.5x54mm_CR80',
    badge: '淘宝 PVC 银行卡直印 · CR80 标准',
  },
  business90: {
    id: 'business90',
    label: '90 × 55 mm（名片 / A4 过塑裁剪版）',
    shortLabel: '90 × 55 mm · 名片版',
    widthMm: 90,
    heightMm: 55,
    widthPx: 1063,
    heightPx: 650,
    previewWidthPx: 432,
    previewHeightPx: 264,
    cornerRadiusMm: 3.5,
    cornerRadiusPx: 41,
    fileSuffix: '90x55mm',
    badge: '名片 / A4 过塑裁剪版',
  },
};

export const QR_SIZE_PRESETS: Record<QrSizeId, QrSizePreset> = {
  compact24: {
    id: 'compact24',
    sizeMm: 24,
    sizePx: 283,
    previewSizePx: 115,
    quietModulesMin: 3,
    fileSuffix: 'qr24mm',
    name: '2.4 cm 防远扫小码',
    badge: '推荐 · 283×283 px',
    description: '走近 20–40cm 秒扫，1米外难偷扫',
  },
  standard32: {
    id: 'standard32',
    sizeMm: 32,
    sizePx: 378,
    previewSizePx: 154,
    quietModulesMin: 3,
    fileSuffix: 'qr32mm',
    name: '3.2 cm 标准码',
    badge: '常规尺寸 · 378×378 px',
    description: '常规易扫尺寸，远距容错更高',
  },
};

/**
 * Computes exact integer-pixel module scaling and pure-white quiet zone
 * inside a target square pixel box (e.g., 283x283 px for 24mm @ 300 DPI).
 */
export function computeQrPixelLayout(qrSize: number, targetPx: number, minQuietModules = 3): QrPixelLayout {
  const safeQrSize = Math.max(21, Math.floor(qrSize));
  const safeTargetPx = Math.max(safeQrSize + 4, Math.floor(targetPx));
  const preferredCell = Math.floor(safeTargetPx / (safeQrSize + minQuietModules * 2));
  const fallbackCell = Math.floor(safeTargetPx / (safeQrSize + 4));
  const cellPx = Math.max(1, preferredCell >= 3 ? preferredCell : fallbackCell);
  const matrixPx = cellPx * safeQrSize;
  const quietPx = Math.floor((safeTargetPx - matrixPx) / 2);

  return {
    qrSize: safeQrSize,
    targetPx: safeTargetPx,
    cellPx,
    matrixPx,
    quietPx,
    quietModules: quietPx / cellPx,
  };
}

/**
 * Computes non-overlapping 300 DPI canvas coordinates for a given plate preset and QR size preset.
 */
export function computeFrontCardLayout(sizeId: PlateSizeId, qrSizeId: QrSizeId): FrontCardLayout {
  const sizePreset = PLATE_SIZE_PRESETS[sizeId];
  const qrPreset = QR_SIZE_PRESETS[qrSizeId];

  const leftX = sizeId === 'cr80' ? 50 : 54;
  const rightMargin =
    sizeId === 'cr80' ? (qrSizeId === 'compact24' ? 56 : 46) : qrSizeId === 'compact24' ? 58 : 50;
  const gapBetween = qrSizeId === 'compact24' ? 38 : 34;

  const qrBoxSize = qrPreset.sizePx;
  const tipStripHeight = qrSizeId === 'compact24' ? 50 : 56;
  const qrMountWidth = qrBoxSize;
  const qrMountHeight = qrBoxSize + tipStripHeight;
  const qrMountX = sizePreset.widthPx - qrMountWidth - rightMargin;
  const qrMountY = Math.round((sizePreset.heightPx - qrMountHeight) / 2);
  const leftMaxWidth = qrMountX - leftX - gapBetween;

  return {
    leftX,
    leftMaxWidth,
    rightMargin,
    gapBetween,
    qrBoxSize,
    tipStripHeight,
    qrMountWidth,
    qrMountHeight,
    qrMountX,
    qrMountY,
    qrMountRadiusPx: 16,
    qrBoxX: qrMountX,
    qrBoxY: qrMountY,
    qrTipY: qrMountY + qrBoxSize + (qrSizeId === 'compact24' ? 32 : 36),
    qrTipFontPx: qrSizeId === 'compact24' ? 24 : 27,
  };
}
