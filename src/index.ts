import { buildGeoPoint } from './geo';
import { dispatchNotifications } from './notify';
import { renderQrSvg } from './qrcode';
import {
  blockDevice,
  buildAdminSessionCookie,
  buildClearAdminCookie,
  checkDeviceAllowed,
  computeDeviceHash,
  constantTimeEqualStrings,
  createAdminSessionToken,
  generateRandomToken,
  isAdminAuthorized,
  listBlockedDevices,
  recordDeviceSend,
  unblockDevice,
} from './security';
import {
  createDelayTicket,
  getOrInitSettings,
  getRequestRecord,
  listRecentRequests,
  rotatePlateToken,
  saveRequestRecord,
  saveSettings,
  toPublicRequestStatus,
  updateRequestRecord,
  verifyDelayTicket,
} from './store';
import {
  SCENARIO_MAP,
  type CarSettings,
  type Env,
  type MoveRequestRecord,
  type OwnerMode,
  type ResponderRole,
  type ScenarioCode,
} from './types';
import { renderAdminDashboardPage, renderAdminLoginPage } from './views/admin';
import { renderOwnerConfirmPage } from './views/owner';
import { renderMinimal404Html, renderRequesterPage } from './views/requester';

const BASE_SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store, no-cache, must-revalidate',
};

const STRICT_SCAN_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'";

function htmlResponse(html: string, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      ...BASE_SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...BASE_SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

function notFoundResponse(request: Request): Response {
  const accept = request.headers.get('accept') || '';
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/') || (accept.includes('application/json') && !accept.includes('text/html'))) {
    return jsonResponse({ ok: false, message: 'Not Found' }, 404);
  }
  return htmlResponse(renderMinimal404Html(), 404);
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

async function readJsonBody<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

function isValidScenario(val: unknown): val is ScenarioCode {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(SCENARIO_MAP, val);
}

function isValidOwnerMode(val: unknown): val is OwnerMode {
  return val === 'active' || val === 'quick_back' || val === 'dnd';
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    try {
      const url = new URL(request.url);
      const { pathname } = url;
      const method = request.method.toUpperCase();

      // 1. Root `/` and unknown paths MUST return neutral 404 (zero vehicle info exposed)
      if (pathname === '/') {
        return htmlResponse(renderMinimal404Html(), 404);
      }

      // 2. Secret scan page: GET /c/:plateToken
      if (method === 'GET' && pathname.startsWith('/c/')) {
        const token = decodeURIComponent(pathname.slice(3));
        if (!token || token.includes('/')) {
          return htmlResponse(renderMinimal404Html(), 404);
        }
        const settings = await getOrInitSettings(env);
        const matched = await constantTimeEqualStrings(token, settings.plateToken);
        if (!matched) {
          return htmlResponse(renderMinimal404Html(), 404);
        }
        const delayTicket = await createDelayTicket(env.MOVE_CAR_KV, settings.plateToken);
        return htmlResponse(renderRequesterPage(settings, delayTicket), 200, {
          'content-security-policy': STRICT_SCAN_CSP,
        });
      }

      // 3. Requester submit notification: POST /api/notify
      if (method === 'POST' && pathname === '/api/notify') {
        const body = await readJsonBody<{
          plateToken?: string;
          scenario?: string;
          note?: string;
          requesterPhone?: string;
          lat?: number;
          lng?: number;
          accuracy?: number;
          delayTicket?: string;
        }>(request);

        if (!body || typeof body.plateToken !== 'string') {
          return jsonResponse({ ok: false, message: '请求参数不完整' }, 400);
        }

        const settings = await getOrInitSettings(env);
        const validPlate = await constantTimeEqualStrings(body.plateToken, settings.plateToken);
        if (!validPlate) {
          return jsonResponse({ ok: false, message: '码牌链接不存在或已失效' }, 404);
        }

        const deviceHash = await computeDeviceHash(request);
        const allowCheck = await checkDeviceAllowed(env.MOVE_CAR_KV, deviceHash, settings);
        if (!allowCheck.allowed) {
          return jsonResponse(
            {
              ok: false,
              code: allowCheck.code,
              retryAfter: allowCheck.retryAfter,
              message: allowCheck.message,
            },
            allowCheck.status,
          );
        }

        const requesterPhone = typeof body.requesterPhone === 'string' ? body.requesterPhone.trim() : '';
        if (requesterPhone && !/^[0-9+\-\s]{6,20}$/.test(requesterPhone)) {
          return jsonResponse({ ok: false, message: '回拨电话格式无效，请检查或留空' }, 400);
        }

        const geo =
          typeof body.lat === 'number' && typeof body.lng === 'number'
            ? buildGeoPoint(body.lat, body.lng, body.accuracy)
            : undefined;

        // Enforce server-side countdown delay when no GPS location is attached
        if (!geo && settings.noLocDelaySeconds > 0) {
          const delayCheck = await verifyDelayTicket(
            env.MOVE_CAR_KV,
            settings.plateToken,
            body.delayTicket,
            settings.noLocDelaySeconds,
          );
          if (!delayCheck.ok) {
            const freshTicket =
              body.delayTicket && delayCheck.waitSeconds < settings.noLocDelaySeconds
                ? undefined
                : await createDelayTicket(env.MOVE_CAR_KV, settings.plateToken);
            return jsonResponse(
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
        const note = typeof body.note === 'string' ? body.note.trim().slice(0, 160) : '';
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

        return jsonResponse({
          ok: true,
          requestId: record.id,
          status: record.status,
          nextDelayTicket,
        });
      }

      // 4. Requester live status polling: GET /api/status/:requestId
      if (method === 'GET' && pathname.startsWith('/api/status/')) {
        const requestId = decodeURIComponent(pathname.slice('/api/status/'.length));
        const record = await getRequestRecord(env.MOVE_CAR_KV, requestId);
        if (!record) {
          return jsonResponse({ ok: false, message: '请求不存在或已过期' }, 404);
        }
        return jsonResponse({
          ok: true,
          request: toPublicRequestStatus(record),
        });
      }

      // 5. Owner / Family Co-Owner one-click confirm page: GET /r/:requestId?t=:confirmToken
      if (method === 'GET' && pathname.startsWith('/r/')) {
        const requestId = decodeURIComponent(pathname.slice(3));
        const token = url.searchParams.get('t') || '';
        if (!requestId || !token) {
          return htmlResponse(renderMinimal404Html(), 404);
        }
        const record = await getRequestRecord(env.MOVE_CAR_KV, requestId);
        if (!record) {
          return htmlResponse(renderMinimal404Html(), 404);
        }
        const valid = await constantTimeEqualStrings(token, record.confirmToken);
        if (!valid) {
          return htmlResponse(renderMinimal404Html(), 404);
        }
        const settings = await getOrInitSettings(env);
        return htmlResponse(renderOwnerConfirmPage(settings, record, token));
      }

      // 6. Owner / Family response API: POST /api/owner/respond
      if (method === 'POST' && pathname === '/api/owner/respond') {
        const body = await readJsonBody<{
          requestId?: string;
          token?: string;
          action?: 'claim' | 'complete' | 'wrong_car' | 'block_device';
          claimedBy?: string;
          eta?: string;
          ownerReply?: string;
          reason?: string;
        }>(request);

        if (!body || !body.requestId || !body.token || !body.action) {
          return jsonResponse({ ok: false, message: '参数缺失' }, 400);
        }

        const record = await getRequestRecord(env.MOVE_CAR_KV, body.requestId);
        if (!record) {
          return jsonResponse({ ok: false, message: '请求记录不存在或已过期' }, 404);
        }

        const valid = await constantTimeEqualStrings(body.token, record.confirmToken);
        if (!valid) {
          return jsonResponse({ ok: false, message: '确认链接凭证无效' }, 403);
        }

        const now = Date.now();
        let message = '操作已保存';
        let previousClaimedBy: ResponderRole | undefined;

        if (body.action === 'claim') {
          if (record.status === 'claimed' && record.claimedBy) {
            previousClaimedBy = record.claimedBy;
          }
          const responder: ResponderRole = body.claimedBy === '家人' ? '家人' : '车主';
          const eta = typeof body.eta === 'string' && body.eta.trim() ? body.eta.trim().slice(0, 24) : '约 3 分钟';
          const reply = typeof body.ownerReply === 'string' ? body.ownerReply.trim().slice(0, 120) : '';

          record.status = 'claimed';
          record.claimedBy = responder;
          record.eta = eta;
          record.ownerReply = reply;
          record.claimedAt = record.claimedAt || now;
          record.updatedAt = now;
          await updateRequestRecord(env.MOVE_CAR_KV, record);

          message =
            previousClaimedBy && previousClaimedBy !== responder
              ? `已更新接单（注意：此前 ${previousClaimedBy} 已接单，避免重复下楼）`
              : `✅ ${responder}接单成功，扫码方已实时看到预计 ${eta}`;
        } else if (body.action === 'complete') {
          if (typeof body.ownerReply === 'string' && body.ownerReply.trim()) {
            record.ownerReply = body.ownerReply.trim().slice(0, 120);
          }
          record.status = 'completed';
          record.completedAt = now;
          record.updatedAt = now;
          await updateRequestRecord(env.MOVE_CAR_KV, record);
          message = '✅ 已标记挪车完成，扫码方页面已同步结束';
        } else if (body.action === 'wrong_car') {
          record.status = 'wrong_car';
          record.updatedAt = now;
          await updateRequestRecord(env.MOVE_CAR_KV, record);
          message = '⚠️ 已提示扫码方核对车牌与周边车辆';
        } else if (body.action === 'block_device') {
          await blockDevice(
            env.MOVE_CAR_KV,
            record.deviceHash,
            body.reason || '车主在确认页拉黑',
            record.id,
            now,
          );
          message = '🚫 已将该扫码设备拉黑 30 天（可在 /admin 解除）';
        } else {
          return jsonResponse({ ok: false, message: '未知操作类型' }, 400);
        }

        return jsonResponse({
          ok: true,
          message,
          previousClaimedBy,
          request: toPublicRequestStatus(record),
        });
      }

      // 7. Admin Dashboard & Printable Car Plate Generator: GET /admin or GET /admin/plate
      if (method === 'GET' && (pathname === '/admin' || pathname === '/admin/plate')) {
        const authed = await isAdminAuthorized(request, env);
        if (!authed) {
          return htmlResponse(renderAdminLoginPage(Boolean(env.ADMIN_PASSWORD?.trim())));
        }

        const [settings, recentRequests, blockedDevices] = await Promise.all([
          getOrInitSettings(env),
          listRecentRequests(env.MOVE_CAR_KV, 20),
          listBlockedDevices(env.MOVE_CAR_KV),
        ]);

        const baseUrl = resolveBaseUrl(request, env);
        const scanUrl = `${baseUrl}/c/${encodeURIComponent(settings.plateToken)}`;

        return htmlResponse(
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
          return jsonResponse({ ok: false, message: '服务端尚未配置 ADMIN_PASSWORD' }, 503);
        }
        const body = await readJsonBody<{ password?: string }>(request);
        if (!body || typeof body.password !== 'string') {
          return jsonResponse({ ok: false, message: '请输入口令' }, 400);
        }
        const valid = await constantTimeEqualStrings(body.password, configuredPassword);
        if (!valid) {
          return jsonResponse({ ok: false, message: '管理口令不正确' }, 401);
        }
        const token = await createAdminSessionToken(configuredPassword);
        return jsonResponse(
          { ok: true },
          200,
          { 'set-cookie': buildAdminSessionCookie(token, request.url) },
        );
      }

      if (method === 'POST' && pathname === '/api/admin/logout') {
        return jsonResponse(
          { ok: true },
          200,
          { 'set-cookie': buildClearAdminCookie(request.url) },
        );
      }

      // 9. Protected Admin APIs
      if (pathname.startsWith('/api/admin/')) {
        const authed = await isAdminAuthorized(request, env);
        if (!authed) {
          return jsonResponse({ ok: false, message: '未登录或会话已过期' }, 401);
        }

        if (method === 'GET' && pathname === '/api/admin/qr.svg') {
          const settings = await getOrInitSettings(env);
          const baseUrl = resolveBaseUrl(request, env);
          const scanUrl = `${baseUrl}/c/${encodeURIComponent(settings.plateToken)}`;
          const svg = renderQrSvg(scanUrl, { margin: 2 });
          return new Response(svg, {
            status: 200,
            headers: {
              'content-type': 'image/svg+xml; charset=utf-8',
              ...BASE_SECURITY_HEADERS,
            },
          });
        }

        if (method === 'POST' && pathname === '/api/admin/settings') {
          const body = await readJsonBody<Partial<CarSettings>>(request);
          if (!body) {
            return jsonResponse({ ok: false, message: '无效的设置内容' }, 400);
          }
          const current = await getOrInitSettings(env);
          const updated: CarSettings = {
            ...current,
            carTitle:
              typeof body.carTitle === 'string' && body.carTitle.trim()
                ? body.carTitle.trim().slice(0, 40)
                : current.carTitle,
            maskedPlate:
              typeof body.maskedPlate === 'string' ? body.maskedPlate.trim().slice(0, 16) : current.maskedPlate,
            showPlate: typeof body.showPlate === 'boolean' ? body.showPlate : current.showPlate,
            slogan: typeof body.slogan === 'string' ? body.slogan.trim().slice(0, 80) : current.slogan,
            ownerMode: isValidOwnerMode(body.ownerMode) ? body.ownerMode : current.ownerMode,
            cooldownSeconds: clampInt(body.cooldownSeconds, 10, 600, current.cooldownSeconds),
            noLocDelaySeconds: clampInt(body.noLocDelaySeconds, 0, 120, current.noLocDelaySeconds),
            dailyLimit: clampInt(body.dailyLimit, 1, 100, current.dailyLimit),
            updatedAt: Date.now(),
          };
          await saveSettings(env.MOVE_CAR_KV, updated);
          return jsonResponse({ ok: true, settings: updated });
        }

        if (method === 'POST' && pathname === '/api/admin/rotate-token') {
          const current = await getOrInitSettings(env);
          const updated = await rotatePlateToken(env.MOVE_CAR_KV, current);
          const baseUrl = resolveBaseUrl(request, env);
          const scanUrl = `${baseUrl}/c/${encodeURIComponent(updated.plateToken)}`;
          return jsonResponse({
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
          return jsonResponse({
            ok: true,
            requestId: testRecord.id,
            confirmUrl,
            results,
          });
        }

        if (method === 'POST' && pathname === '/api/admin/block') {
          const body = await readJsonBody<{ deviceHash?: string; reason?: string }>(request);
          if (!body || typeof body.deviceHash !== 'string' || !body.deviceHash.trim()) {
            return jsonResponse({ ok: false, message: '缺少 deviceHash' }, 400);
          }
          const blocked = await blockDevice(
            env.MOVE_CAR_KV,
            body.deviceHash.trim(),
            body.reason || '管理后台手动拉黑',
          );
          return jsonResponse({ ok: true, blocked });
        }

        if (method === 'POST' && pathname === '/api/admin/unblock') {
          const body = await readJsonBody<{ deviceHash?: string }>(request);
          if (!body || typeof body.deviceHash !== 'string' || !body.deviceHash.trim()) {
            return jsonResponse({ ok: false, message: '缺少 deviceHash' }, 400);
          }
          await unblockDevice(env.MOVE_CAR_KV, body.deviceHash.trim());
          return jsonResponse({ ok: true });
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
      return jsonResponse({ ok: false, message: '服务暂时繁忙，请稍后重试' }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
