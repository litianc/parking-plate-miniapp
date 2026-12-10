/**
 * Pure zero-dependency ISO/IEC 18004 QR Code Matrix & SVG Generator
 * Supports Alphanumeric (0010) and Byte UTF-8 (0100) modes, Versions 1..10, ECC Level M.
 */

interface VersionSpec {
  version: number;
  totalCodewords: number;
  ecCodewordsPerBlock: number;
  group1Blocks: number;
  group1DataCodewords: number;
  group2Blocks: number;
  group2DataCodewords: number;
  alignmentCoords: number[];
}

// ISO/IEC 18004 ECC Level M specs for Versions 1..10
const VERSION_SPECS_M: VersionSpec[] = [
  {
    version: 1,
    totalCodewords: 26,
    ecCodewordsPerBlock: 10,
    group1Blocks: 1,
    group1DataCodewords: 16,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCoords: [],
  },
  {
    version: 2,
    totalCodewords: 44,
    ecCodewordsPerBlock: 16,
    group1Blocks: 1,
    group1DataCodewords: 28,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCoords: [6, 18],
  },
  {
    version: 3,
    totalCodewords: 70,
    ecCodewordsPerBlock: 26,
    group1Blocks: 1,
    group1DataCodewords: 44,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCoords: [6, 22],
  },
  {
    version: 4,
    totalCodewords: 100,
    ecCodewordsPerBlock: 18,
    group1Blocks: 2,
    group1DataCodewords: 32,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCoords: [6, 26],
  },
  {
    version: 5,
    totalCodewords: 134,
    ecCodewordsPerBlock: 24,
    group1Blocks: 2,
    group1DataCodewords: 43,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCoords: [6, 30],
  },
  {
    version: 6,
    totalCodewords: 172,
    ecCodewordsPerBlock: 16,
    group1Blocks: 4,
    group1DataCodewords: 27,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCoords: [6, 34],
  },
  {
    version: 7,
    totalCodewords: 196,
    ecCodewordsPerBlock: 18,
    group1Blocks: 4,
    group1DataCodewords: 31,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCoords: [6, 22, 38],
  },
  {
    version: 8,
    totalCodewords: 242,
    ecCodewordsPerBlock: 22,
    group1Blocks: 2,
    group1DataCodewords: 38,
    group2Blocks: 2,
    group2DataCodewords: 39,
    alignmentCoords: [6, 24, 42],
  },
  {
    version: 9,
    totalCodewords: 292,
    ecCodewordsPerBlock: 22,
    group1Blocks: 3,
    group1DataCodewords: 36,
    group2Blocks: 2,
    group2DataCodewords: 37,
    alignmentCoords: [6, 26, 46],
  },
  {
    version: 10,
    totalCodewords: 346,
    ecCodewordsPerBlock: 26,
    group1Blocks: 4,
    group1DataCodewords: 43,
    group2Blocks: 1,
    group2DataCodewords: 44,
    alignmentCoords: [6, 28, 50],
  },
];

const ALPHANUMERIC_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

export type QrMode = 'alphanumeric' | 'byte';

export interface QrCodeResult {
  version: number;
  size: number;
  mode: QrMode;
  mask: number;
  modules: boolean[][];
}

function isAlphanumeric(text: string): boolean {
  if (text.length === 0) return false;
  for (let i = 0; i < text.length; i++) {
    if (ALPHANUMERIC_CHARS.indexOf(text[i]!) === -1) {
      return false;
    }
  }
  return true;
}

class BitBuffer {
  readonly bits: number[] = [];

  appendBits(val: number, len: number): void {
    for (let i = len - 1; i >= 0; i--) {
      this.bits.push((val >>> i) & 1);
    }
  }

  get length(): number {
    return this.bits.length;
  }

  toBytes(): Uint8Array {
    const out = new Uint8Array(Math.ceil(this.bits.length / 8));
    for (let i = 0; i < this.bits.length; i++) {
      out[i >>> 3]! |= this.bits[i]! << (7 - (i & 7));
    }
    return out;
  }
}

function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsComputeDivisor(degree: number): Uint8Array {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j]!, root);
      if (j + 1 < degree) {
        result[j]! ^= result[j + 1]!;
      }
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function rsComputeRemainder(data: Uint8Array, divisor: Uint8Array): Uint8Array {
  const result = new Uint8Array(divisor.length);
  for (const b of data) {
    const factor = b ^ result[0]!;
    result.copyWithin(0, 1);
    result[divisor.length - 1] = 0;
    for (let i = 0; i < divisor.length; i++) {
      result[i]! ^= gfMultiply(divisor[i]!, factor);
    }
  }
  return result;
}

function getDataCapacityCodewords(spec: VersionSpec): number {
  return spec.group1Blocks * spec.group1DataCodewords + spec.group2Blocks * spec.group2DataCodewords;
}

function countIndicatorBits(mode: QrMode, version: number): number {
  if (mode === 'alphanumeric') {
    return version <= 9 ? 9 : 11;
  }
  return version <= 9 ? 8 : 16;
}

function encodeDataCodewords(text: string): { spec: VersionSpec; mode: QrMode; dataCodewords: Uint8Array } {
  const mode: QrMode = isAlphanumeric(text) ? 'alphanumeric' : 'byte';
  const utf8Bytes = new TextEncoder().encode(text);

  for (const spec of VERSION_SPECS_M) {
    const buf = new BitBuffer();
    const ccBits = countIndicatorBits(mode, spec.version);

    if (mode === 'alphanumeric') {
      buf.appendBits(0b0010, 4);
      buf.appendBits(text.length, ccBits);
      let i = 0;
      while (i + 1 < text.length) {
        const c1 = ALPHANUMERIC_CHARS.indexOf(text[i]!);
        const c2 = ALPHANUMERIC_CHARS.indexOf(text[i + 1]!);
        buf.appendBits(c1 * 45 + c2, 11);
        i += 2;
      }
      if (i < text.length) {
        buf.appendBits(ALPHANUMERIC_CHARS.indexOf(text[i]!), 6);
      }
    } else {
      buf.appendBits(0b0100, 4);
      buf.appendBits(utf8Bytes.length, ccBits);
      for (const b of utf8Bytes) {
        buf.appendBits(b, 8);
      }
    }

    const capacityCodewords = getDataCapacityCodewords(spec);
    const capacityBits = capacityCodewords * 8;
    if (buf.length <= capacityBits) {
      const terminatorLen = Math.min(4, capacityBits - buf.length);
      buf.appendBits(0, terminatorLen);
      const remBits = (8 - (buf.length % 8)) % 8;
      buf.appendBits(0, remBits);

      const padBytes = [0xec, 0x11];
      let padIdx = 0;
      while (buf.length < capacityBits) {
        buf.appendBits(padBytes[padIdx % 2]!, 8);
        padIdx++;
      }

      return { spec, mode, dataCodewords: buf.toBytes() };
    }
  }

  throw new Error('QR payload exceeds supported Version 10-M capacity');
}

function buildFinalCodewords(spec: VersionSpec, data: Uint8Array): Uint8Array {
  const divisor = rsComputeDivisor(spec.ecCodewordsPerBlock);
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];

  let offset = 0;
  for (let i = 0; i < spec.group1Blocks; i++) {
    const block = data.slice(offset, offset + spec.group1DataCodewords);
    offset += spec.group1DataCodewords;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, divisor));
  }
  for (let i = 0; i < spec.group2Blocks; i++) {
    const block = data.slice(offset, offset + spec.group2DataCodewords);
    offset += spec.group2DataCodewords;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, divisor));
  }

  const out = new Uint8Array(spec.totalCodewords);
  let pos = 0;
  const maxDataLen = Math.max(spec.group1DataCodewords, spec.group2DataCodewords);
  for (let col = 0; col < maxDataLen; col++) {
    for (const blk of dataBlocks) {
      if (col < blk.length) {
        out[pos++] = blk[col]!;
      }
    }
  }
  for (let col = 0; col < spec.ecCodewordsPerBlock; col++) {
    for (const blk of ecBlocks) {
      out[pos++] = blk[col]!;
    }
  }

  return out;
}

function drawFunctionPatterns(spec: VersionSpec, modules: boolean[][], isFunction: boolean[][]): void {
  const size = modules.length;

  const setFunc = (row: number, col: number, dark: boolean): void => {
    modules[row]![col] = dark;
    isFunction[row]![col] = true;
  };

  // Timing patterns
  for (let i = 0; i < size; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Finder patterns + separators (top-left, top-right, bottom-left)
  const drawFinder = (centerRow: number, centerCol: number): void => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const r = centerRow + dy;
        const c = centerCol + dx;
        if (r >= 0 && r < size && c >= 0 && c < size) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFunc(r, c, dist !== 2 && dist !== 4);
        }
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(3, size - 4);
  drawFinder(size - 4, 3);

  // Alignment patterns
  const coords = spec.alignmentCoords;
  for (let i = 0; i < coords.length; i++) {
    for (let j = 0; j < coords.length; j++) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === coords.length - 1) ||
        (i === coords.length - 1 && j === 0)
      ) {
        continue;
      }
      const cr = coords[i]!;
      const cc = coords[j]!;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          setFunc(cr + dy, cc + dx, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // Reserve format bits + dark module
  drawFormatBits(0, modules, isFunction);

  // Draw version info if version >= 7
  if (spec.version >= 7) {
    let rem = spec.version << 12;
    for (let i = 17; i >= 12; i--) {
      if ((rem >>> i) & 1) {
        rem ^= 0x1f25 << (i - 12);
      }
    }
    const bits = (spec.version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, dark);
      setFunc(b, a, dark);
    }
  }
}

function drawFormatBits(mask: number, modules: boolean[][], isFunction: boolean[][]): void {
  const size = modules.length;
  // ECC Level M format indicator bits = 00 (0)
  const data = (0b00 << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) {
      rem ^= 0x537 << (i - 10);
    }
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  const setFunc = (row: number, col: number, dark: boolean): void => {
    modules[row]![col] = dark;
    isFunction[row]![col] = true;
  };

  // Top-left copy
  for (let i = 0; i <= 5; i++) setFunc(i, 8, ((bits >>> i) & 1) !== 0);
  setFunc(7, 8, ((bits >>> 6) & 1) !== 0);
  setFunc(8, 8, ((bits >>> 7) & 1) !== 0);
  setFunc(8, 7, ((bits >>> 8) & 1) !== 0);
  for (let i = 9; i < 15; i++) setFunc(8, 14 - i, ((bits >>> i) & 1) !== 0);

  // Top-right & bottom-left copy
  for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, ((bits >>> i) & 1) !== 0);
  for (let i = 8; i < 15; i++) setFunc(size - 15 + i, 8, ((bits >>> i) & 1) !== 0);

  // Fixed dark module
  setFunc(size - 8, 8, true);
}

function placeDataCodewords(codewords: Uint8Array, modules: boolean[][], isFunction: boolean[][]): void {
  const size = modules.length;
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) {
      right = 5;
    }
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        if (!isFunction[row]![col]) {
          let dark = false;
          if (bitIdx < totalBits) {
            dark = ((codewords[bitIdx >>> 3]! >>> (7 - (bitIdx & 7))) & 1) !== 0;
            bitIdx++;
          }
          modules[row]![col] = dark;
        }
      }
    }
    upward = !upward;
  }
}

function shouldMaskBit(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function applyMask(mask: number, modules: boolean[][], isFunction: boolean[][]): void {
  const size = modules.length;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!isFunction[r]![c] && shouldMaskBit(mask, r, c)) {
        modules[r]![c] = !modules[r]![c];
      }
    }
  }
}

function computePenaltyScore(modules: boolean[][]): number {
  const size = modules.length;
  let penalty = 0;

  // Rule 1: runs of 5+ identical modules in row/col
  for (let r = 0; r < size; r++) {
    let runColor = modules[r]![0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r]![c] === runColor) {
        runLen++;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = modules[r]![c];
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let runColor = modules[0]![c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (modules[r]![c] === runColor) {
        runLen++;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = modules[r]![c];
        runLen = 1;
      }
    }
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const color = modules[r]![c];
      if (color === modules[r]![c + 1] && color === modules[r + 1]![c] && color === modules[r + 1]![c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 3: finder-like pattern 1011101 with 4 light modules on either side
  const matchPattern = (line: boolean[]): number => {
    let count = 0;
    for (let i = 0; i <= line.length - 11; i++) {
      const p1 =
        line[i] &&
        !line[i + 1] &&
        line[i + 2] &&
        line[i + 3] &&
        line[i + 4] &&
        !line[i + 5] &&
        line[i + 6] &&
        !line[i + 7] &&
        !line[i + 8] &&
        !line[i + 9] &&
        !line[i + 10];
      const p2 =
        !line[i] &&
        !line[i + 1] &&
        !line[i + 2] &&
        !line[i + 3] &&
        line[i + 4] &&
        !line[i + 5] &&
        line[i + 6] &&
        line[i + 7] &&
        line[i + 8] &&
        !line[i + 9] &&
        line[i + 10];
      if (p1 || p2) count++;
    }
    return count * 40;
  };
  for (let r = 0; r < size; r++) {
    penalty += matchPattern(modules[r]!);
  }
  for (let c = 0; c < size; c++) {
    const colArr = Array.from({ length: size }, (_, r) => modules[r]![c]!);
    penalty += matchPattern(colArr);
  }

  // Rule 4: dark/light ratio balance
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r]![c]) darkCount++;
    }
  }
  const total = size * size;
  const k = Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1;
  if (k > 0) {
    penalty += k * 10;
  }

  return penalty;
}

export function generateQrMatrix(text: string): QrCodeResult {
  if (!text) {
    throw new Error('QR code input text cannot be empty');
  }

  const { spec, mode, dataCodewords } = encodeDataCodewords(text);
  const allCodewords = buildFinalCodewords(spec, dataCodewords);
  const size = 17 + 4 * spec.version;

  const baseModules = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const isFunction = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  drawFunctionPatterns(spec, baseModules, isFunction);
  placeDataCodewords(allCodewords, baseModules, isFunction);

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules = baseModules;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.map((row) => row.slice());
    applyMask(mask, candidate, isFunction);
    drawFormatBits(mask, candidate, isFunction);
    const score = computePenaltyScore(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  return {
    version: spec.version,
    size,
    mode,
    mask: bestMask,
    modules: bestModules,
  };
}

export interface QrSvgOptions {
  margin?: number;
  darkColor?: string;
  lightColor?: string;
  pixelSize?: number;
}

export function renderQrSvg(text: string, options: QrSvgOptions = {}): string {
  const qr = generateQrMatrix(text);
  const margin = options.margin ?? 2;
  const darkColor = options.darkColor ?? '#111827';
  const lightColor = options.lightColor ?? '#ffffff';
  const viewSize = qr.size + margin * 2;
  const sizeAttr = options.pixelSize ? ` width="${options.pixelSize}" height="${options.pixelSize}"` : '';

  const paths: string[] = [];
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r]![c]) {
        paths.push(`M${c + margin},${r + margin}h1v1h-1z`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" shape-rendering="crispEdges"${sizeAttr}><rect width="100%" height="100%" fill="${lightColor}"/><path fill="${darkColor}" d="${paths.join('')}"/></svg>`;
}
