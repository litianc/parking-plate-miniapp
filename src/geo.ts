import type { GeoPoint } from './types';

const PI = Math.PI;
const X_PI = (PI * 3000.0) / 180.0;
const A = 6378245.0;
const EE = 0.006693421622965943;

function outOfChina(lat: number, lng: number): boolean {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

function transformLat(x: number, y: number): number {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLng(x: number, y: number): number {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  return ret;
}

export function wgs84ToGcj02(wgsLat: number, wgsLng: number): { gcjLat: number; gcjLng: number } {
  if (outOfChina(wgsLat, wgsLng)) {
    return { gcjLat: wgsLat, gcjLng: wgsLng };
  }
  let dLat = transformLat(wgsLng - 105.0, wgsLat - 35.0);
  let dLng = transformLng(wgsLng - 105.0, wgsLat - 35.0);
  const radLat = (wgsLat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * PI);
  return {
    gcjLat: Number((wgsLat + dLat).toFixed(6)),
    gcjLng: Number((wgsLng + dLng).toFixed(6)),
  };
}

export function gcj02ToBd09(gcjLat: number, gcjLng: number): { bdLat: number; bdLng: number } {
  if (outOfChina(gcjLat, gcjLng)) {
    return { bdLat: gcjLat, bdLng: gcjLng };
  }
  const z = Math.sqrt(gcjLng * gcjLng + gcjLat * gcjLat) + 0.00002 * Math.sin(gcjLat * X_PI);
  const theta = Math.atan2(gcjLat, gcjLng) + 0.000003 * Math.cos(gcjLng * X_PI);
  return {
    bdLat: Number((z * Math.sin(theta) + 0.006).toFixed(6)),
    bdLng: Number((z * Math.cos(theta) + 0.0065).toFixed(6)),
  };
}

export function buildGeoPoint(wgsLat: number, wgsLng: number, accuracy?: number): GeoPoint | undefined {
  if (!Number.isFinite(wgsLat) || !Number.isFinite(wgsLng)) {
    return undefined;
  }
  if (wgsLat < -90 || wgsLat > 90 || wgsLng < -180 || wgsLng > 180) {
    return undefined;
  }
  const { gcjLat, gcjLng } = wgs84ToGcj02(wgsLat, wgsLng);
  const { bdLat, bdLng } = gcj02ToBd09(gcjLat, gcjLng);
  return {
    wgsLat: Number(wgsLat.toFixed(6)),
    wgsLng: Number(wgsLng.toFixed(6)),
    gcjLat,
    gcjLng,
    bdLat,
    bdLng,
    accuracy:
      typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy >= 0
        ? Math.round(accuracy)
        : undefined,
  };
}

export function buildBaiduMapsUrl(point: GeoPoint, label = '扫码求助位置'): string {
  const { bdLat, bdLng } =
    typeof point.bdLat === 'number' && typeof point.bdLng === 'number'
      ? { bdLat: point.bdLat, bdLng: point.bdLng }
      : gcj02ToBd09(point.gcjLat, point.gcjLng);
  const title = encodeURIComponent(label);
  return `https://api.map.baidu.com/marker?location=${bdLat},${bdLng}&title=${title}&content=${title}&output=html&coord_type=bd09ll&src=webapp.maskmove.car`;
}

export function buildAmapUrl(point: GeoPoint, label = '扫码求助位置'): string {
  const name = encodeURIComponent(label);
  return `https://uri.amap.com/marker?position=${point.gcjLng},${point.gcjLat}&name=${name}&coordinate=gaode&callnative=1`;
}

export function buildAppleMapsUrl(point: GeoPoint, label = '扫码求助位置'): string {
  const q = encodeURIComponent(label);
  return `https://maps.apple.com/?ll=${point.gcjLat},${point.gcjLng}&q=${q}`;
}
