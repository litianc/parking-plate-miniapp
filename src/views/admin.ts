import { buildAmapUrl, buildBaiduMapsUrl } from '../geo';
import { generateQrMatrix, renderQrSvg } from '../qrcode';
import { escapeHtml } from '../security';
import {
  OWNER_MODE_META,
  type BlockedDeviceRecord,
  type CarSettings,
  type MoveRequestRecord,
  type OwnerMode,
  type PushPlusEscalationMode,
  type PushPlusFreeChannel,
} from '../types';

export interface AdminChannelStatus {
  feishu: boolean;
  feishuSigned: boolean;
  pushplus: boolean;
  pushplusTopic: boolean;
  bark: boolean;
  webhook: boolean;
  fallbackContactMasked?: string;
}

export function renderAdminLoginPage(hasPasswordConfigured: boolean): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>车主管理后台登录 · 隐号挪车 MaskMove</title>
<style>
body{
  margin:0;min-height:100vh;display:grid;place-items:center;padding:16px;
  background:#0b0f14;color:#f3f4f6;
  font:15px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
}
.box{
  width:100%;max-width:380px;background:#141b25;border:1px solid rgba(255,255,255,.1);
  border-radius:18px;padding:24px 20px;box-shadow:0 18px 40px rgba(0,0,0,.45);
}
.tag{font-size:12px;color:#fcd34d;font-weight:600;letter-spacing:.06em}
h1{margin:6px 0 16px;font-size:20px}
input{
  width:100%;box-sizing:border-box;padding:12px;border-radius:11px;
  border:1px solid rgba(255,255,255,.12);background:#1b2432;color:#fff;font-size:15px;
}
button{
  margin-top:14px;width:100%;border:0;border-radius:12px;padding:13px;
  font-size:15px;font-weight:700;cursor:pointer;
  background:linear-gradient(135deg,#f59e0b,#d97706);color:#111827;
}
.err{margin-top:10px;color:#fca5a5;font-size:13px;display:none}
.warn{padding:10px 12px;border-radius:10px;background:rgba(239,68,68,.15);color:#fecaca;font-size:13px;margin-bottom:12px}
</style>
</head>
<body>
<div class="box">
  <div class="tag">隐号挪车 · MASKMOVE ADMIN</div>
  <h1>车主管理与挪车牌生成台</h1>
  ${
    hasPasswordConfigured
      ? ''
      : '<div class="warn">⚠️ 尚未配置 ADMIN_PASSWORD 环境变量，请先在 .dev.vars 或 wrangler secret 中设置后再登录。</div>'
  }
  <form id="loginForm">
    <input type="password" id="pwdInput" placeholder="输入车主管理口令" autocomplete="current-password" required>
    <div id="errMsg" class="err"></div>
    <button type="submit" id="loginBtn">进入管理后台</button>
  </form>
</div>
<script>
document.getElementById('loginForm').addEventListener('submit', async function(e) {
  e.preventDefault();
  var errMsg = document.getElementById('errMsg');
  var btn = document.getElementById('loginBtn');
  errMsg.style.display = 'none';
  btn.disabled = true;
  try {
    var res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: document.getElementById('pwdInput').value })
    });
    var data = await res.json();
    if (!res.ok || !data.ok) {
      errMsg.textContent = (data && data.message) || '口令错误';
      errMsg.style.display = 'block';
      btn.disabled = false;
      return;
    }
    location.reload();
  } catch (err) {
    errMsg.textContent = '网络请求失败';
    errMsg.style.display = 'block';
    btn.disabled = false;
  }
});
</script>
</body>
</html>`;
}

function formatTime(ms: number): string {
  const d = new Date(ms + 8 * 60 * 60 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

export function renderAdminDashboardPage(params: {
  settings: CarSettings;
  scanUrl: string;
  channels: AdminChannelStatus;
  recentRequests: MoveRequestRecord[];
  blockedDevices: BlockedDeviceRecord[];
  focusPlateTab?: boolean;
}): string {
  const { settings, scanUrl, channels, recentRequests, blockedDevices, focusPlateTab } = params;
  const qr = generateQrMatrix(scanUrl);
  const qrSvg = renderQrSvg(scanUrl, { margin: 2, darkColor: '#0f172a', lightColor: '#ffffff' });

  const clientStateJson = JSON.stringify({
    scanUrl,
    settings,
    qrModules: qr.modules,
    qrSize: qr.size,
    focusPlateTab: Boolean(focusPlateTab),
  });

  const channelPill = (ok: boolean, name: string, extra = '') =>
    `<span class="ch-pill ${ok ? 'ok' : 'off'}">${ok ? '●' : '○'} ${escapeHtml(name)}${extra ? ` (${escapeHtml(extra)})` : ''}</span>`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>车主管理台 · 隐号挪车 MaskMove · ${escapeHtml(settings.carTitle)}</title>
<style>
:root{
  --bg:#0b0f14;--card:#131a24;--card2:#1a2330;--line:rgba(255,255,255,.1);
  --txt:#f3f4f6;--sub:#9ca3af;--gold:#f59e0b;--emerald:#10b981;--danger:#ef4444;
}
*{box-sizing:border-box}
body{
  margin:0;background:var(--bg);color:var(--txt);
  font:14.5px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
  padding:18px 14px 48px;
}
.container{max-width:980px;margin:0 auto}
.topbar{
  display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;
  margin-bottom:16px;
}
.brand-sub{font-size:12px;color:#fcd34d;font-weight:600;letter-spacing:.06em}
h1{margin:2px 0 0;font-size:22px}
.nav-tabs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}
.tab-btn{
  appearance:none;border:1px solid var(--line);background:var(--card);color:var(--txt);
  padding:9px 15px;border-radius:11px;font-size:14px;font-weight:600;cursor:pointer;
}
.tab-btn.active{border-color:var(--gold);background:rgba(245,158,11,.15);color:#fef3c7}
.grid-2{display:grid;grid-template-columns:1fr 1fr;gap:14px}
@media(max-width:760px){.grid-2{grid-template-columns:1fr}}
.card{
  background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;margin-bottom:14px;
}
.card h2{margin:0 0 12px;font-size:16px;display:flex;align-items:center;justify-content:space-between}
.ch-list{display:flex;gap:8px;flex-wrap:wrap}
.ch-pill{padding:5px 10px;border-radius:999px;font-size:12.5px;border:1px solid var(--line)}
.ch-pill.ok{background:rgba(16,185,129,.13);border-color:rgba(16,185,129,.35);color:#6ee7b7}
.ch-pill.off{background:var(--card2);color:var(--sub)}
.url-box{
  padding:10px 12px;border-radius:11px;background:var(--card2);border:1px solid var(--line);
  font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;word-break:break-all;
}
.btn-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.btn{
  appearance:none;border:1px solid var(--line);background:var(--card2);color:var(--txt);
  padding:8px 13px;border-radius:10px;font-size:13.5px;font-weight:600;cursor:pointer;text-decoration:none;
}
.btn-gold{border:0;background:linear-gradient(135deg,#f59e0b,#d97706);color:#111827}
.btn-emerald{border:0;background:linear-gradient(135deg,#10b981,#059669);color:#052e16}
.btn-danger{border-color:rgba(239,68,68,.4);color:#fca5a5}
.field{margin-bottom:11px}
.field label{display:block;font-size:12.5px;color:var(--sub);margin-bottom:4px}
input[type="text"],input[type="number"],select{
  width:100%;padding:9px 11px;border-radius:10px;border:1px solid var(--line);
  background:var(--card2);color:var(--txt);font:inherit;
}
.chk-row{display:flex;align-items:center;gap:8px;margin-bottom:11px;font-size:13.5px}
.toast{
  margin-top:10px;padding:9px 12px;border-radius:10px;font-size:13px;display:none;
  background:rgba(16,185,129,.15);border:1px solid rgba(16,185,129,.35);color:#d1fae5;
}
.table-wrap{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;padding:9px 8px;border-bottom:1px solid var(--line)}
th{color:var(--sub);font-weight:600}

/* Plate Generator Preview Styles */
.style-cards{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:14px}
@media(max-width:640px){.style-cards{grid-template-columns:1fr}}
.style-opt{
  border:1px solid var(--line);background:var(--card2);border-radius:12px;padding:11px;cursor:pointer;text-align:left;color:var(--txt);
}
.style-opt.active{border-color:var(--gold);background:rgba(245,158,11,.14)}
.style-opt strong{display:block;font-size:14px}
.style-opt span{font-size:12px;color:var(--sub)}
.preview-stage{
  background:#090d12;border:1px solid var(--line);border-radius:16px;padding:24px 16px;
  display:flex;justify-content:center;align-items:center;min-height:290px;overflow:auto;
}
.windshield-scene{
  padding:26px 28px;border-radius:20px;
  background:linear-gradient(160deg,#1e293b 0%,#0f172a 55%,#090d13 100%);
  border:1px solid rgba(255,255,255,.14);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.15),0 24px 48px rgba(0,0,0,.6);
  transform:perspective(820px) rotateX(6deg);
}
.plate-card{
  width:432px;height:264px; /* 90:55 aspect ratio */
  border-radius:16px;padding:18px 20px;position:relative;overflow:hidden;
  display:flex;justify-content:space-between;align-items:center;gap:16px;
  box-shadow:0 12px 28px rgba(0,0,0,.35);
}
.plate-card.obsidian{
  background:linear-gradient(145deg,#131923 0%,#0b0f15 100%);color:#f9fafb;
  border:1.5px solid rgba(245,158,11,.38);
}
.plate-card.obsidian .ring-bar{
  position:absolute;top:0;left:6%;right:6%;height:4px;border-radius:0 0 6px 6px;
  background:linear-gradient(90deg,transparent,#d97706,#fef08a,#d97706,transparent);
}
.plate-card.glacier{
  background:#ffffff;color:#0f172a;border:2px solid #cbd5e1;
}
.plate-card.glacier .ring-bar{
  position:absolute;top:0;left:0;right:0;height:5px;background:#0f172a;
}
.plate-card.family{
  background:linear-gradient(145deg,#fffbeb 0%,#fef3c7 100%);color:#451a03;
  border:2px solid #f59e0b;
}
.plate-card.family .ring-bar{
  position:absolute;top:0;left:0;right:0;height:5px;background:linear-gradient(90deg,#f59e0b,#ea580c,#f59e0b);
}
.p-left{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:space-between;height:100%}
.p-brand{font-size:11px;font-weight:700;letter-spacing:.1em;opacity:.75}
.p-title{font-size:22px;font-weight:800;line-height:1.2;margin-top:6px}
.p-badge{
  display:inline-block;margin-top:8px;padding:3px 9px;border-radius:6px;
  font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;font-weight:700;
  background:#059669;color:#fff;align-self:flex-start;
}
.p-slogan{font-size:12.5px;line-height:1.45;opacity:.86;margin-top:auto}
.p-privacy{font-size:10.5px;opacity:.62;margin-top:6px}
.p-right{
  flex:0 0 148px;display:flex;flex-direction:column;align-items:center;justify-content:center;
  background:#ffffff;padding:9px;border-radius:12px;border:1px solid rgba(15,23,42,.12);
}
.p-qr{width:126px;height:126px}
.p-qr svg{width:100%;height:100%;display:block}
.p-scan-tip{font-size:11px;font-weight:700;color:#0f172a;margin-top:5px;letter-spacing:.03em}

/* A4 Print Sheet (both screen A4 preview & @media print 1:1 physical mm) */
.a4-sheet-preview{
  background:#fff;color:#111827;padding:24px;border-radius:10px;width:100%;max-width:620px;
}
.a4-header{font-size:13px;color:#475569;margin-bottom:14px;border-bottom:1px solid #e2e8f0;padding-bottom:8px}
.crop-wrapper{
  display:inline-block;padding:8px;border:1.5px dashed #94a3b8;border-radius:6px;margin-bottom:16px;
}
.crop-caption{font-size:11.5px;color:#64748b;margin-bottom:5px;font-weight:600}

#printOnlySheet{display:none}
@media print{
  @page{size:A4 portrait;margin:14mm}
  body{background:#fff !important;color:#000 !important;padding:0 !important}
  .container{display:none !important}
  #printOnlySheet{display:block !important;font-family:"PingFang SC","Microsoft YaHei",sans-serif}
  .print-head{font-size:11pt;font-weight:700;margin-bottom:4mm;color:#111}
  .print-sub{font-size:8.5pt;color:#475569;margin-bottom:8mm}
  .print-crop{
    display:inline-block;padding:3mm;border:0.4mm dashed #64748b;margin-bottom:9mm;page-break-inside:avoid;
  }
  .print-tag{font-size:8pt;color:#475569;margin-bottom:2mm}
  .print-card{
    width:90mm !important;height:55mm !important;
    border-radius:3.5mm;padding:4.2mm 4.5mm;position:relative;overflow:hidden;
    display:flex;justify-content:space-between;align-items:center;gap:3.5mm;
    -webkit-print-color-adjust:exact;print-color-adjust:exact;
  }
  .print-card .p-title{font-size:13.5pt}
  .print-card .p-brand{font-size:7pt}
  .print-card .p-badge{font-size:8.5pt;padding:0.8mm 2mm}
  .print-card .p-slogan{font-size:7.8pt}
  .print-card .p-privacy{font-size:6.5pt}
  .print-card .p-right{flex:0 0 33mm;padding:2mm;border-radius:2.5mm}
  .print-card .p-qr{width:28mm;height:28mm}
  .print-card .p-scan-tip{font-size:6.8pt}
}
</style>
</head>
<body>
<div class="container">
  <div class="topbar">
    <div>
      <div class="brand-sub">隐号挪车 · MASKMOVE · 不留明文号，安全扫码挪车</div>
      <h1>隐号挪车管理与高清码牌生成台</h1>
    </div>
    <div style="display:flex;gap:8px">
      <a class="btn" href="${escapeHtml(scanUrl)}" target="_blank" rel="noopener">预览扫码页 ↗</a>
      <button type="button" class="btn" id="logoutBtn">退出登录</button>
    </div>
  </div>

  <div class="nav-tabs">
    <button type="button" class="tab-btn active" data-tab="overview">⚙️ 车辆与推送配置</button>
    <button type="button" class="tab-btn" data-tab="plate">🪪 隐号挪车牌生成器（300 DPI / A4）</button>
    <button type="button" class="tab-btn" data-tab="records">📋 挪车记录与黑名单 (${recentRequests.length})</button>
  </div>

  <!-- TAB 1: Overview & Settings -->
  <div id="tab-overview" class="tab-pane">
    <div class="grid-2">
      <section class="card">
        <h2>
          <span>🔐 私密码牌链接 & 强提醒通道</span>
        </h2>
        <div class="field">
          <label>当前生效私密扫码 URL（公开首页与演示页与生产隔离，仅此随机密钥路径可打开真实挪车页）</label>
          <div class="url-box" id="activeUrlText">${escapeHtml(scanUrl)}</div>
          <div class="btn-row">
            <button type="button" class="btn" id="copyUrlBtn">📋 复制链接</button>
            <button type="button" class="btn btn-danger" id="rotateTokenBtn">🔄 一键轮换密钥（旧码立即作废）</button>
          </div>
        </div>

        <div class="field" style="margin-top:16px">
          <label>已配置的通知通道状态（Android 优先双通道）</label>
          <div class="ch-list">
            ${channelPill(channels.feishu, '飞书机器人', channels.feishuSigned ? '已开签名' : '')}
            ${channelPill(channels.pushplus, 'PushPlus 微信', channels.pushplusTopic ? '群组广播' : '')}
            ${channelPill(channels.bark, 'Bark')}
            ${channelPill(channels.webhook, '通用 Webhook')}
            ${channelPill(Boolean(channels.fallbackContactMasked), '超时兜底电话', channels.fallbackContactMasked || '未配 Secret')}
          </div>
          <div class="btn-row" style="margin-top:12px">
            <button type="button" class="btn btn-emerald" id="testNotifyBtn">🔔 一键发送测试通知</button>
          </div>
          <div id="notifyToast" class="toast"></div>
        </div>
      </section>

      <section class="card">
        <h2><span>🚘 车辆展示与防骚扰参数</span></h2>
        <form id="settingsForm">
          <div class="field">
            <label>卡片主标题</label>
            <input type="text" id="f_carTitle" maxlength="40" value="${escapeHtml(settings.carTitle)}" required>
          </div>
          <div class="grid-2" style="gap:10px">
            <div class="field">
              <label>脱敏车牌号</label>
              <input type="text" id="f_maskedPlate" maxlength="16" value="${escapeHtml(settings.maskedPlate)}">
            </div>
            <div class="field">
              <label>车主当前状态</label>
              <select id="f_ownerMode">
                ${(['active', 'quick_back', 'dnd'] as OwnerMode[])
                  .map(
                    (m) =>
                      `<option value="${m}"${settings.ownerMode === m ? ' selected' : ''}>${escapeHtml(
                        OWNER_MODE_META[m].label,
                      )}</option>`,
                  )
                  .join('')}
              </select>
            </div>
          </div>
          <label class="chk-row">
            <input type="checkbox" id="f_showPlate"${settings.showPlate ? ' checked' : ''}>
            <span>在扫码页与实体挪车牌上展示脱敏车牌</span>
          </label>
          <div class="field">
            <label>温馨提示语（Slogan）</label>
            <input type="text" id="f_slogan" maxlength="80" value="${escapeHtml(settings.slogan)}">
          </div>
          <div class="grid-2" style="gap:10px">
            <div class="field">
              <label>同设备冷却时间（秒）</label>
              <input type="number" id="f_cooldown" min="10" max="600" value="${settings.cooldownSeconds}">
            </div>
            <div class="field">
              <label>无定位防恶作剧延迟（秒，默认 0 秒直发）</label>
              <input type="number" id="f_noLocDelay" min="0" max="120" value="${settings.noLocDelaySeconds}">
            </div>
          </div>
          <div class="grid-2" style="gap:10px">
            <div class="field">
              <label>单设备每日上限（次）</label>
              <input type="number" id="f_dailyLimit" min="1" max="100" value="${settings.dailyLimit}">
            </div>
            <div class="field">
              <label>二次加急解锁等待（秒，默认 30 秒）</label>
              <input type="number" id="f_urgeAfter" min="15" max="300" value="${settings.urgeAfterSeconds}">
            </div>
          </div>
          <div class="field">
            <label>PushPlus 免费并发通知渠道（首次扫码即时触发）</label>
            <div style="display:flex;gap:10px;flex-wrap:wrap;padding:8px 10px;border-radius:10px;background:var(--card2);border:1px solid var(--line);font-size:13px">
              ${(
                [
                  ['wechat', '微信服务号'],
                  ['app', 'PushPlus 安卓/鸿蒙 App 强弹窗'],
                  ['cmcc', '移动 5G 新消息短信'],
                  ['cp', '企业微信应用'],
                  ['extension', '桌面/浏览器插件'],
                ] as Array<[PushPlusFreeChannel, string]>
              )
                .map(
                  ([ch, label]) =>
                    `<label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer"><input type="checkbox" class="js-pp-ch" value="${ch}"${
                      settings.pushplusChannels.includes(ch) ? ' checked' : ''
                    }><span>${escapeHtml(label)}</span></label>`,
                )
                .join('')}
            </div>
          </div>
          <div class="field">
            <label>未接单二次加急升级方式（满 ${settings.urgeAfterSeconds} 秒未处理时由扫码方触发）</label>
            <select id="f_escalationMode">
              ${(
                [
                  ['voice', '📞 自动语音电话叫醒 (PushPlus 0.3元/通，推荐)'],
                  ['sms', '💬 系统短信强提醒 (PushPlus 0.1元/条)'],
                  ['sms_and_voice', '📞+💬 语音电话 + 短信双保险'],
                  ['free_only', '🔕 仅重推免费渠道 (不产生费用)'],
                ] as Array<[PushPlusEscalationMode, string]>
              )
                .map(
                  ([m, lbl]) =>
                    `<option value="${m}"${settings.escalationMode === m ? ' selected' : ''}>${escapeHtml(lbl)}</option>`,
                )
                .join('')}
            </select>
            <div style="font-size:11.5px;color:var(--sub);margin-top:4px">
              注：语音/短信均在 PushPlus 官网侧托管呼叫，本 Worker 仍零存储车主手机号；需在 PushPlus 绑定本人手机号并备少量积分（可将 0592-3391712 存入通讯录防拦截），每日付费加急上限 8 次。
            </div>
          </div>
          <label class="chk-row">
            <input type="checkbox" id="f_fallbackEnabled"${settings.fallbackPhoneEnabled ? ' checked' : ''}>
            <span>启用“电话叫醒后超时无反馈，向对方提供车主应急手机号”</span>
          </label>
          <div class="field">
            <label>电话叫醒后等待解锁时间（秒，默认 60 秒）</label>
            <input type="number" id="f_fallbackSec" min="30" max="1800" value="${settings.fallbackAfterUrgeSeconds}">
            <div style="font-size:11.5px;color:var(--sub);margin-top:4px">
              需通过 <code>npx wrangler secret put FALLBACK_OWNER_CONTACT</code> 注入号码方生效，绝不落盘 KV。
            </div>
          </div>
          <button type="submit" class="btn btn-gold" style="width:100%">💾 保存车辆与防骚扰设置</button>
          <div id="settingsToast" class="toast"></div>
        </form>
      </section>
    </div>
  </div>

  <!-- TAB 2: Printable Car Plate Generator -->
  <div id="tab-plate" class="tab-pane" style="display:none">
    <section class="card">
      <h2>
        <span>🪪 隐号挪车 · MaskMove 码牌生成器（离线纯矢量二维码 · 零外链）</span>
      </h2>
      <div class="style-cards" id="styleSelector">
        <button type="button" class="style-opt active" data-style="obsidian">
          <strong>1. 星环暗夜黑</strong>
          <span>流光星环金色光带 · 沉稳质感</span>
        </button>
        <button type="button" class="style-opt" data-style="glacier">
          <strong>2. 极简冰川白</strong>
          <span>高对比度省墨设计 · 家用打印机友好</span>
        </button>
        <button type="button" class="style-opt" data-style="family">
          <strong>3. 暖心家庭风</strong>
          <span>柔和暖杏色调 · 亲和礼貌沟通</span>
        </button>
      </div>

      <div class="btn-row" style="margin-bottom:14px;justify-content:space-between">
        <div style="display:flex;gap:8px;flex-wrap:wrap" id="viewModeSelector">
          <button type="button" class="btn active-view" data-view="windshield">🚘 前挡风玻璃预览</button>
          <button type="button" class="btn" data-view="flat">🪪 1:1 平面卡片</button>
          <button type="button" class="btn" data-view="a4">📄 A4 双卡裁切排版</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-gold" id="downloadPngBtn">📥 下载 300 DPI PNG (1063×650)</button>
          <button type="button" class="btn" id="downloadA4PngBtn">🖼️ 下载 A4 排版 PNG</button>
          <button type="button" class="btn btn-emerald" id="printA4Btn">🖨️ A4 1:1 直接打印（主卡+备用卡）</button>
        </div>
      </div>

      <div class="preview-stage" id="previewStage"></div>
    </section>
  </div>

  <!-- TAB 3: Recent Requests & Blocklist -->
  <div id="tab-records" class="tab-pane" style="display:none">
    <section class="card">
      <h2><span>📋 最近扫码记录（保留 14 天）</span></h2>
      ${
        recentRequests.length === 0
          ? '<div style="color:var(--sub);font-size:13.5px">暂无扫码挪车记录</div>'
          : `<div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>场景 & 留言</th>
                    <th>现场位置</th>
                    <th>回拨电话</th>
                    <th>状态 / 接单</th>
                    <th>设备指纹</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  ${recentRequests
                    .map(
                      (r) => `<tr>
                        <td>${formatTime(r.createdAt)}</td>
                        <td><strong>${escapeHtml(r.scenarioLabel)}</strong><br><span style="color:var(--sub)">${escapeHtml(
                          r.note || '-',
                        )}</span></td>
                        <td>${
                          r.location
                            ? `<a class="btn" style="padding:4px 8px;font-size:12px" href="${escapeHtml(buildBaiduMapsUrl(r.location, settings.carTitle))}" target="_blank" rel="noopener">🗺️ 百度</a> <a class="btn" style="padding:4px 8px;font-size:12px" href="${escapeHtml(buildAmapUrl(r.location, settings.carTitle))}" target="_blank" rel="noopener">🧭 高德</a>${r.location.accuracy ? `<div style="font-size:11px;color:var(--sub);margin-top:3px">±${r.location.accuracy}m</div>` : ''}`
                            : '<span style="color:var(--sub)">未附带</span>'
                        }</td>
                        <td>${r.requesterPhone ? escapeHtml(r.requesterPhone) : '-'}</td>
                        <td>${escapeHtml(r.status)}${
                          r.claimedBy ? ` · ${escapeHtml(r.claimedBy)} (${escapeHtml(r.eta || '')})` : ''
                        }${
                          r.contactSharedByOwner
                            ? ' <span style="color:#6ee7b7">(已主动开放电话)</span>'
                            : r.fallbackUnlockedAt
                              ? ' <span style="color:#fcd34d">(已解锁应急电话)</span>'
                              : ''
                        }</td>
                        <td><code>${escapeHtml(r.deviceHash.slice(0, 10))}</code></td>
                        <td><button type="button" class="btn btn-danger js-block-dev" data-hash="${escapeHtml(
                          r.deviceHash,
                        )}">拉黑30天</button></td>
                      </tr>`,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    </section>

    <section class="card">
      <h2><span>🚫 已拉黑设备列表（30 天自动过期）</span></h2>
      ${
        blockedDevices.length === 0
          ? '<div style="color:var(--sub);font-size:13.5px">当前无被拉黑设备</div>'
          : `<div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>设备指纹</th>
                    <th>原因</th>
                    <th>拉黑时间</th>
                    <th>到期时间</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  ${blockedDevices
                    .map(
                      (b) => `<tr>
                        <td><code>${escapeHtml(b.deviceHash)}</code></td>
                        <td>${escapeHtml(b.reason)}</td>
                        <td>${formatTime(b.blockedAt)}</td>
                        <td>${formatTime(b.expiresAt)}</td>
                        <td><button type="button" class="btn js-unblock-dev" data-hash="${escapeHtml(
                          b.deviceHash,
                        )}">解除拉黑</button></td>
                      </tr>`,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    </section>
  </div>
</div>

<!-- Hidden A4 1:1 Physical Print Sheet -->
<div id="printOnlySheet"></div>

<script>
(function(){
  var STATE = ${clientStateJson};
  var QR_SVG = ${JSON.stringify(qrSvg)};
  var currentStyle = 'obsidian';
  var currentView = 'windshield';

  function esc(s) {
    return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  // Tab switching
  var tabBtns = document.querySelectorAll('.nav-tabs .tab-btn');
  function switchTab(name) {
    for (var i = 0; i < tabBtns.length; i++) {
      var t = tabBtns[i].getAttribute('data-tab');
      tabBtns[i].classList.toggle('active', t === name);
      var pane = document.getElementById('tab-' + t);
      if (pane) pane.style.display = (t === name) ? 'block' : 'none';
    }
  }
  for (var i = 0; i < tabBtns.length; i++) {
    tabBtns[i].addEventListener('click', function() {
      switchTab(this.getAttribute('data-tab'));
    });
  }
  if (STATE.focusPlateTab) switchTab('plate');

  // Card HTML builder
  function buildCardInnerHtml(style, extraClass) {
    var s = STATE.settings;
    var badge = (s.showPlate && s.maskedPlate) ? ('<div class="p-badge">' + esc(s.maskedPlate) + '</div>') : '';
    var brandLabel = style === 'family' ? '隐号挪车 · MASKMOVE · 温馨停靠' : '隐号挪车 · MASKMOVE';
    return '<div class="' + (extraClass || 'plate-card') + ' ' + style + '">' +
      '<div class="ring-bar"></div>' +
      '<div class="p-left">' +
        '<div>' +
          '<div class="p-brand">' + brandLabel + '</div>' +
          '<div class="p-title">' + esc(s.carTitle) + '</div>' +
          badge +
        '</div>' +
        '<div>' +
          '<div class="p-slogan">' + esc(s.slogan) + '</div>' +
          '<div class="p-privacy">不留明文号 · 扫码免关注直达 · 零广告 · 实时回执</div>' +
        '</div>' +
      '</div>' +
      '<div class="p-right">' +
        '<div class="p-qr">' + QR_SVG + '</div>' +
        '<div class="p-scan-tip">扫码一键呼叫车主</div>' +
      '</div>' +
    '</div>';
  }

  function renderPreviewAndPrintSheet() {
    var stage = document.getElementById('previewStage');
    if (currentView === 'windshield') {
      stage.innerHTML = '<div class="windshield-scene">' + buildCardInnerHtml(currentStyle, 'plate-card') + '</div>';
    } else if (currentView === 'flat') {
      stage.innerHTML = buildCardInnerHtml(currentStyle, 'plate-card');
    } else {
      stage.innerHTML =
        '<div class="a4-sheet-preview">' +
          '<div class="a4-header"><strong>A4 1:1 裁切打印排版（90×55mm 标准名片尺寸 × 2 张）</strong> · 沿虚线剪裁即可过塑或放入亚克力卡槽</div>' +
          '<div class="crop-wrapper"><div class="crop-caption">✂️ 主卡（前挡风玻璃左下角） · 90mm × 55mm</div>' + buildCardInnerHtml(currentStyle, 'plate-card') + '</div><br>' +
          '<div class="crop-wrapper"><div class="crop-caption">✂️ 备用卡（副驾侧窗 / 家中留存） · 90mm × 55mm</div>' + buildCardInnerHtml(currentStyle, 'plate-card') + '</div>' +
        '</div>';
    }

    var printSheet = document.getElementById('printOnlySheet');
    printSheet.innerHTML =
      '<div class="print-head">隐号挪车 · MaskMove · A4 1:1 原尺寸打印页（90mm × 55mm）</div>' +
      '<div class="print-sub">打印提示：请在系统打印对话框中勾选“实际大小 / 100% 缩放”并开启“打印背景图形”，沿虚线框裁切。</div>' +
      '<div class="print-crop"><div class="print-tag">✂️ 主卡 · 前挡风玻璃（90×55mm）</div>' + buildCardInnerHtml(currentStyle, 'plate-card print-card') + '</div><br>' +
      '<div class="print-crop"><div class="print-tag">✂️ 备用卡 · 副驾 / 备用（90×55mm）</div>' + buildCardInnerHtml(currentStyle, 'plate-card print-card') + '</div>';
  }

  var styleBtns = document.querySelectorAll('#styleSelector .style-opt');
  for (var i = 0; i < styleBtns.length; i++) {
    styleBtns[i].addEventListener('click', function() {
      for (var j = 0; j < styleBtns.length; j++) styleBtns[j].classList.remove('active');
      this.classList.add('active');
      currentStyle = this.getAttribute('data-style') || 'obsidian';
      renderPreviewAndPrintSheet();
    });
  }

  var viewBtns = document.querySelectorAll('#viewModeSelector .btn');
  for (var i = 0; i < viewBtns.length; i++) {
    viewBtns[i].addEventListener('click', function() {
      currentView = this.getAttribute('data-view') || 'windshield';
      renderPreviewAndPrintSheet();
    });
  }

  // Canvas 300 DPI Card Drawer (1063 x 650 px = 90mm x 55mm @ 300 DPI)
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
    var chars = Array.from(text || '');
    var line = '';
    var lines = [];
    for (var n = 0; n < chars.length; n++) {
      var testLine = line + chars[n];
      if (ctx.measureText(testLine).width > maxWidth && line.length > 0) {
        lines.push(line);
        line = chars[n];
        if (lines.length >= maxLines) break;
      } else {
        line = testLine;
      }
    }
    if (line && lines.length < maxLines) lines.push(line);
    for (var i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], x, y + i * lineHeight);
    }
  }

  function drawCardOnCanvas(ctx, ox, oy, W, H, style) {
    var s = STATE.settings;
    ctx.save();
    ctx.translate(ox, oy);

    // Card background
    roundRect(ctx, 0, 0, W, H, 38);
    if (style === 'obsidian') {
      var grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, '#131923');
      grad.addColorStop(1, '#0b0f15');
      ctx.fillStyle = grad;
    } else if (style === 'glacier') {
      ctx.fillStyle = '#ffffff';
    } else {
      var fgrad = ctx.createLinearGradient(0, 0, W, H);
      fgrad.addColorStop(0, '#fffbeb');
      fgrad.addColorStop(1, '#fef3c7');
      ctx.fillStyle = fgrad;
    }
    ctx.fill();

    // Border
    ctx.lineWidth = 4;
    ctx.strokeStyle = style === 'obsidian' ? '#b45309' : (style === 'glacier' ? '#cbd5e1' : '#f59e0b');
    ctx.stroke();

    // Top Star-Ring bar
    if (style === 'obsidian') {
      var rgrad = ctx.createLinearGradient(60, 0, W - 60, 0);
      rgrad.addColorStop(0, 'rgba(217,119,6,0)');
      rgrad.addColorStop(0.25, '#d97706');
      rgrad.addColorStop(0.5, '#fef08a');
      rgrad.addColorStop(0.75, '#d97706');
      rgrad.addColorStop(1, 'rgba(217,119,6,0)');
      ctx.fillStyle = rgrad;
      ctx.fillRect(60, 2, W - 120, 10);
    } else {
      ctx.fillStyle = style === 'glacier' ? '#0f172a' : '#f59e0b';
      ctx.fillRect(0, 0, W, 12);
    }

    var fg = style === 'obsidian' ? '#f9fafb' : (style === 'glacier' ? '#0f172a' : '#451a03');
    var subFg = style === 'obsidian' ? '#cbd5e1' : (style === 'glacier' ? '#475569' : '#78350f');

    // Brand tag
    ctx.fillStyle = style === 'obsidian' ? '#fcd34d' : subFg;
    ctx.font = '700 26px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText(style === 'family' ? '隐号挪车 · MASKMOVE · 温馨停靠' : '隐号挪车 · MASKMOVE', 54, 82);

    // Main title
    ctx.fillStyle = fg;
    ctx.font = '800 54px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText(s.carTitle, 54, 154);

    // Masked plate badge
    if (s.showPlate && s.maskedPlate) {
      ctx.font = '700 32px ui-monospace,SFMono-Regular,Menlo,monospace';
      var pw = ctx.measureText(s.maskedPlate).width + 38;
      roundRect(ctx, 54, 182, pw, 52, 14);
      ctx.fillStyle = '#059669';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(s.maskedPlate, 73, 219);
    }

    // Slogan
    ctx.fillStyle = subFg;
    ctx.font = '500 31px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    wrapCanvasText(ctx, s.slogan, 54, 480, 560, 44, 2);

    // Privacy footer
    ctx.fillStyle = subFg;
    ctx.globalAlpha = 0.78;
    ctx.font = '500 24px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText('不留明文号 · 扫码免关注直达 · 零广告 · 实时回执', 54, 594);
    ctx.globalAlpha = 1;

    // Right QR white mount
    var boxW = 366, boxH = 420;
    var boxX = W - boxW - 50, boxY = Math.round((H - boxH) / 2);
    roundRect(ctx, boxX, boxY, boxW, boxH, 26);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(15,23,42,0.14)';
    ctx.stroke();

    // Crisp QR matrix rendering
    var mods = STATE.qrModules;
    var qSize = STATE.qrSize;
    var margin = 2;
    var totalMods = qSize + margin * 2;
    var cell = Math.floor(316 / totalMods);
    var qrDrawSize = cell * totalMods;
    var qx = boxX + Math.round((boxW - qrDrawSize) / 2);
    var qy = boxY + 22;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(qx, qy, qrDrawSize, qrDrawSize);
    ctx.fillStyle = '#0f172a';
    for (var r = 0; r < qSize; r++) {
      for (var c = 0; c < qSize; c++) {
        if (mods[r][c]) {
          ctx.fillRect(qx + (c + margin) * cell, qy + (r + margin) * cell, cell, cell);
        }
      }
    }

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 27px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    var tip = '扫码一键呼叫车主';
    var tw = ctx.measureText(tip).width;
    ctx.fillText(tip, boxX + Math.round((boxW - tw) / 2), boxY + boxH - 26);

    ctx.restore();
  }

  function triggerCanvasDownload(canvas, filename) {
    var link = document.createElement('a');
    link.download = filename;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  document.getElementById('downloadPngBtn').addEventListener('click', function() {
    var canvas = document.createElement('canvas');
    canvas.width = 1063;
    canvas.height = 650;
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    drawCardOnCanvas(ctx, 0, 0, 1063, 650, currentStyle);
    triggerCanvasDownload(canvas, '隐号挪车_MaskMove_' + currentStyle + '_300DPI_90x55mm.png');
  });

  document.getElementById('downloadA4PngBtn').addEventListener('click', function() {
    // A4 @ 300 DPI: 2480 x 3508 px
    var canvas = document.createElement('canvas');
    canvas.width = 2480;
    canvas.height = 3508;
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 44px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText('隐号挪车 · MaskMove · A4 1:1 裁切打印图纸 (300 DPI · 90×55mm 双卡)', 180, 210);
    ctx.fillStyle = '#64748b';
    ctx.font = '400 30px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText('打印说明：请按 A4 100% 原比例无缩放打印，沿虚线框剪裁后过塑或放入前挡卡槽。', 180, 268);

    var positions = [
      { x: 180, y: 380, label: '✂️ 主卡（前挡风玻璃 · 90mm × 55mm）' },
      { x: 180, y: 1220, label: '✂️ 备用卡（副驾 / 家中留存 · 90mm × 55mm）' }
    ];
    for (var i = 0; i < positions.length; i++) {
      var p = positions[i];
      ctx.fillStyle = '#475569';
      ctx.font = '600 28px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
      ctx.fillText(p.label, p.x, p.y - 22);
      ctx.save();
      ctx.setLineDash([16, 12]);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 3;
      ctx.strokeRect(p.x - 24, p.y - 24, 1063 + 48, 650 + 48);
      ctx.restore();
      drawCardOnCanvas(ctx, p.x, p.y, 1063, 650, currentStyle);
    }

    triggerCanvasDownload(canvas, '隐号挪车_MaskMove_A4双卡裁切版_' + currentStyle + '_300DPI.png');
  });

  document.getElementById('printA4Btn').addEventListener('click', function() {
    renderPreviewAndPrintSheet();
    window.print();
  });

  // Admin actions
  document.getElementById('copyUrlBtn').addEventListener('click', async function() {
    try {
      await navigator.clipboard.writeText(STATE.scanUrl);
      this.textContent = '✅ 已复制';
      var self = this;
      setTimeout(function() { self.textContent = '📋 复制链接'; }, 1800);
    } catch (e) {
      prompt('复制扫码链接：', STATE.scanUrl);
    }
  });

  document.getElementById('rotateTokenBtn').addEventListener('click', async function() {
    if (!confirm('确认轮换码牌密钥吗？轮换后旧二维码将立即返回 404 作废，需重新打印或保存新二维码。')) return;
    var res = await fetch('/api/admin/rotate-token', { method: 'POST' });
    var data = await res.json();
    if (res.ok && data.ok) {
      location.reload();
    } else {
      alert((data && data.message) || '轮换失败');
    }
  });

  document.getElementById('testNotifyBtn').addEventListener('click', async function() {
    var toast = document.getElementById('notifyToast');
    toast.style.display = 'block';
    toast.textContent = '正在向所有已配置通道发送测试消息...';
    var res = await fetch('/api/admin/test-notify', { method: 'POST' });
    var data = await res.json();
    if (!res.ok || !data.ok) {
      toast.textContent = '❌ ' + ((data && data.message) || '发送失败');
      return;
    }
    var summary = (data.results || []).map(function(r) {
      return r.channel + ':' + (r.ok ? '成功' : ('失败(' + r.detail + ')'));
    }).join(' | ');
    toast.textContent = summary ? ('推送结果：' + summary) : '未配置任何推送通道，请先设置 FEISHU_WEBHOOK_URL 或 PUSHPLUS_TOKEN';
  });

  document.getElementById('settingsForm').addEventListener('submit', async function(e) {
    e.preventDefault();
    var toast = document.getElementById('settingsToast');
    var selectedPpChannels = [];
    var ppBoxes = document.querySelectorAll('.js-pp-ch:checked');
    for (var idx = 0; idx < ppBoxes.length; idx++) {
      selectedPpChannels.push(ppBoxes[idx].value);
    }
    var payload = {
      carTitle: document.getElementById('f_carTitle').value.trim(),
      maskedPlate: document.getElementById('f_maskedPlate').value.trim(),
      showPlate: document.getElementById('f_showPlate').checked,
      ownerMode: document.getElementById('f_ownerMode').value,
      slogan: document.getElementById('f_slogan').value.trim(),
      cooldownSeconds: Number(document.getElementById('f_cooldown').value),
      noLocDelaySeconds: Number(document.getElementById('f_noLocDelay').value),
      dailyLimit: Number(document.getElementById('f_dailyLimit').value),
      urgeAfterSeconds: Number(document.getElementById('f_urgeAfter').value),
      pushplusChannels: selectedPpChannels,
      escalationMode: document.getElementById('f_escalationMode').value,
      fallbackPhoneEnabled: document.getElementById('f_fallbackEnabled').checked,
      fallbackAfterUrgeSeconds: Number(document.getElementById('f_fallbackSec').value)
    };
    var res = await fetch('/api/admin/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
    var data = await res.json();
    toast.style.display = 'block';
    if (res.ok && data.ok) {
      STATE.settings = data.settings;
      renderPreviewAndPrintSheet();
      toast.textContent = '✅ 设置已保存，挪车牌预览已同步更新';
    } else {
      toast.textContent = '❌ ' + ((data && data.message) || '保存失败');
    }
  });

  document.getElementById('logoutBtn').addEventListener('click', async function() {
    await fetch('/api/admin/logout', { method: 'POST' });
    location.reload();
  });

  var blockBtns = document.querySelectorAll('.js-block-dev');
  for (var i = 0; i < blockBtns.length; i++) {
    blockBtns[i].addEventListener('click', async function() {
      var hash = this.getAttribute('data-hash');
      if (!confirm('确认拉黑设备 ' + hash.slice(0, 10) + ' 30 天？')) return;
      var res = await fetch('/api/admin/block', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ deviceHash: hash, reason: '管理后台手动拉黑' })
      });
      if (res.ok) location.reload();
    });
  }

  var unblockBtns = document.querySelectorAll('.js-unblock-dev');
  for (var i = 0; i < unblockBtns.length; i++) {
    unblockBtns[i].addEventListener('click', async function() {
      var hash = this.getAttribute('data-hash');
      var res = await fetch('/api/admin/unblock', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ deviceHash: hash })
      });
      if (res.ok) location.reload();
    });
  }

  renderPreviewAndPrintSheet();
})();
</script>
</body>
</html>`;
}
