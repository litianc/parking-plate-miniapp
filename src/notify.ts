import { buildAmapUrl, buildAppleMapsUrl, buildBaiduMapsUrl } from './geo';
import type {
  CarSettings,
  Env,
  MoveRequestRecord,
  NotifyChannelName,
  NotifyChannelResult,
  PushPlusFreeChannel,
} from './types';

const encoder = new TextEncoder();

function toStandardBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

/**
 * Validates outbound webhook URLs against SSRF / non-HTTPS leakage.
 * Only `https://` public hosts (or `http://127.0.0.1` / `http://localhost` in local dev) are permitted.
 */
export function isAllowedWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === 'http:') {
      return host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
    }
    if (parsed.protocol !== 'https:') {
      return false;
    }
    // Block cloud metadata & private LAN ranges on HTTPS
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '[::1]' ||
      host.startsWith('169.254.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Redacts URLs and long token-like strings from upstream error details
 * before persisting to KV or displaying in admin diagnostics.
 */
export function redactSensitiveDetail(detail: string): string {
  return detail
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[REDACTED_URL]')
    .replace(/(token|secret|sign|key|hook)[=/][A-Za-z0-9_\-.]{6,}/gi, '$1=[REDACTED]')
    .slice(0, 160);
}

/**
 * Feishu Custom Bot official signature spec:
 * key = `${timestamp}\n${secret}`, msg = "" -> HMAC-SHA256 -> Base64
 */
export async function buildFeishuSign(timestampSec: number | string, secret: string): Promise<string> {
  const stringToSign = `${timestampSec}\n${secret}`;
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(stringToSign),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new Uint8Array(0));
  return toStandardBase64(new Uint8Array(signature));
}

export interface NotificationContext {
  settings: CarSettings;
  request: MoveRequestRecord;
  confirmUrl: string;
  isTest?: boolean;
  isUrge?: boolean;
  isLocationUpdate?: boolean;
  allowPaidEscalation?: boolean;
}

function formatBeijingTime(ms: number): string {
  const d = new Date(ms + 8 * 60 * 60 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
}

export async function buildFeishuPayload(
  ctx: NotificationContext,
  feishuSecret?: string,
  timestampSec = Math.floor(Date.now() / 1000),
): Promise<Record<string, unknown>> {
  const { settings, request, confirmUrl, isTest, isUrge, isLocationUpdate } = ctx;
  const titlePrefix = isTest
    ? '【通道测试】'
    : isLocationUpdate
      ? '【📍位置补充】'
      : isUrge
        ? '【🔔二次加急】'
        : '';
  const headerTemplate = request.scenario === 'urgent' || isUrge ? 'red' : 'orange';

  const lines: string[] = [
    `**车辆**：${settings.carTitle}${settings.showPlate && settings.maskedPlate ? `（${settings.maskedPlate}）` : ''}`,
    `**场景**：${request.scenarioLabel}`,
    `**留言**：${request.note || '（未填写附加说明）'}`,
    `**定位校验**：${
      request.location
        ? `✅ 已附带现场定位（GCJ-02: ${request.location.gcjLat}, ${request.location.gcjLng}${
            request.location.accuracy ? ` · ±${request.location.accuracy}m` : ''
          }）`
        : '⚠️ 未获取到现场定位（手机未授权或地库弱信号）'
    }`,
  ];

  if (isLocationUpdate) {
    lines.push('**位置补充**：📍 扫码方设备定位已获取，请点击下方百度/高德地图查看车辆现场位置');
  }
  if (isUrge) {
    lines.push('**状态提醒**：⏰ 扫码方等待超过阈值仍未接单，已发起二次加急强呼！');
  }
  if (request.requesterPhone) {
    lines.push(`**对方回拨电话**：${request.requesterPhone}`);
  }
  lines.push(`**时间**：${formatBeijingTime(request.createdAt)}`);

  const actions: Record<string, unknown>[] = [
    {
      tag: 'button',
      text: { tag: 'plain_text', content: '🚀 一键接单 / 回复对方' },
      type: 'primary',
      url: confirmUrl,
    },
  ];

  if (request.location) {
    actions.push({
      tag: 'button',
      text: { tag: 'plain_text', content: '🗺️ 百度地图查看位置' },
      type: 'default',
      url: buildBaiduMapsUrl(request.location, settings.carTitle),
    });
    actions.push({
      tag: 'button',
      text: { tag: 'plain_text', content: '🧭 高德地图查看位置' },
      type: 'default',
      url: buildAmapUrl(request.location, settings.carTitle),
    });
  }

  const payload: Record<string, unknown> = {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: headerTemplate,
        title: {
          tag: 'plain_text',
          content: `${titlePrefix}${request.scenarioLabel} · ${settings.carTitle}`,
        },
      },
      elements: [
        {
          tag: 'div',
          text: {
            tag: 'lark_md',
            content: lines.join('\n'),
          },
        },
        {
          tag: 'action',
          actions,
        },
      ],
    },
  };

  if (feishuSecret && feishuSecret.trim()) {
    const tsStr = String(timestampSec);
    payload.timestamp = tsStr;
    payload.sign = await buildFeishuSign(tsStr, feishuSecret.trim());
  }

  return payload;
}

export function buildPushPlusPayload(
  ctx: NotificationContext,
  token: string,
  topic?: string,
  channel?: PushPlusFreeChannel,
): Record<string, string> {
  const { settings, request, confirmUrl, isTest, isUrge, isLocationUpdate } = ctx;
  const prefix = isTest ? '[测试] ' : isLocationUpdate ? '[📍位置补充] ' : isUrge ? '[二次加急] ' : '';
  const locTag = request.location ? ' · 📍带定位' : '';
  const title = `${prefix}${request.scenarioLabel} | ${settings.carTitle}${locTag}`;

  const mdLines: string[] = [
    `### ${title}`,
    `- **车辆**：${settings.carTitle}${settings.showPlate && settings.maskedPlate ? ` (${settings.maskedPlate})` : ''}`,
    `- **场景**：${request.scenarioLabel}`,
    `- **对方留言**：${request.note || '无附加留言'}`,
    `- **现场定位**：${
      request.location
        ? `✅ 已附带（${
            request.location.accuracy ? `精度 ±${request.location.accuracy}m，` : ''
          }BD-09: ${request.location.bdLat}, ${request.location.bdLng}）`
        : '⚠️ 未获取到定位（手机未授权或地库弱信号）'
    }`,
  ];

  if (isLocationUpdate) {
    mdLines.push('- **位置补充**：📍 已获取到扫码方设备位置，请点击下方地图导航查看');
  }
  if (isUrge) {
    mdLines.push('- **加急状态**：⏰ 对方等待后未见接单，已触发二次加急提醒');
  }
  if (request.requesterPhone) {
    mdLines.push(`- **对方回拨电话**：[${request.requesterPhone}](tel:${request.requesterPhone})`);
  }

  mdLines.push(`- **时间**：${formatBeijingTime(request.createdAt)}`);
  mdLines.push('');
  mdLines.push(`👉 **[点此进入车主/家人一键接单确认页](${confirmUrl})**`);

  if (request.location) {
    mdLines.push(
      `🗺️ **[百度地图查看现场位置](${buildBaiduMapsUrl(request.location, settings.carTitle)})** | **[高德地图查看位置](${buildAmapUrl(request.location, settings.carTitle)})** | [Apple 地图](${buildAppleMapsUrl(request.location, settings.carTitle)})`,
    );
  }

  const payload: Record<string, string> = {
    token: token.trim(),
    title,
    content: mdLines.join('\n'),
    template: 'markdown',
  };

  if (topic && topic.trim()) {
    payload.topic = topic.trim();
  }
  if (channel && channel !== 'wechat') {
    payload.channel = channel;
  }

  return payload;
}

/**
 * Strips emojis and unsafe characters for clear phone TTS / SMS delivery.
 */
function toPlainTtsText(raw: string): string {
  return raw.replace(/[^\u4e00-\u9fa5A-Za-z0-9，。、： ]/g, '').trim();
}

export function buildPushPlusEscalationPayload(
  ctx: NotificationContext,
  token: string,
  channel: 'voice' | 'sms',
  topic?: string,
): Record<string, string> {
  const { settings, request, confirmUrl } = ctx;
  const plainCar = toPlainTtsText(settings.carTitle) || '理想i8';

  if (channel === 'voice') {
    // PushPlus voice reads `title` aloud via TTS, so keep it concise (<= 32 chars) and emoji-free
    const voiceTitle = `${plainCar.slice(0, 8)}加急挪车提醒，扫码方已在车旁等待请查看微信或客户端`.slice(
      0,
      32,
    );
    const payload: Record<string, string> = {
      token: token.trim(),
      title: voiceTitle,
      content: '请打开微信或管理页查看挪车位置并接单',
      template: 'txt',
      channel: 'voice',
    };
    if (topic && topic.trim()) {
      payload.topic = topic.trim();
    }
    return payload;
  }

  const plainScenario = toPlainTtsText(request.scenarioLabel) || '挪车提醒';
  const plainNote = toPlainTtsText(request.note).slice(0, 40);
  const smsLines = [
    `车辆:${plainCar}`,
    `事由:${plainScenario}`,
    plainNote ? `留言:${plainNote}` : '',
    request.requesterPhone ? `对方电话:${request.requesterPhone}` : '',
    `接单页:${confirmUrl}`,
  ].filter(Boolean);

  const payload: Record<string, string> = {
    token: token.trim(),
    title: `${plainCar.slice(0, 8)}二次加急挪车提醒`,
    content: smsLines.join(' ').slice(0, 220),
    template: 'txt',
    channel: 'sms',
  };
  if (topic && topic.trim()) {
    payload.topic = topic.trim();
  }
  return payload;
}

export function buildBarkPayload(ctx: NotificationContext): Record<string, unknown> {
  const { settings, request, confirmUrl, isTest, isUrge, isLocationUpdate } = ctx;
  const prefix = isTest ? '[测试] ' : isLocationUpdate ? '[📍位置补充] ' : isUrge ? '[二次加急] ' : '';
  const bodyParts = [
    request.note || '请尽快查看并确认预计到达时间',
    request.location ? '📍已带定位' : '⏳无定位',
  ];
  if (request.requesterPhone) {
    bodyParts.push(`回拨:${request.requesterPhone}`);
  }
  return {
    title: `${prefix}${request.scenarioLabel} · ${settings.carTitle}`,
    body: bodyParts.join(' | '),
    group: '理想i8挪车',
    level: 'timeSensitive',
    url: confirmUrl,
  };
}

export function buildGenericWebhookPayload(ctx: NotificationContext): Record<string, unknown> {
  const { settings, request, confirmUrl, isTest, isUrge, isLocationUpdate } = ctx;
  return {
    event: isTest
      ? 'test_notification'
      : isLocationUpdate
        ? 'move_car_location_update'
        : isUrge
          ? 'move_car_urge'
          : 'move_car_request',
    isUrge: Boolean(isUrge),
    isLocationUpdate: Boolean(isLocationUpdate),
    carTitle: settings.carTitle,
    maskedPlate: settings.showPlate ? settings.maskedPlate : undefined,
    requestId: request.id,
    scenario: request.scenario,
    scenarioLabel: request.scenarioLabel,
    note: request.note,
    requesterPhone: request.requesterPhone,
    hasLocation: request.hasLocation,
    location: request.location,
    confirmUrl,
    baiduMapsUrl: request.location ? buildBaiduMapsUrl(request.location, settings.carTitle) : undefined,
    amapUrl: request.location ? buildAmapUrl(request.location, settings.carTitle) : undefined,
    createdAt: request.createdAt,
  };
}

async function postJson(
  url: string,
  body: unknown,
  timeoutMs = 6000,
): Promise<{ ok: boolean; detail: string }> {
  if (!isAllowedWebhookUrl(url)) {
    return { ok: false, detail: 'rejected_unsafe_webhook_url' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = (await res.text()).slice(0, 240);
    if (!res.ok) {
      return { ok: false, detail: redactSensitiveDetail(`HTTP ${res.status}: ${text}`) };
    }
    try {
      const parsed = JSON.parse(text) as { code?: number; msg?: string };
      if (typeof parsed.code === 'number' && parsed.code !== 0 && parsed.code !== 200) {
        return {
          ok: false,
          detail: redactSensitiveDetail(`code=${parsed.code} ${parsed.msg || ''}`.trim()),
        };
      }
    } catch {
      // Non-JSON 2xx response is still considered ok
    }
    return { ok: true, detail: 'sent' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'network_error';
    return { ok: false, detail: redactSensitiveDetail(msg) };
  } finally {
    clearTimeout(timer);
  }
}

export async function dispatchNotifications(
  env: Env,
  ctx: NotificationContext,
): Promise<NotifyChannelResult[]> {
  const jobs: Array<{
    channel: NotifyChannelName;
    promise: Promise<{ ok: boolean; detail: string }>;
  }> = [];

  if (env.FEISHU_WEBHOOK_URL && env.FEISHU_WEBHOOK_URL.trim()) {
    const feishuUrl = env.FEISHU_WEBHOOK_URL.trim();
    jobs.push({
      channel: 'feishu',
      promise: buildFeishuPayload(ctx, env.FEISHU_WEBHOOK_SECRET).then((payload) =>
        postJson(feishuUrl, payload),
      ),
    });
  }

  if (env.PUSHPLUS_TOKEN && env.PUSHPLUS_TOKEN.trim()) {
    const token = env.PUSHPLUS_TOKEN.trim();
    const topic = env.PUSHPLUS_TOPIC;
    const rawChannels: PushPlusFreeChannel[] = ctx.settings.pushplusChannels?.length
      ? ctx.settings.pushplusChannels
      : ['wechat'];
    const channels = Array.from(new Set<PushPlusFreeChannel>(rawChannels));

    for (const ch of channels) {
      const label: NotifyChannelName = ch === 'wechat' ? 'pushplus' : (`pushplus:${ch}` as NotifyChannelName);
      const payload = buildPushPlusPayload(ctx, token, topic, ch);
      jobs.push({
        channel: label,
        promise: postJson('https://www.pushplus.plus/send', payload),
      });
    }

    if (ctx.isUrge && ctx.allowPaidEscalation !== false) {
      const escMode = ctx.settings.escalationMode ?? 'voice';
      if (escMode === 'voice' || escMode === 'sms_and_voice') {
        jobs.push({
          channel: 'pushplus:voice',
          promise: postJson(
            'https://www.pushplus.plus/send',
            buildPushPlusEscalationPayload(ctx, token, 'voice', topic),
          ),
        });
      }
      if (escMode === 'sms' || escMode === 'sms_and_voice') {
        jobs.push({
          channel: 'pushplus:sms',
          promise: postJson(
            'https://www.pushplus.plus/send',
            buildPushPlusEscalationPayload(ctx, token, 'sms', topic),
          ),
        });
      }
    }
  }

  if (env.BARK_URL && env.BARK_URL.trim()) {
    const barkEndpoint = env.BARK_URL.trim().replace(/\/+$/, '');
    jobs.push({
      channel: 'bark',
      promise: postJson(barkEndpoint, buildBarkPayload(ctx)),
    });
  }

  if (env.GENERIC_WEBHOOK_URL && env.GENERIC_WEBHOOK_URL.trim()) {
    jobs.push({
      channel: 'webhook',
      promise: postJson(env.GENERIC_WEBHOOK_URL.trim(), buildGenericWebhookPayload(ctx)),
    });
  }

  if (jobs.length === 0) {
    return [];
  }

  const settled = await Promise.allSettled(jobs.map((j) => j.promise));
  return settled.map((item, idx) => {
    const channel = jobs[idx]!.channel;
    if (item.status === 'fulfilled') {
      return { channel, ok: item.value.ok, detail: item.value.detail };
    }
    const reasonMsg = item.reason instanceof Error ? item.reason.message : 'unexpected_error';
    return {
      channel,
      ok: false,
      detail: redactSensitiveDetail(reasonMsg),
    };
  });
}
