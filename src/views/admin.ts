import { buildAmapUrl, buildBaiduMapsUrl } from '../geo';
import {
  A4_SHEET_PX,
  BACK_MINIMAL_CAPTION,
  PLATE_SIZE_PRESETS,
  QR_SIZE_PRESETS,
  computeFrontCardLayout,
  computeQrPixelLayout,
} from '../plate-spec';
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
  const qrSvg = renderQrSvg(scanUrl, { margin: 3, darkColor: '#000000', lightColor: '#ffffff' });

  const qrLayouts = {
    compact24: computeQrPixelLayout(
      qr.size,
      QR_SIZE_PRESETS.compact24.sizePx,
      QR_SIZE_PRESETS.compact24.quietModulesMin,
    ),
    standard32: computeQrPixelLayout(
      qr.size,
      QR_SIZE_PRESETS.standard32.sizePx,
      QR_SIZE_PRESETS.standard32.quietModulesMin,
    ),
  };

  const frontLayouts = {
    cr80: {
      compact24: computeFrontCardLayout('cr80', 'compact24'),
      standard32: computeFrontCardLayout('cr80', 'standard32'),
    },
    business90: {
      compact24: computeFrontCardLayout('business90', 'compact24'),
      standard32: computeFrontCardLayout('business90', 'standard32'),
    },
  };

  const clientStateJson = JSON.stringify({
    scanUrl,
    settings,
    qrModules: qr.modules,
    qrSize: qr.size,
    focusPlateTab: Boolean(focusPlateTab),
    plateSpec: {
      sizes: PLATE_SIZE_PRESETS,
      qrSizes: QR_SIZE_PRESETS,
      qrLayouts,
      frontLayouts,
      a4: A4_SHEET_PX,
      backMinimalCaption: BACK_MINIMAL_CAPTION,
    },
  }).replace(/</g, '\\u003c');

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
.plate-config-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:14px}
@media(max-width:720px){.plate-config-grid{grid-template-columns:1fr}}
.opt-group{background:var(--card2);border:1px solid var(--line);border-radius:12px;padding:10px 12px}
.opt-group-label{font-size:12px;color:var(--sub);font-weight:600;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center}
.seg-group{display:flex;gap:8px;flex-wrap:wrap}
.seg-btn{
  flex:1 1 160px;appearance:none;border:1px solid var(--line);background:var(--card);color:var(--txt);
  border-radius:10px;padding:8px 10px;text-align:left;cursor:pointer;font:inherit;
}
.seg-btn strong{display:block;font-size:13px;line-height:1.3}
.seg-btn span{display:block;font-size:11.5px;color:var(--sub);margin-top:2px;line-height:1.35}
.seg-btn.active{border-color:var(--gold);background:rgba(245,158,11,.15)}
.seg-btn.active strong{color:#fef3c7}
.btn.active-view{border-color:var(--gold);background:rgba(245,158,11,.15);color:#fef3c7}
.spec-banner{
  margin-bottom:12px;padding:9px 12px;border-radius:10px;background:rgba(15,23,42,.55);
  border:1px solid var(--line);font-size:12.5px;color:#cbd5e1;display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;
}
.spec-banner strong{color:#fde68a}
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
  width:410px;height:259px; /* default 85.5:54 CR80 aspect ratio */
  border-radius:15px;padding:17px 19px;position:relative;overflow:hidden;
  display:flex;justify-content:space-between;align-items:center;gap:14px;
  box-shadow:0 12px 28px rgba(0,0,0,.35);
}
.plate-card.size-cr80{width:410px;height:259px;border-radius:15px;padding:17px 19px;gap:14px}
.plate-card.size-business90{width:432px;height:264px;border-radius:17px;padding:18px 20px;gap:16px}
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
.p-brand{font-size:10.5px;font-weight:700;letter-spacing:.1em;opacity:.75}
.p-title{font-size:20px;font-weight:800;line-height:1.2;margin-top:6px}
.plate-card.size-business90 .p-title{font-size:22px}
.plate-card.size-cr80.qr-standard32 .p-title{font-size:18.5px}
.p-badge{
  display:inline-block;margin-top:8px;padding:3px 9px;border-radius:6px;
  font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;font-weight:700;
  background:#059669;color:#fff;align-self:flex-start;
}
.p-slogan{font-size:12px;line-height:1.42;opacity:.86;margin-top:auto}
.plate-card.size-cr80.qr-standard32 .p-slogan{font-size:11.5px}
.p-privacy{font-size:10px;opacity:.62;margin-top:6px}
.plate-card.size-cr80.qr-standard32 .p-privacy{font-size:9.5px}
.p-right{
  flex:0 0 115px;width:115px;display:flex;flex-direction:column;align-items:center;justify-content:center;
  background:#ffffff;padding:0 0 6px;border-radius:9px;border:1px solid rgba(15,23,42,.12);overflow:hidden;
}
.p-qr{width:115px;height:115px;background:#ffffff}
.p-qr svg{width:100%;height:100%;display:block;image-rendering:pixelated}
.p-scan-tip{font-size:10px;font-weight:700;color:#0f172a;margin-top:2px;letter-spacing:.03em;line-height:1.2}
.plate-card.qr-compact24 .p-right{flex:0 0 115px;width:115px}
.plate-card.qr-compact24 .p-qr{width:115px;height:115px}
.plate-card.qr-compact24 .p-scan-tip{font-size:10px}
.plate-card.qr-standard32 .p-right{flex:0 0 154px;width:154px;padding:0 0 7px;border-radius:10px}
.plate-card.qr-standard32 .p-qr{width:154px;height:154px}
.plate-card.qr-standard32 .p-scan-tip{font-size:11px;margin-top:3px}

/* Minimalist Back Card */
.plate-card.card-back{justify-content:center;align-items:center;flex-direction:column;text-align:center}
.plate-card.card-back.obsidian{background:#0f1218;border:1.5px solid rgba(255,255,255,.08)}
.plate-card.card-back.glacier{background:#ffffff;border:1.5px solid #e2e8f0}
.plate-card.card-back.family{background:linear-gradient(145deg,#fffcf2 0%,#fdf4d7 100%);border:1.5px solid rgba(217,119,6,.24)}
.back-inner{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;width:62%}
.back-hairline{width:100%;height:1.5px;border-radius:999px}
.plate-card.card-back.obsidian .back-hairline{
  background:linear-gradient(90deg,transparent,rgba(245,158,11,.32) 35%,rgba(254,240,138,.48) 50%,rgba(245,158,11,.32) 65%,transparent);
}
.plate-card.card-back.glacier .back-hairline{
  background:linear-gradient(90deg,transparent,rgba(15,23,42,.2) 50%,transparent);
}
.plate-card.card-back.family .back-hairline{
  background:linear-gradient(90deg,transparent,rgba(217,119,6,.34) 50%,transparent);
}
.back-caption{font-size:10.5px;letter-spacing:.14em;font-weight:500}
.plate-card.card-back.obsidian .back-caption{color:rgba(203,213,225,.45)}
.plate-card.card-back.glacier .back-caption{color:rgba(71,85,105,.52)}
.plate-card.card-back.family .back-caption{color:rgba(120,53,15,.48)}

/* A4 Print Sheet (both screen A4 preview & @media print 1:1 physical mm) */
.a4-sheet-preview{
  background:#fff;color:#111827;padding:24px;border-radius:10px;width:100%;max-width:620px;
}
.a4-header{font-size:13px;color:#475569;margin-bottom:14px;border-bottom:1px solid #e2e8f0;padding-bottom:8px}
.crop-wrapper{display:inline-block;margin-bottom:16px}
.crop-frame{display:inline-block;padding:0;border:1.5px dashed #94a3b8;line-height:0}
.crop-caption{font-size:11.5px;color:#64748b;margin-bottom:6px;font-weight:600}

#printOnlySheet{display:none}
@media print{
  @page{size:A4 portrait;margin:14mm}
  body{background:#fff !important;color:#000 !important;padding:0 !important}
  .container{display:none !important}
  #printOnlySheet{display:block !important;font-family:"PingFang SC","Microsoft YaHei",sans-serif}
  .print-head{font-size:11pt;font-weight:700;margin-bottom:4mm;color:#111}
  .print-sub{font-size:8.5pt;color:#475569;margin-bottom:8mm}
  .print-crop{display:inline-block;margin-bottom:9mm;page-break-inside:avoid}
  .print-cut-frame{display:inline-block;padding:0;border:0.35mm dashed #64748b;line-height:0}
  .print-tag{font-size:8pt;color:#475569;margin-bottom:2mm}
  .print-card{
    padding:3.8mm 4.2mm;position:relative;overflow:hidden;
    display:flex;justify-content:space-between;align-items:center;gap:3.2mm;
    -webkit-print-color-adjust:exact;print-color-adjust:exact;
  }
  .print-card.size-cr80{width:85.5mm !important;height:54mm !important;border-radius:3.18mm}
  .print-card.size-business90{width:90mm !important;height:55mm !important;border-radius:3.5mm}
  .print-card .p-title{font-size:12.8pt}
  .print-card.size-business90 .p-title{font-size:13.5pt}
  .print-card.size-cr80.qr-standard32 .p-title{font-size:11.6pt}
  .print-card .p-brand{font-size:6.8pt}
  .print-card .p-badge{font-size:8.2pt;padding:0.8mm 2mm}
  .print-card .p-slogan{font-size:7.6pt}
  .print-card.size-cr80.qr-standard32 .p-slogan{font-size:7pt}
  .print-card .p-privacy{font-size:6.2pt}
  .print-card.qr-compact24 .p-right{flex:0 0 24mm;width:24mm;padding:0 0 1.3mm;border-radius:2mm}
  .print-card.qr-compact24 .p-qr{width:24mm;height:24mm}
  .print-card.qr-compact24 .p-scan-tip{font-size:6pt;margin-top:0.5mm}
  .print-card.qr-standard32 .p-right{flex:0 0 32mm;width:32mm;padding:0 0 1.6mm;border-radius:2.2mm}
  .print-card.qr-standard32 .p-qr{width:32mm;height:32mm}
  .print-card.qr-standard32 .p-scan-tip{font-size:6.8pt;margin-top:0.7mm}
  .print-card.card-back{justify-content:center;align-items:center;flex-direction:column}
  .print-card.card-back .back-hairline{height:0.35mm}
  .print-card.card-back .back-caption{font-size:6.5pt;letter-spacing:0.12em}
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
        <span>🪪 隐号挪车 · MaskMove 码牌生成器（300 DPI / CR80 PVC / A4）</span>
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

      <div class="plate-config-grid">
        <div class="opt-group">
          <div class="opt-group-label"><span>📐 卡片物理尺寸（300 DPI 原尺寸导出）</span></div>
          <div class="seg-group" id="sizeSelector">
            <button type="button" class="seg-btn active" data-size="cr80">
              <strong>85.5 × 54 mm（淘宝 PVC 银行卡直印 · CR80 标准）</strong>
              <span>1010×638 px · 满出血免裁切，直传淘宝做 0.76mm 哑光双面 PVC 卡</span>
            </button>
            <button type="button" class="seg-btn" data-size="business90">
              <strong>90 × 55 mm（名片 / A4 过塑裁剪版）</strong>
              <span>1063×650 px · 兼容名片卡套与家用 A4 打印过塑裁切</span>
            </button>
          </div>
        </div>

        <div class="opt-group">
          <div class="opt-group-label"><span>🔍 二维码尺寸模式（防远距偷扫优化）</span></div>
          <div class="seg-group" id="qrSizeSelector">
            <button type="button" class="seg-btn active" data-qr-size="compact24">
              <strong>2.4 cm 防远扫小码（推荐）</strong>
              <span>283×283 px · 走近 20–40cm 秒扫，1米外难偷扫</span>
            </button>
            <button type="button" class="seg-btn" data-qr-size="standard32">
              <strong>3.2 cm 标准码（常规尺寸）</strong>
              <span>378×378 px · 常规易扫尺寸，远距容错更高</span>
            </button>
          </div>
        </div>

        <div class="opt-group">
          <div class="opt-group-label"><span>🫥 素面背卡样式（平时反插卡袋隐藏二维码）</span></div>
          <div class="seg-group" id="backCaptionSelector">
            <button type="button" class="seg-btn active" data-back-caption="blank">
              <strong>纯素面无字</strong>
              <span>仅保留极细星环/主题暗线，反插即彻底隐身</span>
            </button>
            <button type="button" class="seg-btn" data-back-caption="minimal">
              <strong>极小字「正常停放中 · MaskMove」</strong>
              <span>超淡哑光提示语，美观低调不漏码</span>
            </button>
          </div>
        </div>

        <div class="opt-group">
          <div class="opt-group-label"><span>📄 A4 1:1 裁切排版组合</span></div>
          <div class="seg-group" id="a4LayoutSelector">
            <button type="button" class="seg-btn active" data-a4-layout="front_back">
              <strong>正面 + 素面背卡</strong>
              <span>家用 A4 剪裁对折过塑，正反两用</span>
            </button>
            <button type="button" class="seg-btn" data-a4-layout="double_front">
              <strong>2× 正面（主卡 + 备用卡）</strong>
              <span>前挡主卡 + 副驾 / 家中留存备用</span>
            </button>
          </div>
        </div>
      </div>

      <div class="btn-row" style="margin-bottom:12px;justify-content:space-between;align-items:center">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <div style="display:flex;gap:6px;flex-wrap:wrap" id="viewModeSelector">
            <button type="button" class="btn active-view" data-view="windshield">🚘 前挡风玻璃预览</button>
            <button type="button" class="btn" data-view="flat">🪪 1:1 平面卡片</button>
            <button type="button" class="btn" data-view="a4">📄 A4 裁切排版</button>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap" id="cardSideSelector">
            <button type="button" class="btn active-view" data-side="front">正面</button>
            <button type="button" class="btn" data-side="back">背面 · 素面隐藏</button>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-gold" id="downloadPngBtn">📥 下载正面 PNG (300 DPI · 1010×638)</button>
          <button type="button" class="btn" id="downloadBackPngBtn">🖤 导出配套素面背卡 PNG（300 DPI · 1010×638）</button>
          <button type="button" class="btn" id="downloadA4PngBtn">🖼️ 下载 A4 排版 PNG</button>
          <button type="button" class="btn btn-emerald" id="printA4Btn">🖨️ A4 1:1 直接打印</button>
        </div>
      </div>

      <div class="spec-banner" id="plateSpecBanner"></div>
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
  var QR_SVG = ${JSON.stringify(qrSvg).replace(/</g, '\\u003c')};
  var currentStyle = 'obsidian';
  var currentSize = 'cr80';
  var currentQrSize = 'compact24';
  var currentView = 'windshield';
  var currentSide = 'front';
  var currentBackCaption = 'blank';
  var currentA4Layout = 'front_back';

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

  function getSizeSpec() {
    return STATE.plateSpec.sizes[currentSize];
  }

  function getQrSpec() {
    return STATE.plateSpec.qrSizes[currentQrSize];
  }

  function getQrLayout() {
    return STATE.plateSpec.qrLayouts[currentQrSize];
  }

  function setActiveInGroup(selector, attrName, attrVal, activeClass) {
    var btns = document.querySelectorAll(selector);
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle(activeClass, btns[i].getAttribute(attrName) === attrVal);
    }
  }

  function syncPlateControlsUi() {
    var sizeSpec = getSizeSpec();
    var qrSpec = getQrSpec();
    var qrLayout = getQrLayout();

    setActiveInGroup('#styleSelector .style-opt', 'data-style', currentStyle, 'active');
    setActiveInGroup('#sizeSelector .seg-btn', 'data-size', currentSize, 'active');
    setActiveInGroup('#qrSizeSelector .seg-btn', 'data-qr-size', currentQrSize, 'active');
    setActiveInGroup('#backCaptionSelector .seg-btn', 'data-back-caption', currentBackCaption, 'active');
    setActiveInGroup('#a4LayoutSelector .seg-btn', 'data-a4-layout', currentA4Layout, 'active');
    setActiveInGroup('#viewModeSelector .btn', 'data-view', currentView, 'active-view');
    setActiveInGroup('#cardSideSelector .btn', 'data-side', currentSide, 'active-view');

    var dimText = sizeSpec.widthPx + '×' + sizeSpec.heightPx;
    document.getElementById('downloadPngBtn').textContent = '📥 下载正面 PNG (300 DPI · ' + dimText + ')';
    document.getElementById('downloadBackPngBtn').textContent =
      '🖤 导出配套素面背卡 PNG（300 DPI · ' + dimText + '）';

    var banner = document.getElementById('plateSpecBanner');
    var pvcHint =
      currentSize === 'cr80'
        ? '淘宝方案 1（纯静电卡袋 + 0.76mm 哑光双面 PVC 银行卡）：直接上传正面 + 素面背卡 PNG，无需手动裁剪'
        : '家用 A4 打印过塑或名片卡套：打印时务必勾选「实际大小 / 100% 缩放」沿虚线裁切';
    banner.innerHTML =
      '<span><strong>物理尺寸：</strong>' +
      esc(sizeSpec.widthMm + ' × ' + sizeSpec.heightMm + ' mm') +
      '（' +
      dimText +
      ' px @ 300 DPI）</span>' +
      '<span><strong>二维码：</strong>' +
      esc(qrSpec.name) +
      ' · ' +
      qrSpec.sizeMm +
      '×' +
      qrSpec.sizeMm +
      ' mm（' +
      qrSpec.sizePx +
      '×' +
      qrSpec.sizePx +
      ' px，整数网格 ' +
      qrLayout.cellPx +
      'px/格 + ' +
      qrLayout.quietPx +
      'px 纯白留边）</span>' +
      '<span>' +
      esc(pvcHint) +
      '</span>';
  }

  // Card HTML builders
  function buildFrontCardHtml(style, extraClass) {
    var s = STATE.settings;
    var badge = s.showPlate && s.maskedPlate ? '<div class="p-badge">' + esc(s.maskedPlate) + '</div>' : '';
    var brandLabel = style === 'family' ? '隐号挪车 · MASKMOVE · 温馨停靠' : '隐号挪车 · MASKMOVE';
    var cls =
      (extraClass || 'plate-card') +
      ' ' +
      style +
      ' size-' +
      currentSize +
      ' qr-' +
      currentQrSize;
    return (
      '<div class="' +
      cls +
      '">' +
      '<div class="ring-bar"></div>' +
      '<div class="p-left">' +
      '<div>' +
      '<div class="p-brand">' +
      brandLabel +
      '</div>' +
      '<div class="p-title">' +
      esc(s.carTitle) +
      '</div>' +
      badge +
      '</div>' +
      '<div>' +
      '<div class="p-slogan">' +
      esc(s.slogan) +
      '</div>' +
      '<div class="p-privacy">不留明文号 · 扫码免关注直达 · 零广告 · 实时回执</div>' +
      '</div>' +
      '</div>' +
      '<div class="p-right">' +
      '<div class="p-qr">' +
      QR_SVG +
      '</div>' +
      '<div class="p-scan-tip">扫码一键呼叫车主</div>' +
      '</div>' +
      '</div>'
    );
  }

  function buildBackCardHtml(style, extraClass) {
    var cls = (extraClass || 'plate-card') + ' card-back ' + style + ' size-' + currentSize;
    var captionHtml =
      currentBackCaption === 'minimal'
        ? '<div class="back-caption">' + esc(STATE.plateSpec.backMinimalCaption) + '</div>'
        : '';
    return (
      '<div class="' +
      cls +
      '">' +
      '<div class="back-inner">' +
      '<div class="back-hairline"></div>' +
      captionHtml +
      '</div>' +
      '</div>'
    );
  }

  function buildSelectedSideCardHtml(style, extraClass) {
    return currentSide === 'back' ? buildBackCardHtml(style, extraClass) : buildFrontCardHtml(style, extraClass);
  }

  function renderPreviewAndPrintSheet() {
    syncPlateControlsUi();
    var sizeSpec = getSizeSpec();
    var qrSpec = getQrSpec();
    var sizeLabel = sizeSpec.widthMm + ' × ' + sizeSpec.heightMm + ' mm';
    var secondCardHtml =
      currentA4Layout === 'front_back'
        ? buildBackCardHtml(currentStyle, 'plate-card')
        : buildFrontCardHtml(currentStyle, 'plate-card');
    var secondCaption =
      currentA4Layout === 'front_back'
        ? '✂️ 配套素面背卡（反插隐藏 · ' + sizeLabel + '）'
        : '✂️ 备用卡（副驾侧窗 / 家中留存 · ' + sizeLabel + '）';

    var stage = document.getElementById('previewStage');
    if (currentView === 'windshield') {
      stage.innerHTML =
        '<div class="windshield-scene">' + buildSelectedSideCardHtml(currentStyle, 'plate-card') + '</div>';
    } else if (currentView === 'flat') {
      stage.innerHTML = buildSelectedSideCardHtml(currentStyle, 'plate-card');
    } else {
      var a4Title =
        currentA4Layout === 'front_back'
          ? 'A4 1:1 裁切打印排版（' + sizeLabel + ' · 正面 + 素面背卡 · 二维码 ' + qrSpec.sizeMm + 'mm）'
          : 'A4 1:1 裁切打印排版（' + sizeLabel + ' × 2 张正面 · 二维码 ' + qrSpec.sizeMm + 'mm）';
      stage.innerHTML =
        '<div class="a4-sheet-preview">' +
        '<div class="a4-header"><strong>' +
        esc(a4Title) +
        '</strong> · 沿虚线剪裁即可过塑或放入前挡静电卡袋</div>' +
        '<div class="crop-wrapper"><div class="crop-caption">✂️ 正面主卡（前挡风玻璃左下角 · ' +
        esc(sizeLabel) +
        '）</div><div class="crop-frame">' +
        buildFrontCardHtml(currentStyle, 'plate-card') +
        '</div></div><br>' +
        '<div class="crop-wrapper"><div class="crop-caption">' +
        esc(secondCaption) +
        '</div><div class="crop-frame">' +
        secondCardHtml +
        '</div></div>' +
        '</div>';
    }

    var printSecondCardHtml =
      currentA4Layout === 'front_back'
        ? buildBackCardHtml(currentStyle, 'plate-card print-card')
        : buildFrontCardHtml(currentStyle, 'plate-card print-card');
    var printSheet = document.getElementById('printOnlySheet');
    printSheet.innerHTML =
      '<div class="print-head">隐号挪车 · MaskMove · A4 1:1 原尺寸打印页（' +
      esc(sizeLabel) +
      ' · 二维码 ' +
      qrSpec.sizeMm +
      'mm）</div>' +
      '<div class="print-sub">打印提示：请在系统打印对话框中勾选“实际大小 / 100% 缩放”并开启“打印背景图形”，沿虚线框 1:1 裁切。</div>' +
      '<div class="print-crop"><div class="print-tag">✂️ 正面主卡 · 前挡风玻璃（' +
      esc(sizeLabel) +
      '）</div><div class="print-cut-frame">' +
      buildFrontCardHtml(currentStyle, 'plate-card print-card') +
      '</div></div><br>' +
      '<div class="print-crop"><div class="print-tag">' +
      esc(secondCaption) +
      '</div><div class="print-cut-frame">' +
      printSecondCardHtml +
      '</div></div>';
  }

  function bindSelector(selector, attrName, onSelect) {
    var btns = document.querySelectorAll(selector);
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function() {
        var val = this.getAttribute(attrName);
        if (val) {
          onSelect(val);
          renderPreviewAndPrintSheet();
        }
      });
    }
  }

  bindSelector('#styleSelector .style-opt', 'data-style', function(val) {
    currentStyle = val;
  });
  bindSelector('#sizeSelector .seg-btn', 'data-size', function(val) {
    currentSize = val;
  });
  bindSelector('#qrSizeSelector .seg-btn', 'data-qr-size', function(val) {
    currentQrSize = val;
  });
  bindSelector('#backCaptionSelector .seg-btn', 'data-back-caption', function(val) {
    currentBackCaption = val;
    if (currentView !== 'a4') currentSide = 'back';
  });
  bindSelector('#a4LayoutSelector .seg-btn', 'data-a4-layout', function(val) {
    currentA4Layout = val;
  });
  bindSelector('#viewModeSelector .btn', 'data-view', function(val) {
    currentView = val;
  });
  bindSelector('#cardSideSelector .btn', 'data-side', function(val) {
    currentSide = val;
    if (currentView === 'a4') currentView = 'windshield';
  });

  // Canvas 300 DPI Card Drawer (supports 1010x638 CR80 & 1063x650 Business Card)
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

  function fitCanvasText(ctx, text, weight, startPx, minPx, maxWidth, fontFamily) {
    var px = startPx;
    while (px > minPx) {
      ctx.font = weight + ' ' + px + 'px ' + fontFamily;
      if (ctx.measureText(text).width <= maxWidth) break;
      px -= 2;
    }
    ctx.font = weight + ' ' + px + 'px ' + fontFamily;
    if (ctx.measureText(text).width <= maxWidth) return text;
    var out = text;
    while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
      out = out.slice(0, -1);
    }
    return out + '…';
  }

  function fillCardThemeBackground(ctx, W, H, style) {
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
    ctx.fillRect(0, 0, W, H);
  }

  function drawTopAccentBar(ctx, W, style, insetY) {
    if (style === 'obsidian') {
      var rgrad = ctx.createLinearGradient(60, 0, W - 60, 0);
      rgrad.addColorStop(0, 'rgba(217,119,6,0)');
      rgrad.addColorStop(0.25, '#d97706');
      rgrad.addColorStop(0.5, '#fef08a');
      rgrad.addColorStop(0.75, '#d97706');
      rgrad.addColorStop(1, 'rgba(217,119,6,0)');
      ctx.fillStyle = rgrad;
      ctx.fillRect(60, insetY, W - 120, 10);
    } else {
      ctx.fillStyle = style === 'glacier' ? '#0f172a' : '#f59e0b';
      ctx.fillRect(0, insetY, W, 12);
    }
  }

  function drawFrontCardOnCanvas(ctx, ox, oy, sizeId, style, qrSizeId, fullBleed) {
    var s = STATE.settings;
    var sizeSpec = STATE.plateSpec.sizes[sizeId];
    var layout = STATE.plateSpec.frontLayouts[sizeId][qrSizeId];
    var qrLayout = STATE.plateSpec.qrLayouts[qrSizeId];
    var W = sizeSpec.widthPx;
    var H = sizeSpec.heightPx;
    var R = sizeSpec.cornerRadiusPx;
    var fontStack = '-apple-system,"PingFang SC","Microsoft YaHei",sans-serif';

    ctx.save();
    ctx.translate(ox, oy);

    if (fullBleed) {
      fillCardThemeBackground(ctx, W, H, style);
      ctx.save();
      roundRect(ctx, 12, 12, W - 24, H - 24, Math.max(10, R - 10));
      ctx.clip();
      drawTopAccentBar(ctx, W, style, 12);
      ctx.restore();
      roundRect(ctx, 12, 12, W - 24, H - 24, Math.max(10, R - 10));
      ctx.lineWidth = 2.5;
      ctx.strokeStyle =
        style === 'obsidian'
          ? 'rgba(245,158,11,0.42)'
          : style === 'glacier'
            ? '#cbd5e1'
            : 'rgba(245,158,11,0.75)';
      ctx.stroke();
    } else {
      ctx.save();
      roundRect(ctx, 0, 0, W, H, R);
      ctx.clip();
      fillCardThemeBackground(ctx, W, H, style);
      drawTopAccentBar(ctx, W, style, 0);
      ctx.restore();
      roundRect(ctx, 0, 0, W, H, R);
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = style === 'obsidian' ? '#b45309' : style === 'glacier' ? '#cbd5e1' : '#f59e0b';
      ctx.stroke();
    }

    var fg = style === 'obsidian' ? '#f9fafb' : style === 'glacier' ? '#0f172a' : '#451a03';
    var subFg = style === 'obsidian' ? '#cbd5e1' : style === 'glacier' ? '#475569' : '#78350f';
    var lx = layout.leftX;

    // Brand tag
    ctx.fillStyle = style === 'obsidian' ? '#fcd34d' : subFg;
    ctx.font = '700 25px ' + fontStack;
    ctx.fillText(style === 'family' ? '隐号挪车 · MASKMOVE · 温馨停靠' : '隐号挪车 · MASKMOVE', lx, 84);

    // Main title
    ctx.fillStyle = fg;
    var fittedTitle = fitCanvasText(ctx, s.carTitle, '800', 52, 34, layout.leftMaxWidth, fontStack);
    ctx.fillText(fittedTitle, lx, 154);

    // Masked plate badge
    if (s.showPlate && s.maskedPlate) {
      var monoFont = 'ui-monospace,SFMono-Regular,Menlo,monospace';
      var fittedPlate = fitCanvasText(
        ctx,
        s.maskedPlate,
        '700',
        31,
        24,
        Math.max(120, layout.leftMaxWidth - 38),
        monoFont,
      );
      var pw = ctx.measureText(fittedPlate).width + 38;
      roundRect(ctx, lx, 182, pw, 52, 14);
      ctx.fillStyle = '#059669';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(fittedPlate, lx + 19, 219);
    }

    // Slogan
    ctx.fillStyle = subFg;
    var sloganFontPx = layout.leftMaxWidth < 530 ? 28 : 30;
    ctx.font = '500 ' + sloganFontPx + 'px ' + fontStack;
    wrapCanvasText(ctx, s.slogan, lx, H - 158, layout.leftMaxWidth, 42, 2);

    // Privacy footer
    ctx.fillStyle = subFg;
    ctx.globalAlpha = 0.78;
    var fittedFooter = fitCanvasText(
      ctx,
      '不留明文号 · 扫码免关注直达 · 零广告 · 实时回执',
      '500',
      23,
      16,
      layout.leftMaxWidth,
      fontStack,
    );
    ctx.fillText(fittedFooter, lx, H - 54);
    ctx.globalAlpha = 1;

    // Right QR pure-white mount (283x283 @ 2.4cm or 378x378 @ 3.2cm)
    roundRect(
      ctx,
      layout.qrMountX,
      layout.qrMountY,
      layout.qrMountWidth,
      layout.qrMountHeight,
      layout.qrMountRadiusPx,
    );
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(15,23,42,0.14)';
    ctx.stroke();

    // Crisp integer-pixel QR modules: pure #000000 on pure #FFFFFF
    var mods = STATE.qrModules;
    var qSize = qrLayout.qrSize;
    var cell = qrLayout.cellPx;
    var qx = Math.round(layout.qrBoxX) + qrLayout.quietPx;
    var qy = Math.round(layout.qrBoxY) + qrLayout.quietPx;
    ctx.fillStyle = '#000000';
    for (var r = 0; r < qSize; r++) {
      for (var c = 0; c < qSize; c++) {
        if (mods[r][c]) {
          ctx.fillRect(qx + c * cell, qy + r * cell, cell, cell);
        }
      }
    }

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 ' + layout.qrTipFontPx + 'px ' + fontStack;
    var tip = '扫码一键呼叫车主';
    var tw = ctx.measureText(tip).width;
    ctx.fillText(tip, layout.qrMountX + Math.round((layout.qrMountWidth - tw) / 2), layout.qrTipY);

    ctx.restore();
  }

  function drawBackCardOnCanvas(ctx, ox, oy, sizeId, style, backCaptionMode, fullBleed) {
    var sizeSpec = STATE.plateSpec.sizes[sizeId];
    var W = sizeSpec.widthPx;
    var H = sizeSpec.heightPx;
    var R = sizeSpec.cornerRadiusPx;
    var fontStack = '-apple-system,"PingFang SC","Microsoft YaHei",sans-serif';

    ctx.save();
    ctx.translate(ox, oy);

    function fillBackSurface() {
      if (style === 'obsidian') {
        ctx.fillStyle = '#0f1218';
      } else if (style === 'glacier') {
        ctx.fillStyle = '#ffffff';
      } else {
        var bgrad = ctx.createLinearGradient(0, 0, W, H);
        bgrad.addColorStop(0, '#fffcf2');
        bgrad.addColorStop(1, '#fdf4d7');
        ctx.fillStyle = bgrad;
      }
      ctx.fillRect(0, 0, W, H);
    }

    if (fullBleed) {
      fillBackSurface();
      roundRect(ctx, 12, 12, W - 24, H - 24, Math.max(10, R - 10));
      ctx.lineWidth = 2;
      ctx.strokeStyle =
        style === 'obsidian'
          ? 'rgba(255,255,255,0.08)'
          : style === 'glacier'
            ? '#e2e8f0'
            : 'rgba(217,119,6,0.22)';
      ctx.stroke();
    } else {
      ctx.save();
      roundRect(ctx, 0, 0, W, H, R);
      ctx.clip();
      fillBackSurface();
      ctx.restore();
      roundRect(ctx, 0, 0, W, H, R);
      ctx.lineWidth = 3;
      ctx.strokeStyle =
        style === 'obsidian'
          ? 'rgba(148,163,184,0.35)'
          : style === 'glacier'
            ? '#cbd5e1'
            : 'rgba(217,119,6,0.45)';
      ctx.stroke();
    }

    // Ultra-subtle centered theme hairline
    var lineW = Math.round(W * 0.52);
    var lineX = Math.round((W - lineW) / 2);
    var lineY = backCaptionMode === 'minimal' ? Math.round(H * 0.46) : Math.round(H * 0.5);
    var hgrad = ctx.createLinearGradient(lineX, 0, lineX + lineW, 0);
    if (style === 'obsidian') {
      hgrad.addColorStop(0, 'rgba(245,158,11,0)');
      hgrad.addColorStop(0.35, 'rgba(245,158,11,0.34)');
      hgrad.addColorStop(0.5, 'rgba(254,240,138,0.52)');
      hgrad.addColorStop(0.65, 'rgba(245,158,11,0.34)');
      hgrad.addColorStop(1, 'rgba(245,158,11,0)');
    } else if (style === 'glacier') {
      hgrad.addColorStop(0, 'rgba(15,23,42,0)');
      hgrad.addColorStop(0.5, 'rgba(15,23,42,0.2)');
      hgrad.addColorStop(1, 'rgba(15,23,42,0)');
    } else {
      hgrad.addColorStop(0, 'rgba(217,119,6,0)');
      hgrad.addColorStop(0.5, 'rgba(217,119,6,0.34)');
      hgrad.addColorStop(1, 'rgba(217,119,6,0)');
    }
    ctx.fillStyle = hgrad;
    ctx.fillRect(lineX, lineY, lineW, 3);

    if (backCaptionMode === 'minimal') {
      var cap = STATE.plateSpec.backMinimalCaption;
      ctx.fillStyle =
        style === 'obsidian'
          ? 'rgba(203,213,225,0.45)'
          : style === 'glacier'
            ? 'rgba(71,85,105,0.52)'
            : 'rgba(120,53,15,0.48)';
      ctx.font = '500 22px ' + fontStack;
      var cw = ctx.measureText(cap).width;
      ctx.fillText(cap, Math.round((W - cw) / 2), lineY + 46);
    }

    ctx.restore();
  }

  function drawCropMarks(ctx, x, y, w, h) {
    ctx.save();
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 10]);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
    var gap = 10;
    var len = 24;
    var corners = [
      [x, y, -1, -1],
      [x + w, y, 1, -1],
      [x, y + h, -1, 1],
      [x + w, y + h, 1, 1],
    ];
    for (var i = 0; i < corners.length; i++) {
      var cx = corners[i][0];
      var cy = corners[i][1];
      var dx = corners[i][2];
      var dy = corners[i][3];
      ctx.beginPath();
      ctx.moveTo(cx + dx * gap, cy);
      ctx.lineTo(cx + dx * (gap + len), cy);
      ctx.moveTo(cx, cy + dy * gap);
      ctx.lineTo(cx, cy + dy * (gap + len));
      ctx.stroke();
    }
    ctx.restore();
  }

  function triggerCanvasDownload(canvas, filename) {
    var link = document.createElement('a');
    link.download = filename;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  document.getElementById('downloadPngBtn').addEventListener('click', function() {
    var sizeSpec = getSizeSpec();
    var qrSpec = getQrSpec();
    var canvas = document.createElement('canvas');
    canvas.width = sizeSpec.widthPx;
    canvas.height = sizeSpec.heightPx;
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    drawFrontCardOnCanvas(ctx, 0, 0, currentSize, currentStyle, currentQrSize, true);
    triggerCanvasDownload(
      canvas,
      '隐号挪车_MaskMove_' +
        currentStyle +
        '_' +
        sizeSpec.fileSuffix +
        '_' +
        qrSpec.fileSuffix +
        '_300DPI.png',
    );
  });

  document.getElementById('downloadBackPngBtn').addEventListener('click', function() {
    var sizeSpec = getSizeSpec();
    var canvas = document.createElement('canvas');
    canvas.width = sizeSpec.widthPx;
    canvas.height = sizeSpec.heightPx;
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    drawBackCardOnCanvas(ctx, 0, 0, currentSize, currentStyle, currentBackCaption, true);
    triggerCanvasDownload(
      canvas,
      '隐号挪车_MaskMove_素面背卡_' +
        currentStyle +
        '_' +
        currentBackCaption +
        '_' +
        sizeSpec.fileSuffix +
        '_300DPI.png',
    );
  });

  document.getElementById('downloadA4PngBtn').addEventListener('click', function() {
    var sizeSpec = getSizeSpec();
    var qrSpec = getQrSpec();
    var W = sizeSpec.widthPx;
    var H = sizeSpec.heightPx;
    var canvas = document.createElement('canvas');
    canvas.width = STATE.plateSpec.a4.widthPx;
    canvas.height = STATE.plateSpec.a4.heightPx;
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    var x = Math.round((canvas.width - W) / 2);
    var sizeLabel = sizeSpec.widthMm + '×' + sizeSpec.heightMm + 'mm';
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 42px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText(
      '隐号挪车 · MaskMove · A4 1:1 裁切打印图纸 (300 DPI · ' +
        sizeLabel +
        ' · ' +
        qrSpec.sizeMm +
        'mm 码)',
      180,
      200,
    );
    ctx.fillStyle = '#64748b';
    ctx.font = '400 28px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText('打印说明：请按 A4 100% 原比例无缩放打印，沿虚线与角标精准剪裁。', 180, 256);

    var slots = [
      {
        y: 430,
        kind: 'front',
        label: '✂️ 正面主卡（前挡风玻璃 · ' + sizeLabel + ' · ' + qrSpec.name + '）',
      },
      {
        y: 430 + H + 280,
        kind: currentA4Layout === 'front_back' ? 'back' : 'front',
        label:
          currentA4Layout === 'front_back'
            ? '✂️ 配套素面背卡（平时反插隐藏 · ' + sizeLabel + '）'
            : '✂️ 正面备用卡（副驾 / 家中留存 · ' + sizeLabel + '）',
      },
    ];

    for (var i = 0; i < slots.length; i++) {
      var slot = slots[i];
      ctx.fillStyle = '#475569';
      ctx.font = '600 28px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
      ctx.fillText(slot.label, x, slot.y - 46);
      if (slot.kind === 'back') {
        drawBackCardOnCanvas(ctx, x, slot.y, currentSize, currentStyle, currentBackCaption, false);
      } else {
        drawFrontCardOnCanvas(ctx, x, slot.y, currentSize, currentStyle, currentQrSize, false);
      }
      drawCropMarks(ctx, x, slot.y, W, H);
    }

    triggerCanvasDownload(
      canvas,
      '隐号挪车_MaskMove_A4_' +
        currentA4Layout +
        '_' +
        currentStyle +
        '_' +
        sizeSpec.fileSuffix +
        '_300DPI.png',
    );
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
