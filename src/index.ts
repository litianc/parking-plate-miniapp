import {
  applyEvolutionSync,
  checkFeedbackRateLimit,
  createDisabledEvolutionBoardPayload,
  getPendingFeedbackIds,
  getPublicEvolutionBoardPayload,
  listPendingEvolutionData,
  saveFeedbackSubmission,
  validateEvolutionSyncPayload,
  validateFeedbackSubmissionInput,
  verifyFeedbackFormTicket,
} from './feedback';
import { syncFeedbackSubmissionToFeishu } from './feishu-bitable';
import { buildGeoPoint } from './geo';
import { LANDING_VIDEO, serveLandingVideo } from './landing-video';
import { dispatchNotifications } from './notify';
import { renderQrSvg } from './qrcode';
import {
  blockDevice,
  buildAdminSessionCookie,
  buildClearAdminCookie,
  checkAdminLoginAllowed,
  checkDeviceAllowed,
  clearAdminLoginFailures,
  computeDeviceHash,
  constantTimeEqualStrings,
  createAdminSessionToken,
  generateRandomToken,
  isAdminAuthorized,
  isDeviceBlocked,
  listBlockedDevices,
  readBoundedJsonBody,
  recordAdminLoginFailure,
  recordDeviceSend,
  sanitizeMultilineText,
  sanitizeSingleLineText,
  unblockDevice,
  verifySameOriginRequest,
} from './security';
import {
  consumeDailyPaidEscalationQuota,
  createDelayTicket,
  getOrInitSettings,
  getRequestRecord,
  listRecentRequests,
  rotatePlateToken,
  sanitizePushPlusChannels,
  saveRequestRecord,
  saveSettings,
  toPublicRequestStatus,
  updateRequestRecord,
  verifyDelayTicket,
} from './store';
import {
  PUSHPLUS_ESCALATION_MODES,
  SCENARIO_MAP,
  type CarSettings,
  type Env,
  type MoveRequestRecord,
  type OwnerMode,
  type PushPlusEscalationMode,
  type ResponderRole,
  type ScenarioCode,
} from './types';
import { renderAdminDashboardPage, renderAdminLoginPage } from './views/admin';
import { type EvolutionBootstrapPayload, renderEvolutionPage } from './views/evolution';
import { renderDemoOwnerPage, renderDemoRequesterPage, renderLandingPage } from './views/landing';
import { renderOwnerConfirmPage } from './views/owner';
import { renderMinimal404Html, renderRequesterPage } from './views/requester';

const STRICT_HTML_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

const STRICT_SCAN_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

const STRICT_DEMO_HOST_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

const STRICT_DEMO_FRAME_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'self'; base-uri 'none'; form-action 'self'";

const PERMISSIONS_DENY_ALL = 'geolocation=(), camera=(), microphone=(), payment=(), usb=()';
const PERMISSIONS_SCAN_PAGE = 'geolocation=(self), camera=(), microphone=(), payment=(), usb=()';
const STRICT_NO_STORE_CACHE_CONTROL = 'no-store, no-cache, must-revalidate';
const PUBLIC_STATIC_CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=3600';

function buildSecurityHeaders(
  requestUrl: string,
  extraHeaders: Record<string, string> = {},
): Record<string, string> {
  const isHttps = requestUrl.startsWith('https://');
  return {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    'permissions-policy': PERMISSIONS_DENY_ALL,
    'cache-control': STRICT_NO_STORE_CACHE_CONTROL,
    ...(isHttps ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' } : {}),
    ...extraHeaders,
  };
}

function htmlResponse(
  requestUrl: string,
  html: string,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(html, {
    status,
    headers: buildSecurityHeaders(requestUrl, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': STRICT_HTML_CSP,
      ...extraHeaders,
    }),
  });
}

function jsonResponse(
  requestUrl: string,
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: buildSecurityHeaders(requestUrl, {
      'content-type': 'application/json; charset=utf-8',
      ...extraHeaders,
    }),
  });
}

function notFoundResponse(request: Request): Response {
  const accept = request.headers.get('accept') || '';
  const url = new URL(request.url);
  if (
    url.pathname.startsWith('/api/') ||
    (accept.includes('application/json') && !accept.includes('text/html'))
  ) {
    return jsonResponse(request.url, { ok: false, message: 'Not Found' }, 404);
  }
  return htmlResponse(request.url, renderMinimal404Html(), 404);
}

function resolveBaseUrl(request: Request, env: Env): string {
  const configured = env.PUBLIC_BASE_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  const u = new URL(request.url);
  const isLocal = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  const proto = isLocal ? u.protocol : 'https:';
  return `${proto}//${u.host}`;
}

function isValidScenario(val: unknown): val is ScenarioCode {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(SCENARIO_MAP, val);
}

function isValidOwnerMode(val: unknown): val is OwnerMode {
  return val === 'active' || val === 'quick_back' || val === 'dnd';
}

function isValidEscalationMode(val: unknown): val is PushPlusEscalationMode {
  return typeof val === 'string' && (PUSHPLUS_ESCALATION_MODES as readonly string[]).includes(val);
}

function maskContactForAdmin(raw?: string): string | undefined {
  const s = raw?.trim();
  if (!s) return undefined;
  if (s.length >= 7) {
    return `${s.slice(0, 3)}****${s.slice(-4)}`;
  }
  return '已配置';
}

function publicStatusFor(env: Env, settings: CarSettings, record: MoveRequestRecord) {
  const contactConfigured = Boolean(env.FALLBACK_OWNER_CONTACT?.trim());
  return toPublicRequestStatus(record, {
    contactConfigured,
    fallbackAvailable: contactConfigured && settings.fallbackPhoneEnabled,
    fallbackAfterUrgeSeconds: settings.fallbackAfterUrgeSeconds,
  });
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

async function authorizeEvolutionRequest(
  request: Request,
  env: Env,
): Promise<'unconfigured' | 'bearer' | 'cookie' | 'unauthorized'> {
  const evoToken = env.EVOLUTION_API_TOKEN?.trim();
  const adminPwd = env.ADMIN_PASSWORD?.trim();
  if (!evoToken && !adminPwd) {
    return 'unconfigured';
  }

  const authHeader = request.headers.get('authorization');
  if (authHeader) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    const candidate = match?.[1]?.trim();
    if (evoToken && candidate && (await constantTimeEqualStrings(candidate, evoToken))) {
      return 'bearer';
    }
    return 'unauthorized';
  }

  if (await isAdminAuthorized(request, env)) {
    return 'cookie';
  }
  return 'unauthorized';
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    try {
      const url = new URL(request.url);
      const { pathname } = url;
      const method = request.method.toUpperCase();

      if ((method === 'GET' || method === 'HEAD') && pathname === LANDING_VIDEO && env.ASSETS) {
        return await serveLandingVideo(request, env.ASSETS);
      }

      // Reject non-GET/POST methods explicitly
      if (method !== 'GET' && method !== 'POST') {
        if (pathname.startsWith('/api/')) {
          return jsonResponse(
            request.url,
            { ok: false, code: 'METHOD_NOT_ALLOWED', message: '不支持的请求方法' },
            405,
            {
              allow: 'GET, POST',
            },
          );
        }
        return htmlResponse(request.url, renderMinimal404Html(), 404);
      }

      // Enforce Same-Origin / CSRF verification on ALL POST mutations
      if (method === 'POST') {
        const csrfCheck = verifySameOriginRequest(request, env);
        if (!csrfCheck.ok) {
          return jsonResponse(
            request.url,
            { ok: false, code: csrfCheck.code, message: csrfCheck.message },
            csrfCheck.status,
          );
        }
      }

      // 1. Root landing showcase & isolated latest-code Mock Demo workbench (zero KV / secret exposure)
      if (method === 'GET' && pathname === '/') {
        return htmlResponse(request.url, renderLandingPage('landing', resolveBaseUrl(request, env)), 200, {
          'content-security-policy': `${STRICT_DEMO_HOST_CSP}; media-src 'self'`,
          'cache-control': PUBLIC_STATIC_CACHE_CONTROL,
        });
      }

      if (method === 'GET' && pathname === '/demo') {
        return htmlResponse(request.url, renderLandingPage('demo', resolveBaseUrl(request, env)), 200, {
          'content-security-policy': STRICT_DEMO_HOST_CSP,
          'cache-control': PUBLIC_STATIC_CACHE_CONTROL,
        });
      }

      if (method === 'GET' && pathname === '/demo/requester') {
        return htmlResponse(request.url, renderDemoRequesterPage(), 200, {
          'content-security-policy': STRICT_DEMO_FRAME_CSP,
          'x-frame-options': 'SAMEORIGIN',
          'cache-control': PUBLIC_STATIC_CACHE_CONTROL,
        });
      }

      if (method === 'GET' && pathname === '/demo/owner') {
        return htmlResponse(request.url, renderDemoOwnerPage(url.searchParams), 200, {
          'content-security-policy': STRICT_DEMO_FRAME_CSP,
          'x-frame-options': 'SAMEORIGIN',
          'cache-control': PUBLIC_STATIC_CACHE_CONTROL,
        });
      }

      // 1a. Public Evolution Board & User Feedback (physically isolated from MOVE_CAR_KV)
      if (method === 'GET' && pathname === '/evolution') {
        const board = env.FEEDBACK_KV
          ? await getPublicEvolutionBoardPayload(env.FEEDBACK_KV)
          : createDisabledEvolutionBoardPayload();
        const bootstrap: EvolutionBootstrapPayload = {
          ok: true,
          ...board,
        };
        return htmlResponse(request.url, renderEvolutionPage(bootstrap));
      }

      if (method === 'GET' && pathname === '/api/feedback/public') {
        if (!env.FEEDBACK_KV) {
          return jsonResponse(request.url, {
            ok: true,
            ...createDisabledEvolutionBoardPayload(),
          });
        }
        const board = await getPublicEvolutionBoardPayload(env.FEEDBACK_KV);
        return jsonResponse(request.url, {
          ok: true,
          ...board,
        });
      }

      if (method === 'POST' && pathname === '/api/feedback') {
        if (!env.FEEDBACK_KV) {
          return jsonResponse(
            request.url,
            { ok: false, code: 'FEEDBACK_DISABLED', message: '公开反馈看板暂未启用，欢迎前往 GitHub 提交' },
            503,
          );
        }

        const parsed = await readBoundedJsonBody<Record<string, unknown>>(request);
        if (!parsed.ok) {
          return jsonResponse(
            request.url,
            { ok: false, code: parsed.code, message: parsed.message },
            parsed.status,
          );
        }

        const body = parsed.data;
        const honeypot = typeof body.website === 'string' ? body.website.trim() : '';
        if (honeypot.length > 0) {
          const pendingIds = await getPendingFeedbackIds(env.FEEDBACK_KV);
          return jsonResponse(request.url, {
            ok: true,
            feedbackId: 'fb_received',
            pendingCount: pendingIds.length,
          });
        }

        const now = Date.now();
        const ticketCheck = await verifyFeedbackFormTicket(env.FEEDBACK_KV, body.formTicket, now);
        if (!ticketCheck.ok) {
          if (ticketCheck.reason === 'too_fast') {
            return jsonResponse(
              request.url,
              {
                ok: false,
                code: 'FORM_TOO_FAST',
                waitSeconds: ticketCheck.waitSeconds,
                message: `提交过快，请至少停留 3 秒后再提交（还需 ${ticketCheck.waitSeconds} 秒）`,
              },
              425,
              { 'retry-after': String(ticketCheck.waitSeconds) },
            );
          }
          return jsonResponse(
            request.url,
            {
              ok: false,
              code: 'INVALID_FORM_TICKET',
              message: '表单安全票据无效或已过期，请刷新页面后重试',
            },
            400,
          );
        }

        const deviceHash = await computeDeviceHash(request);
        const rateCheck = await checkFeedbackRateLimit(env.FEEDBACK_KV, deviceHash, now);
        if (!rateCheck.allowed) {
          return jsonResponse(
            request.url,
            {
              ok: false,
              code: rateCheck.code,
              ...(rateCheck.retryAfter ? { retryAfter: rateCheck.retryAfter } : {}),
              message: rateCheck.message,
            },
            rateCheck.status,
            rateCheck.retryAfter ? { 'retry-after': String(rateCheck.retryAfter) } : {},
          );
        }

        const validated = validateFeedbackSubmissionInput(body);
        if (!validated.ok) {
          return jsonResponse(
            request.url,
            { ok: false, code: 'INVALID_FEEDBACK', message: validated.message },
            400,
          );
        }

        const { submission, pendingCount } = await saveFeedbackSubmission(
          env.FEEDBACK_KV,
          validated.data,
          deviceHash,
          rateCheck.state,
          now,
        );
        if (ctx && typeof ctx.waitUntil === 'function') {
          ctx.waitUntil(syncFeedbackSubmissionToFeishu(env, submission));
        }
        return jsonResponse(request.url, {
          ok: true,
          feedbackId: submission.id,
          pendingCount,
        });
      }

      if (method === 'GET' && pathname === '/api/evolution/pending') {
        if (!env.FEEDBACK_KV) {
          return jsonResponse(
            request.url,
            { ok: false, code: 'FEEDBACK_DISABLED', message: '服务端尚未绑定 FEEDBACK_KV' },
            503,
          );
        }
        const evoAuth = await authorizeEvolutionRequest(request, env);
        if (evoAuth === 'unconfigured') {
          return jsonResponse(
            request.url,
            {
              ok: false,
              code: 'EVOLUTION_AUTH_UNCONFIGURED',
              message: '服务端尚未配置 EVOLUTION_API_TOKEN 或 ADMIN_PASSWORD',
            },
            503,
          );
        }
        if (evoAuth === 'unauthorized') {
          return jsonResponse(
            request.url,
            { ok: false, code: 'UNAUTHORIZED', message: '未授权访问进化同步接口' },
            401,
          );
        }
        const data = await listPendingEvolutionData(env.FEEDBACK_KV);
        return jsonResponse(request.url, {
          ok: true,
          ...data,
        });
      }

      if (method === 'POST' && pathname === '/api/evolution/sync') {
        if (!env.FEEDBACK_KV) {
          return jsonResponse(
            request.url,
            { ok: false, code: 'FEEDBACK_DISABLED', message: '服务端尚未绑定 FEEDBACK_KV' },
            503,
          );
        }
        const evoAuth = await authorizeEvolutionRequest(request, env);
        if (evoAuth === 'unconfigured') {
          return jsonResponse(
            request.url,
            {
              ok: false,
              code: 'EVOLUTION_AUTH_UNCONFIGURED',
              message: '服务端尚未配置 EVOLUTION_API_TOKEN 或 ADMIN_PASSWORD',
            },
            503,
          );
        }
        if (evoAuth === 'unauthorized') {
          return jsonResponse(
            request.url,
            { ok: false, code: 'UNAUTHORIZED', message: '未授权访问进化同步接口' },
            401,
          );
        }

        const parsed = await readBoundedJsonBody<Record<string, unknown>>(request);
        if (!parsed.ok) {
          return jsonResponse(
            request.url,
            { ok: false, code: parsed.code, message: parsed.message },
            parsed.status,
          );
        }

        const now = Date.now();
        const validated = validateEvolutionSyncPayload(parsed.data, now);
        if (!validated.ok) {
          return jsonResponse(
            request.url,
            { ok: false, code: 'INVALID_SYNC_PAYLOAD', message: validated.message },
            400,
          );
        }

        const synced = await applyEvolutionSync(env.FEEDBACK_KV, validated.data, now);
        return jsonResponse(request.url, {
          ok: true,
          ...synced,
        });
      }

      // 2. Secret scan page: GET /c/:plateToken
      if (method === 'GET' && pathname.startsWith('/c/')) {
        const token = decodeURIComponent(pathname.slice(3));
        if (!token || token.includes('/') || token.length > 128) {
          return htmlResponse(request.url, renderMinimal404Html(), 404);
        }
        const settings = await getOrInitSettings(env);
        const matched = await constantTimeEqualStrings(token, settings.plateToken);
        if (!matched) {
          return htmlResponse(request.url, renderMinimal404Html(), 404);
        }
        const delayTicket = await createDelayTicket(env.MOVE_CAR_KV, settings.plateToken);
        const fallbackEnabled = Boolean(env.FALLBACK_OWNER_CONTACT?.trim()) && settings.fallbackPhoneEnabled;
        return htmlResponse(request.url, renderRequesterPage(settings, delayTicket, fallbackEnabled), 200, {
          'content-security-policy': STRICT_SCAN_CSP,
          'permissions-policy': PERMISSIONS_SCAN_PAGE,
        });
      }

      // 3. Requester submit notification: POST /api/notify
      if (method === 'POST' && pathname === '/api/notify') {
        const parsed = await readBoundedJsonBody<{
          plateToken?: unknown;
          scenario?: unknown;
          note?: unknown;
          requesterPhone?: unknown;
          lat?: unknown;
          lng?: unknown;
          accuracy?: unknown;
          delayTicket?: unknown;
        }>(request);

        if (!parsed.ok) {
          return jsonResponse(
            request.url,
            { ok: false, code: parsed.code, message: parsed.message },
            parsed.status,
          );
        }

        const body = parsed.data;
        if (typeof body.plateToken !== 'string' || !body.plateToken || body.plateToken.length > 128) {
          return jsonResponse(request.url, { ok: false, message: '请求参数不完整' }, 400);
        }

        const settings = await getOrInitSettings(env);
        const validPlate = await constantTimeEqualStrings(body.plateToken, settings.plateToken);
        if (!validPlate) {
          return jsonResponse(request.url, { ok: false, message: '码牌链接不存在或已失效' }, 404);
        }

        const deviceHash = await computeDeviceHash(request);
        const allowCheck = await checkDeviceAllowed(env.MOVE_CAR_KV, deviceHash, settings);
        if (!allowCheck.allowed) {
          return jsonResponse(
            request.url,
            {
              ok: false,
              code: allowCheck.code,
              retryAfter: allowCheck.retryAfter,
              message: allowCheck.message,
            },
            allowCheck.status,
            allowCheck.retryAfter ? { 'retry-after': String(allowCheck.retryAfter) } : {},
          );
        }

        const requesterPhone = sanitizeSingleLineText(body.requesterPhone, 24);
        if (requesterPhone && !/^[0-9+\-\s]{6,20}$/.test(requesterPhone)) {
          return jsonResponse(request.url, { ok: false, message: '回拨电话格式无效，请检查或留空' }, 400);
        }

        const geo =
          typeof body.lat === 'number' && typeof body.lng === 'number'
            ? buildGeoPoint(body.lat, body.lng, typeof body.accuracy === 'number' ? body.accuracy : undefined)
            : undefined;

        // Enforce server-side countdown delay when no GPS location is attached
        if (!geo && settings.noLocDelaySeconds > 0) {
          const delayTicketStr = typeof body.delayTicket === 'string' ? body.delayTicket : undefined;
          const delayCheck = await verifyDelayTicket(
            env.MOVE_CAR_KV,
            settings.plateToken,
            delayTicketStr,
            settings.noLocDelaySeconds,
          );
          if (!delayCheck.ok) {
            const freshTicket =
              delayTicketStr && delayCheck.waitSeconds < settings.noLocDelaySeconds
                ? undefined
                : await createDelayTicket(env.MOVE_CAR_KV, settings.plateToken);
            return jsonResponse(
              request.url,
              {
                ok: false,
                code: 'NO_LOC_DELAY_REQUIRED',
                waitSeconds: delayCheck.waitSeconds,
                ...(freshTicket ? { delayTicket: freshTicket } : {}),
                message: `未附带现场定位，防误触倒计时还需等待 ${delayCheck.waitSeconds} 秒`,
              },
              425,
            );
          }
        }

        const scenario: ScenarioCode = isValidScenario(body.scenario) ? body.scenario : 'blocked';
        const note = sanitizeMultilineText(body.note, 160);
        const now = Date.now();

        const record: MoveRequestRecord = {
          id: `req_${generateRandomToken(12)}`,
          confirmToken: generateRandomToken(18),
          plateTokenSnapshot: settings.plateToken,
          scenario,
          scenarioLabel: SCENARIO_MAP[scenario],
          note,
          ...(requesterPhone ? { requesterPhone } : {}),
          ...(geo ? { location: geo } : {}),
          hasLocation: Boolean(geo),
          deviceHash,
          status: 'pending',
          createdAt: now,
          updatedAt: now,
        };

        await Promise.all([
          recordDeviceSend(env.MOVE_CAR_KV, deviceHash, settings, now),
          saveRequestRecord(env.MOVE_CAR_KV, record),
        ]);

        const baseUrl = resolveBaseUrl(request, env);
        const confirmUrl = `${baseUrl}/r/${encodeURIComponent(record.id)}?t=${encodeURIComponent(record.confirmToken)}`;
        const notifyResults = await dispatchNotifications(env, {
          settings,
          request: record,
          confirmUrl,
        });

        record.notifyResults = notifyResults;
        await updateRequestRecord(env.MOVE_CAR_KV, record);

        const nextDelayTicket = await createDelayTicket(env.MOVE_CAR_KV, settings.plateToken);

        return jsonResponse(request.url, {
          ok: true,
          requestId: record.id,
          status: record.status,
          nextDelayTicket,
        });
      }

      // 3a. Late-arriving GPS supplement from same scan device: POST /api/location
      if (method === 'POST' && pathname === '/api/location') {
        const parsed = await readBoundedJsonBody<{
          requestId?: unknown;
          plateToken?: unknown;
          lat?: unknown;
          lng?: unknown;
          accuracy?: unknown;
        }>(request);
        if (!parsed.ok) {
          return jsonResponse(
            request.url,
            { ok: false, code: parsed.code, message: parsed.message },
            parsed.status,
          );
        }

        const { requestId, plateToken, lat, lng, accuracy } = parsed.data;
        if (
          typeof requestId !== 'string' ||
          typeof plateToken !== 'string' ||
          !requestId ||
          !plateToken ||
          plateToken.length > 128
        ) {
          return jsonResponse(request.url, { ok: false, message: '请求参数不完整' }, 400);
        }

        const settings = await getOrInitSettings(env);
        const validPlate = await constantTimeEqualStrings(plateToken, settings.plateToken);
        if (!validPlate) {
          return jsonResponse(request.url, { ok: false, message: '码牌链接不存在或已失效' }, 404);
        }

        const deviceHash = await computeDeviceHash(request);
        if (await isDeviceBlocked(env.MOVE_CAR_KV, deviceHash)) {
          return jsonResponse(
            request.url,
            {
              ok: false,
              code: 'BLOCKED',
              message: '该设备已被车主限制发送提醒，如有误判请联系现场物业协助。',
            },
            403,
          );
        }

        const record = await getRequestRecord(env.MOVE_CAR_KV, requestId);
        if (!record) {
          return jsonResponse(request.url, { ok: false, message: '请求记录不存在或已过期' }, 404);
        }

        const sameDevice = await constantTimeEqualStrings(deviceHash, record.deviceHash);
        if (!sameDevice) {
          return jsonResponse(
            request.url,
            { ok: false, code: 'DEVICE_MISMATCH', message: '仅限原扫码设备补充位置信息' },
            403,
          );
        }

        if (record.status !== 'pending' && record.status !== 'claimed') {
          return jsonResponse(
            request.url,
            { ok: false, code: 'ALREADY_HANDLED', message: '请求已结束，无需补充位置' },
            409,
          );
        }

        if (record.location) {
          return jsonResponse(request.url, { ok: true, alreadyAttached: true, hasLocation: true });
        }

        const geo =
          typeof lat === 'number' && typeof lng === 'number'
            ? buildGeoPoint(lat, lng, typeof accuracy === 'number' ? accuracy : undefined)
            : undefined;
        if (!geo) {
          return jsonResponse(request.url, { ok: false, message: '无效的位置坐标' }, 400);
        }

        record.location = geo;
        record.hasLocation = true;
        record.updatedAt = Date.now();
        await updateRequestRecord(env.MOVE_CAR_KV, record);

        const baseUrl = resolveBaseUrl(request, env);
        const confirmUrl = `${baseUrl}/r/${encodeURIComponent(record.id)}?t=${encodeURIComponent(record.confirmToken)}`;
        const locResults = await dispatchNotifications(env, {
          settings,
          request: record,
          confirmUrl,
          isLocationUpdate: true,
        });

        record.notifyResults = [...(record.notifyResults || []), ...locResults];
        record.updatedAt = Date.now();
        await updateRequestRecord(env.MOVE_CAR_KV, record);

        return jsonResponse(request.url, { ok: true, hasLocation: true });
      }

      // 3b. Requester 1-time 60s unacknowledged escalation: POST /api/urge
      if (method === 'POST' && pathname === '/api/urge') {
        const parsed = await readBoundedJsonBody<{ requestId?: unknown; plateToken?: unknown }>(request);
        if (!parsed.ok) {
          return jsonResponse(
            request.url,
            { ok: false, code: parsed.code, message: parsed.message },
            parsed.status,
          );
        }

        const { requestId, plateToken } = parsed.data;
        if (
          typeof requestId !== 'string' ||
          typeof plateToken !== 'string' ||
          !requestId ||
          !plateToken ||
          plateToken.length > 128
        ) {
          return jsonResponse(request.url, { ok: false, message: '请求参数不完整' }, 400);
        }

        const settings = await getOrInitSettings(env);
        const validPlate = await constantTimeEqualStrings(plateToken, settings.plateToken);
        if (!validPlate) {
          return jsonResponse(request.url, { ok: false, message: '码牌链接不存在或已失效' }, 404);
        }

        const deviceHash = await computeDeviceHash(request);
        if (await isDeviceBlocked(env.MOVE_CAR_KV, deviceHash)) {
          return jsonResponse(
            request.url,
            {
              ok: false,
              code: 'BLOCKED',
              message: '该设备已被车主限制发送提醒，如有误判请联系现场物业协助。',
            },
            403,
          );
        }

        const record = await getRequestRecord(env.MOVE_CAR_KV, requestId);
        if (!record) {
          return jsonResponse(request.url, { ok: false, message: '请求记录不存在或已过期' }, 404);
        }

        if (record.status !== 'pending') {
          return jsonResponse(
            request.url,
            { ok: false, code: 'ALREADY_HANDLED', message: '车主已接单或处理完成，无需重复催促' },
            409,
          );
        }

        if (record.urgedAt) {
          return jsonResponse(
            request.url,
            { ok: false, code: 'ALREADY_URGED', message: '每单仅限发起一次二次加急强呼，请稍候车主赶来' },
            429,
          );
        }

        const now = Date.now();
        const urgeAfterSec = Math.max(15, settings.urgeAfterSeconds);
        const requiredMs = urgeAfterSec * 1000 - 2000;
        const elapsedMs = now - record.createdAt;
        if (elapsedMs < requiredMs) {
          const waitSeconds = Math.max(1, Math.ceil((urgeAfterSec * 1000 - elapsedMs) / 1000));
          return jsonResponse(
            request.url,
            {
              ok: false,
              code: 'URGE_TOO_EARLY',
              waitSeconds,
              message: `距离首次呼叫还未满 ${urgeAfterSec} 秒，请再等待 ${waitSeconds} 秒`,
            },
            425,
          );
        }

        const allowPaidEscalation =
          settings.escalationMode !== 'free_only'
            ? await consumeDailyPaidEscalationQuota(env.MOVE_CAR_KV, now)
            : false;

        record.urgedAt = now;
        record.urgeCount = (record.urgeCount || 0) + 1;
        record.updatedAt = now;

        const baseUrl = resolveBaseUrl(request, env);
        const confirmUrl = `${baseUrl}/r/${encodeURIComponent(record.id)}?t=${encodeURIComponent(record.confirmToken)}`;
        const urgeResults = await dispatchNotifications(env, {
          settings,
          request: record,
          confirmUrl,
          isUrge: true,
          allowPaidEscalation,
        });

        record.notifyResults = [...(record.notifyResults || []), ...urgeResults];
        await updateRequestRecord(env.MOVE_CAR_KV, record);

        return jsonResponse(request.url, {
          ok: true,
          urgedAt: now,
          paidEscalationTriggered: allowPaidEscalation,
          request: publicStatusFor(env, settings, record),
        });
      }

      // 3c. Stage 3: Unlock owner fallback contact 5 minutes after urge if still pending: POST /api/fallback-contact
      if (method === 'POST' && pathname === '/api/fallback-contact') {
        const parsed = await readBoundedJsonBody<{ requestId?: unknown; plateToken?: unknown }>(request);
        if (!parsed.ok) {
          return jsonResponse(
            request.url,
            { ok: false, code: parsed.code, message: parsed.message },
            parsed.status,
          );
        }

        const { requestId, plateToken } = parsed.data;
        if (
          typeof requestId !== 'string' ||
          typeof plateToken !== 'string' ||
          !requestId ||
          !plateToken ||
          plateToken.length > 128
        ) {
          return jsonResponse(request.url, { ok: false, message: '请求参数不完整' }, 400);
        }

        const settings = await getOrInitSettings(env);
        const validPlate = await constantTimeEqualStrings(plateToken, settings.plateToken);
        if (!validPlate) {
          return jsonResponse(request.url, { ok: false, message: '码牌链接不存在或已失效' }, 404);
        }

        const deviceHash = await computeDeviceHash(request);
        if (await isDeviceBlocked(env.MOVE_CAR_KV, deviceHash)) {
          return jsonResponse(
            request.url,
            {
              ok: false,
              code: 'BLOCKED',
              message: '该设备已被车主限制发送提醒，如有误判请联系现场物业协助。',
            },
            403,
          );
        }

        const record = await getRequestRecord(env.MOVE_CAR_KV, requestId);
        if (!record) {
          return jsonResponse(request.url, { ok: false, message: '请求记录不存在或已过期' }, 404);
        }

        const fallbackContact = env.FALLBACK_OWNER_CONTACT?.trim() || '';
        const now = Date.now();
        if (record.status === 'claimed' && record.contactSharedByOwner === true) {
          const activeContact = record.sharedContactOverride?.trim() || fallbackContact;
          if (!activeContact) {
            return jsonResponse(
              request.url,
              { ok: false, code: 'FALLBACK_DISABLED', message: '车主暂未配置应急联系电话' },
              403,
            );
          }
          if (!record.fallbackUnlockedAt) {
            record.fallbackUnlockedAt = now;
            record.updatedAt = now;
            await updateRequestRecord(env.MOVE_CAR_KV, record);
          }
          return jsonResponse(request.url, {
            ok: true,
            contactPhone: activeContact,
            sharedByOwner: true,
            unlockedAt: record.fallbackUnlockedAt,
            request: publicStatusFor(env, settings, record),
          });
        }

        if (!settings.fallbackPhoneEnabled || !fallbackContact) {
          return jsonResponse(
            request.url,
            { ok: false, code: 'FALLBACK_DISABLED', message: '车主暂未开启超时应急电话兜底' },
            403,
          );
        }

        if (record.status !== 'pending') {
          return jsonResponse(
            request.url,
            { ok: false, code: 'ALREADY_HANDLED', message: '车主已接单或处理完成，无需应急电话' },
            409,
          );
        }

        if (typeof record.urgedAt !== 'number') {
          return jsonResponse(
            request.url,
            { ok: false, code: 'URGE_REQUIRED_FIRST', message: '请先发起二次加急叫醒车主，超时无反馈后再试' },
            403,
          );
        }

        const fallbackDelaySec = Math.max(30, settings.fallbackAfterUrgeSeconds);
        const requiredMs = fallbackDelaySec * 1000 - 2000;
        const elapsedMs = now - record.urgedAt;
        if (elapsedMs < requiredMs) {
          const waitSeconds = Math.max(1, Math.ceil((fallbackDelaySec * 1000 - elapsedMs) / 1000));
          return jsonResponse(
            request.url,
            {
              ok: false,
              code: 'FALLBACK_TOO_EARLY',
              waitSeconds,
              message: `电话叫醒后还需等待 ${waitSeconds} 秒无反馈才可解锁应急电话`,
            },
            425,
          );
        }

        if (!record.fallbackUnlockedAt) {
          record.fallbackUnlockedAt = now;
          record.updatedAt = now;
          await updateRequestRecord(env.MOVE_CAR_KV, record);
        }

        return jsonResponse(request.url, {
          ok: true,
          contactPhone: fallbackContact,
          sharedByOwner: false,
          unlockedAt: record.fallbackUnlockedAt,
          request: publicStatusFor(env, settings, record),
        });
      }

      // 4. Requester live status polling: GET /api/status/:requestId
      if (method === 'GET' && pathname.startsWith('/api/status/')) {
        const requestId = decodeURIComponent(pathname.slice('/api/status/'.length));
        const [record, settings] = await Promise.all([
          getRequestRecord(env.MOVE_CAR_KV, requestId),
          getOrInitSettings(env),
        ]);
        if (!record) {
          return jsonResponse(request.url, { ok: false, message: '请求不存在或已过期' }, 404);
        }
        return jsonResponse(request.url, {
          ok: true,
          request: publicStatusFor(env, settings, record),
        });
      }

      // 5. Owner / Family Co-Owner one-click confirm page: GET /r/:requestId?t=:confirmToken
      if (method === 'GET' && pathname.startsWith('/r/')) {
        const requestId = decodeURIComponent(pathname.slice(3));
        const token = url.searchParams.get('t') || '';
        if (!requestId || !token || token.length > 128) {
          return htmlResponse(request.url, renderMinimal404Html(), 404);
        }
        const record = await getRequestRecord(env.MOVE_CAR_KV, requestId);
        if (!record) {
          return htmlResponse(request.url, renderMinimal404Html(), 404);
        }
        const valid = await constantTimeEqualStrings(token, record.confirmToken);
        if (!valid) {
          return htmlResponse(request.url, renderMinimal404Html(), 404);
        }
        const settings = await getOrInitSettings(env);
        return htmlResponse(
          request.url,
          renderOwnerConfirmPage(settings, record, token, maskContactForAdmin(env.FALLBACK_OWNER_CONTACT)),
        );
      }

      // 6. Owner / Family response API: POST /api/owner/respond
      if (method === 'POST' && pathname === '/api/owner/respond') {
        const parsed = await readBoundedJsonBody<{
          requestId?: unknown;
          token?: unknown;
          action?: unknown;
          claimedBy?: unknown;
          eta?: unknown;
          ownerReply?: unknown;
          shareContact?: unknown;
          shareContactPhone?: unknown;
          reason?: unknown;
        }>(request);

        if (!parsed.ok) {
          return jsonResponse(
            request.url,
            { ok: false, code: parsed.code, message: parsed.message },
            parsed.status,
          );
        }

        const body = parsed.data;
        if (
          typeof body.requestId !== 'string' ||
          typeof body.token !== 'string' ||
          typeof body.action !== 'string' ||
          !body.requestId ||
          !body.token
        ) {
          return jsonResponse(request.url, { ok: false, message: '参数缺失' }, 400);
        }

        const record = await getRequestRecord(env.MOVE_CAR_KV, body.requestId);
        if (!record) {
          return jsonResponse(request.url, { ok: false, message: '请求记录不存在或已过期' }, 404);
        }

        const valid = await constantTimeEqualStrings(body.token, record.confirmToken);
        if (!valid) {
          return jsonResponse(request.url, { ok: false, message: '确认链接凭证无效' }, 403);
        }

        const settings = await getOrInitSettings(env);
        const now = Date.now();
        let message = '操作已保存';
        let previousClaimedBy: ResponderRole | undefined;

        if (body.action === 'claim') {
          if (record.status === 'claimed' && record.claimedBy) {
            previousClaimedBy = record.claimedBy;
          }
          const responder: ResponderRole = body.claimedBy === '家人' ? '家人' : '车主';
          const eta = sanitizeSingleLineText(body.eta, 24) || '约 3 分钟';
          const reply = sanitizeSingleLineText(body.ownerReply, 120);
          const customContact = sanitizeSingleLineText(body.shareContactPhone, 24);
          if (customContact && !/^[0-9+\-\s]{6,20}$/.test(customContact)) {
            return jsonResponse(
              request.url,
              { ok: false, message: '临时联系电话格式无效，请检查或留空使用默认号码' },
              400,
            );
          }
          const hasConfiguredContact = Boolean(env.FALLBACK_OWNER_CONTACT?.trim());

          if (body.shareContact === true) {
            if (!customContact && !hasConfiguredContact) {
              return jsonResponse(
                request.url,
                { ok: false, message: '尚未配置默认联系电话，请填写本次要开放的手机号' },
                400,
              );
            }
            record.contactSharedByOwner = true;
            if (customContact) {
              record.sharedContactOverride = customContact;
            } else {
              delete record.sharedContactOverride;
            }
          } else if (body.shareContact === false) {
            record.contactSharedByOwner = false;
            delete record.sharedContactOverride;
          }

          record.status = 'claimed';
          record.claimedBy = responder;
          record.eta = eta;
          record.ownerReply = reply;
          record.claimedAt = record.claimedAt || now;
          record.updatedAt = now;
          await updateRequestRecord(env.MOVE_CAR_KV, record);

          const sharedNote = record.contactSharedByOwner
            ? record.sharedContactOverride
              ? '（已同步开放临时联系电话供对方直拨）'
              : '（已同步开放默认联系电话供对方直拨）'
            : '';
          message =
            previousClaimedBy && previousClaimedBy !== responder
              ? `已更新接单（注意：此前 ${previousClaimedBy} 已接单，避免重复下楼）${sharedNote}`
              : `✅ ${responder}接单成功，扫码方已实时看到预计 ${eta}${sharedNote}`;
        } else if (body.action === 'complete') {
          const reply = sanitizeSingleLineText(body.ownerReply, 120);
          if (reply) {
            record.ownerReply = reply;
          }
          record.status = 'completed';
          record.contactSharedByOwner = false;
          delete record.sharedContactOverride;
          record.completedAt = now;
          record.updatedAt = now;
          await updateRequestRecord(env.MOVE_CAR_KV, record);
          message = '✅ 已标记挪车完成，扫码方页面已同步结束';
        } else if (body.action === 'wrong_car') {
          record.status = 'wrong_car';
          record.contactSharedByOwner = false;
          delete record.sharedContactOverride;
          record.updatedAt = now;
          await updateRequestRecord(env.MOVE_CAR_KV, record);
          message = '⚠️ 已提示扫码方核对车牌与周边车辆';
        } else if (body.action === 'block_device') {
          const reason = sanitizeSingleLineText(body.reason, 120) || '车主在确认页拉黑';
          await blockDevice(env.MOVE_CAR_KV, record.deviceHash, reason, record.id, now);
          message = '🚫 已将该扫码设备拉黑 30 天（可在 /admin 解除）';
        } else {
          return jsonResponse(request.url, { ok: false, message: '未知操作类型' }, 400);
        }

        return jsonResponse(request.url, {
          ok: true,
          message,
          previousClaimedBy,
          request: publicStatusFor(env, settings, record),
        });
      }

      // 7. Admin Dashboard & Printable Car Plate Generator: GET /admin or GET /admin/plate
      if (method === 'GET' && (pathname === '/admin' || pathname === '/admin/plate')) {
        const authed = await isAdminAuthorized(request, env);
        if (!authed) {
          return htmlResponse(request.url, renderAdminLoginPage(Boolean(env.ADMIN_PASSWORD?.trim())));
        }

        const [settings, recentRequests, blockedDevices] = await Promise.all([
          getOrInitSettings(env),
          listRecentRequests(env.MOVE_CAR_KV, 20),
          listBlockedDevices(env.MOVE_CAR_KV),
        ]);

        const baseUrl = resolveBaseUrl(request, env);
        const scanUrl = `${baseUrl}/c/${encodeURIComponent(settings.plateToken)}`;

        return htmlResponse(
          request.url,
          renderAdminDashboardPage({
            settings,
            scanUrl,
            channels: {
              feishu: Boolean(env.FEISHU_WEBHOOK_URL?.trim()),
              feishuSigned: Boolean(env.FEISHU_WEBHOOK_SECRET?.trim()),
              pushplus: Boolean(env.PUSHPLUS_TOKEN?.trim()),
              pushplusTopic: Boolean(env.PUSHPLUS_TOPIC?.trim()),
              bark: Boolean(env.BARK_URL?.trim()),
              webhook: Boolean(env.GENERIC_WEBHOOK_URL?.trim()),
              fallbackContactMasked: maskContactForAdmin(env.FALLBACK_OWNER_CONTACT),
            },
            recentRequests,
            blockedDevices,
            focusPlateTab: pathname === '/admin/plate',
          }),
        );
      }

      // 8. Admin Auth: POST /api/admin/login & POST /api/admin/logout
      if (method === 'POST' && pathname === '/api/admin/login') {
        const configuredPassword = env.ADMIN_PASSWORD?.trim();
        if (!configuredPassword) {
          return jsonResponse(request.url, { ok: false, message: '服务端尚未配置 ADMIN_PASSWORD' }, 503);
        }

        const deviceHash = await computeDeviceHash(request);
        const loginLimit = await checkAdminLoginAllowed(env.MOVE_CAR_KV, deviceHash);
        if (!loginLimit.allowed) {
          return jsonResponse(
            request.url,
            {
              ok: false,
              code: 'LOGIN_RATE_LIMITED',
              retryAfter: loginLimit.retryAfter,
              message: loginLimit.message,
            },
            429,
            { 'retry-after': String(loginLimit.retryAfter) },
          );
        }

        const parsed = await readBoundedJsonBody<{ password?: unknown }>(request);
        if (!parsed.ok) {
          return jsonResponse(
            request.url,
            { ok: false, code: parsed.code, message: parsed.message },
            parsed.status,
          );
        }

        const password = parsed.data.password;
        if (typeof password !== 'string' || !password) {
          return jsonResponse(request.url, { ok: false, message: '请输入口令' }, 400);
        }

        const valid = await constantTimeEqualStrings(password, configuredPassword);
        if (!valid) {
          await recordAdminLoginFailure(env.MOVE_CAR_KV, deviceHash);
          return jsonResponse(request.url, { ok: false, message: '管理口令不正确' }, 401);
        }

        await clearAdminLoginFailures(env.MOVE_CAR_KV, deviceHash);
        const token = await createAdminSessionToken(configuredPassword);
        return jsonResponse(request.url, { ok: true }, 200, {
          'set-cookie': buildAdminSessionCookie(token, request.url),
        });
      }

      if (method === 'POST' && pathname === '/api/admin/logout') {
        return jsonResponse(request.url, { ok: true }, 200, {
          'set-cookie': buildClearAdminCookie(request.url),
        });
      }

      // 9. Protected Admin APIs
      if (pathname.startsWith('/api/admin/')) {
        const authed = await isAdminAuthorized(request, env);
        if (!authed) {
          return jsonResponse(request.url, { ok: false, message: '未登录或会话已过期' }, 401);
        }

        if (method === 'GET' && pathname === '/api/admin/qr.svg') {
          const settings = await getOrInitSettings(env);
          const baseUrl = resolveBaseUrl(request, env);
          const scanUrl = `${baseUrl}/c/${encodeURIComponent(settings.plateToken)}`;
          const svg = renderQrSvg(scanUrl, { margin: 2 });
          return new Response(svg, {
            status: 200,
            headers: buildSecurityHeaders(request.url, {
              'content-type': 'image/svg+xml; charset=utf-8',
            }),
          });
        }

        if (method === 'POST' && pathname === '/api/admin/settings') {
          const parsed = await readBoundedJsonBody<Record<string, unknown>>(request);
          if (!parsed.ok) {
            return jsonResponse(
              request.url,
              { ok: false, code: parsed.code, message: parsed.message },
              parsed.status,
            );
          }
          const body = parsed.data;
          const current = await getOrInitSettings(env);
          const nextTitle = sanitizeSingleLineText(body.carTitle, 40);
          const updated: CarSettings = {
            ...current,
            carTitle: nextTitle || current.carTitle,
            maskedPlate:
              typeof body.maskedPlate === 'string'
                ? sanitizeSingleLineText(body.maskedPlate, 16)
                : current.maskedPlate,
            showPlate: typeof body.showPlate === 'boolean' ? body.showPlate : current.showPlate,
            slogan:
              typeof body.slogan === 'string' ? sanitizeSingleLineText(body.slogan, 80) : current.slogan,
            ownerMode: isValidOwnerMode(body.ownerMode) ? body.ownerMode : current.ownerMode,
            cooldownSeconds: clampInt(body.cooldownSeconds, 10, 600, current.cooldownSeconds),
            noLocDelaySeconds: clampInt(body.noLocDelaySeconds, 0, 120, current.noLocDelaySeconds),
            dailyLimit: clampInt(body.dailyLimit, 1, 100, current.dailyLimit),
            pushplusChannels: Array.isArray(body.pushplusChannels)
              ? sanitizePushPlusChannels(body.pushplusChannels)
              : current.pushplusChannels,
            urgeAfterSeconds: clampInt(body.urgeAfterSeconds, 15, 300, current.urgeAfterSeconds),
            escalationMode: isValidEscalationMode(body.escalationMode)
              ? body.escalationMode
              : current.escalationMode,
            fallbackPhoneEnabled:
              typeof body.fallbackPhoneEnabled === 'boolean'
                ? body.fallbackPhoneEnabled
                : current.fallbackPhoneEnabled,
            fallbackAfterUrgeSeconds: clampInt(
              body.fallbackAfterUrgeSeconds,
              30,
              1800,
              current.fallbackAfterUrgeSeconds,
            ),
            updatedAt: Date.now(),
          };
          await saveSettings(env.MOVE_CAR_KV, updated);
          return jsonResponse(request.url, { ok: true, settings: updated });
        }

        if (method === 'POST' && pathname === '/api/admin/rotate-token') {
          const current = await getOrInitSettings(env);
          const updated = await rotatePlateToken(env.MOVE_CAR_KV, current);
          const baseUrl = resolveBaseUrl(request, env);
          const scanUrl = `${baseUrl}/c/${encodeURIComponent(updated.plateToken)}`;
          return jsonResponse(request.url, {
            ok: true,
            plateToken: updated.plateToken,
            scanUrl,
          });
        }

        if (method === 'POST' && pathname === '/api/admin/test-notify') {
          const settings = await getOrInitSettings(env);
          const now = Date.now();
          const testRecord: MoveRequestRecord = {
            id: `req_test_${generateRandomToken(10)}`,
            confirmToken: generateRandomToken(18),
            plateTokenSnapshot: settings.plateToken,
            scenario: 'blocked',
            scenarioLabel: SCENARIO_MAP.blocked,
            note: '管理后台一键通道自检（点开下方链接可体验车主/家人接单确认页）',
            location: buildGeoPoint(39.908722, 116.397499, 15),
            hasLocation: true,
            deviceHash: 'admin-self-test-device',
            status: 'pending',
            createdAt: now,
            updatedAt: now,
          };
          await saveRequestRecord(env.MOVE_CAR_KV, testRecord);
          const baseUrl = resolveBaseUrl(request, env);
          const confirmUrl = `${baseUrl}/r/${encodeURIComponent(testRecord.id)}?t=${encodeURIComponent(
            testRecord.confirmToken,
          )}`;
          const results = await dispatchNotifications(env, {
            settings,
            request: testRecord,
            confirmUrl,
            isTest: true,
          });
          testRecord.notifyResults = results;
          await updateRequestRecord(env.MOVE_CAR_KV, testRecord);
          return jsonResponse(request.url, {
            ok: true,
            requestId: testRecord.id,
            confirmUrl,
            results,
          });
        }

        if (method === 'POST' && pathname === '/api/admin/block') {
          const parsed = await readBoundedJsonBody<{ deviceHash?: unknown; reason?: unknown }>(request);
          if (!parsed.ok) {
            return jsonResponse(
              request.url,
              { ok: false, code: parsed.code, message: parsed.message },
              parsed.status,
            );
          }
          const deviceHash = sanitizeSingleLineText(parsed.data.deviceHash, 64);
          if (!deviceHash) {
            return jsonResponse(request.url, { ok: false, message: '缺少 deviceHash' }, 400);
          }
          const reason = sanitizeSingleLineText(parsed.data.reason, 120) || '管理后台手动拉黑';
          const blocked = await blockDevice(env.MOVE_CAR_KV, deviceHash, reason);
          return jsonResponse(request.url, { ok: true, blocked });
        }

        if (method === 'POST' && pathname === '/api/admin/unblock') {
          const parsed = await readBoundedJsonBody<{ deviceHash?: unknown }>(request);
          if (!parsed.ok) {
            return jsonResponse(
              request.url,
              { ok: false, code: parsed.code, message: parsed.message },
              parsed.status,
            );
          }
          const deviceHash = sanitizeSingleLineText(parsed.data.deviceHash, 64);
          if (!deviceHash) {
            return jsonResponse(request.url, { ok: false, message: '缺少 deviceHash' }, 400);
          }
          await unblockDevice(env.MOVE_CAR_KV, deviceHash);
          return jsonResponse(request.url, { ok: true });
        }
      }

      return notFoundResponse(request);
    } catch (err) {
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'unhandled_worker_error',
          message: err instanceof Error ? err.message : String(err),
        }),
      );
      return jsonResponse(request.url, { ok: false, message: '服务暂时繁忙，请稍后重试' }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
