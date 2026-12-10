import { escapeHtml } from '../security';
import { OWNER_MODE_META, SCENARIO_MAP, type CarSettings, type ScenarioCode } from '../types';

export function renderMinimal404Html(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>404 Not Found</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0d10;color:#9ca3af;font:14px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}
.box{text-align:center;padding:24px}
.code{font-size:28px;font-weight:600;color:#e5e7eb;letter-spacing:.08em}
</style>
</head>
<body><div class="box"><div class="code">404</div><div>页面不存在或链接已失效</div></div></body>
</html>`;
}

export function renderRequesterPage(settings: CarSettings, delayTicket: string): string {
  const modeMeta = OWNER_MODE_META[settings.ownerMode] ?? OWNER_MODE_META.active;
  const scenarios = (Object.keys(SCENARIO_MAP) as ScenarioCode[]).map((code) => ({
    code,
    label: SCENARIO_MAP[code],
  }));

  const modeDotClass =
    settings.ownerMode === 'dnd'
      ? 'dot-amber'
      : settings.ownerMode === 'quick_back'
        ? 'dot-cyan'
        : 'dot-green';

  const safePlateTokenJson = JSON.stringify(settings.plateToken);
  const safeDelayTicketJson = JSON.stringify(delayTicket);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#0b0f14">
<title>${escapeHtml(settings.carTitle)} · 扫码联系车主</title>
<style>
:root{
  --bg:#0b0f14;
  --card:#131922;
  --card2:#19212d;
  --line:rgba(255,255,255,.09);
  --txt:#f3f4f6;
  --sub:#9ca3af;
  --gold:#f59e0b;
  --emerald:#10b981;
  --danger:#ef4444;
}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{
  margin:0;
  min-height:100vh;
  background:radial-gradient(120% 60% at 50% 0%,#1a2332 0%,var(--bg) 62%);
  color:var(--txt);
  font:15px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;
  padding:16px 14px 36px;
}
.wrap{max-width:440px;margin:0 auto}
.hero{
  position:relative;
  background:linear-gradient(165deg,#18202c 0%,#11161f 100%);
  border:1px solid var(--line);
  border-radius:20px;
  padding:20px 18px 16px;
  overflow:hidden;
  box-shadow:0 16px 36px rgba(0,0,0,.38);
}
.starring{
  position:absolute;top:0;left:8%;right:8%;height:3px;border-radius:0 0 6px 6px;
  background:linear-gradient(90deg,transparent,#d97706,#fde68a,#d97706,transparent);
  box-shadow:0 0 16px rgba(251,191,36,.65);
}
.top-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.brand-tag{font-size:12px;color:#fcd34d;letter-spacing:.06em;font-weight:600}
.status-pill{
  display:inline-flex;align-items:center;gap:6px;
  font-size:12px;padding:4px 10px;border-radius:999px;
  background:rgba(255,255,255,.06);border:1px solid var(--line);color:#e5e7eb;
}
.dot{width:7px;height:7px;border-radius:50%}
.dot-green{background:#10b981;box-shadow:0 0 8px #10b981}
.dot-cyan{background:#38bdf8;box-shadow:0 0 8px #38bdf8}
.dot-amber{background:#f59e0b;box-shadow:0 0 8px #f59e0b}
.title-row{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:10px;flex-wrap:wrap}
h1{margin:0;font-size:21px;font-weight:700;letter-spacing:.01em}
.plate{
  font-family:ui-monospace,SFMono-Regular,Menlo,monospace;
  font-size:13px;font-weight:700;letter-spacing:.06em;
  padding:4px 10px;border-radius:8px;
  background:linear-gradient(135deg,#065f46,#047857);
  color:#ecfdf5;border:1px solid rgba(167,243,208,.3);
}
.slogan{margin:10px 0 0;font-size:13.5px;color:#d1d5db}
.mode-hint{margin:6px 0 0;font-size:12px;color:var(--sub)}
.card{
  margin-top:14px;background:var(--card);border:1px solid var(--line);
  border-radius:18px;padding:16px;
}
.sec-label{font-size:13px;font-weight:600;color:#d1d5db;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center}
.sec-sub{font-size:11.5px;color:var(--sub);font-weight:400}
.pills{display:grid;grid-template-columns:1fr 1fr;gap:9px}
.pill{
  appearance:none;border:1px solid var(--line);background:var(--card2);color:var(--txt);
  border-radius:12px;padding:11px 10px;font-size:14px;font-weight:500;text-align:left;
  cursor:pointer;transition:all .15s ease;
}
.pill.active{
  border-color:#f59e0b;background:rgba(245,158,11,.14);color:#fef3c7;
  box-shadow:0 0 0 1px rgba(245,158,11,.35) inset;
}
textarea,input[type="tel"]{
  width:100%;background:var(--card2);color:var(--txt);
  border:1px solid var(--line);border-radius:12px;padding:11px 12px;
  font:inherit;font-size:14px;outline:none;transition:border-color .15s;
}
textarea:focus,input[type="tel"]:focus{border-color:#f59e0b}
textarea{resize:none;height:74px;margin-top:12px}
.field-gap{margin-top:12px}
.loc-row{
  display:flex;align-items:center;justify-content:space-between;gap:12px;
  margin-top:12px;padding:11px 12px;border-radius:12px;
  background:var(--card2);border:1px solid var(--line);
}
.loc-title{font-size:13.5px;font-weight:600}
.loc-desc{font-size:11.5px;color:var(--sub);margin-top:2px}
.switch{position:relative;width:46px;height:26px;flex:0 0 auto}
.switch input{opacity:0;width:0;height:0}
.slider{
  position:absolute;inset:0;background:#374151;border-radius:999px;cursor:pointer;transition:.2s;
}
.slider:before{
  content:"";position:absolute;height:20px;width:20px;left:3px;top:3px;
  background:#fff;border-radius:50%;transition:.2s;
}
.switch input:checked + .slider{background:var(--emerald)}
.switch input:checked + .slider:before{transform:translateX(20px)}
.btn-main{
  margin-top:15px;width:100%;border:0;border-radius:14px;padding:14px 16px;
  font-size:16px;font-weight:700;cursor:pointer;
  background:linear-gradient(135deg,#f59e0b,#d97706);color:#111827;
  box-shadow:0 8px 22px rgba(245,158,11,.28);transition:opacity .15s,transform .1s;
}
.btn-main:active{transform:scale(.99)}
.btn-main:disabled{opacity:.65;cursor:not-allowed}
.btn-ghost{
  margin-top:10px;width:100%;border:1px solid var(--line);border-radius:12px;padding:10px;
  background:transparent;color:var(--sub);font-size:13px;cursor:pointer;
}
.alert{
  margin-top:12px;padding:10px 12px;border-radius:11px;font-size:13px;display:none;
}
.alert.err{display:block;background:rgba(239,68,68,.14);border:1px solid rgba(239,68,68,.35);color:#fecaca}
.alert.info{display:block;background:rgba(245,158,11,.13);border:1px solid rgba(245,158,11,.35);color:#fde68a}
.status-box{display:none}
.status-box.show{display:block}
.live-badge{
  display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;
  font-size:12px;background:rgba(16,185,129,.14);color:#6ee7b7;border:1px solid rgba(16,185,129,.3);
}
.state-hero{
  margin-top:12px;padding:14px;border-radius:14px;
  background:var(--card2);border:1px solid var(--line);
}
.state-title{font-size:17px;font-weight:700;margin:0}
.state-sub{font-size:13px;color:var(--sub);margin-top:5px}
.reply-box{
  margin-top:12px;padding:11px 12px;border-radius:12px;
  background:rgba(16,185,129,.11);border:1px solid rgba(16,185,129,.28);
  color:#d1fae5;font-size:14px;display:none;
}
.foot{margin-top:18px;text-align:center;font-size:11.5px;color:#6b7280}
</style>
</head>
<body>
<div class="wrap">
  <section class="hero">
    <div class="starring"></div>
    <div class="top-row">
      <span class="brand-tag">LI AUTO i8 · 隐私直连挪车牌</span>
      <span class="status-pill"><span class="dot ${modeDotClass}"></span>${escapeHtml(modeMeta.label)}</span>
    </div>
    <div class="title-row">
      <h1>${escapeHtml(settings.carTitle)}</h1>
      ${settings.showPlate && settings.maskedPlate ? `<span class="plate">${escapeHtml(settings.maskedPlate)}</span>` : ''}
    </div>
    <p class="slogan">${escapeHtml(settings.slogan)}</p>
    <p class="mode-hint">${escapeHtml(modeMeta.hint)}</p>
  </section>

  <section id="formCard" class="card">
    <div class="sec-label">
      <span>请选择提醒事由</span>
      <span class="sec-sub">免关注 · 零广告</span>
    </div>
    <div class="pills" id="scenarioGroup">
      ${scenarios
        .map(
          (s, idx) =>
            `<button type="button" class="pill${idx === 0 ? ' active' : ''}" data-code="${s.code}">${escapeHtml(s.label)}</button>`,
        )
        .join('')}
    </div>

    <textarea id="noteInput" maxlength="160" placeholder="补充留言（选填，例如：挡住出口准备出发 / 副驾车窗留了缝）"></textarea>

    <div class="field-gap">
      <input id="phoneInput" type="tel" inputmode="tel" maxlength="20" placeholder="您的回拨电话（选填，仅车主可见方便回电）">
    </div>

    <div class="loc-row">
      <div>
        <div class="loc-title">附带现场定位（推荐秒发）</div>
        <div class="loc-desc" id="locDesc">开启后立即送达；地库无定位将延迟 ${settings.noLocDelaySeconds} 秒防误触发送</div>
      </div>
      <label class="switch" aria-label="附带现场定位">
        <input type="checkbox" id="locToggle" checked>
        <span class="slider"></span>
      </label>
    </div>

    <div id="alertBox" class="alert"></div>

    <button type="button" id="submitBtn" class="btn-main">🔔 一键通知车主</button>
    <button type="button" id="cancelDelayBtn" class="btn-ghost" style="display:none">取消倒计时</button>
  </section>

  <section id="statusCard" class="card status-box">
    <div class="sec-label">
      <span>车主响应回执</span>
      <span class="live-badge" id="pollBadge">● 实时同步中</span>
    </div>
    <div class="state-hero">
      <p class="state-title" id="stateTitle">✅ 已推送强提醒，等待车主接单...</p>
      <div class="state-sub" id="stateSub">系统已同步推送至车主及家人随身设备，页面将自动刷新进度。</div>
      <div class="reply-box" id="replyBox"></div>
    </div>
    <button type="button" id="urgeBtn" class="btn-main" style="display:none"></button>
    <a id="fallbackTelBtn" class="btn-main" style="display:none;text-align:center;text-decoration:none;background:linear-gradient(135deg,#10b981,#059669);color:#052e16" href="#"></a>
    <div id="urgeHint" class="alert"></div>
    <button type="button" id="backFormBtn" class="btn-ghost">返回重新留言</button>
  </section>

  <div class="foot">北京私家车隐私挪车服务 · 全程加密不留存个人轨迹</div>
</div>

<script>
(function(){
  var PLATE_TOKEN = ${safePlateTokenJson};
  var NO_LOC_DELAY = ${Number(settings.noLocDelaySeconds) || 0};
  var URGE_AFTER_SEC = ${Number(settings.urgeAfterSeconds) || 60};
  var delayTicket = ${safeDelayTicketJson};
  var pageStartMs = Date.now();
  var selectedScenario = 'blocked';
  var delayTimer = null;
  var pollTimer = null;
  var urgeTicker = null;
  var currentRequestId = '';
  var latestItem = null;
  var urgeBusy = false;
  var unlockedPhone = '';
  var fallbackFetching = false;
  var storageKey = 'i8_req_' + PLATE_TOKEN;

  var pills = document.querySelectorAll('#scenarioGroup .pill');
  var noteInput = document.getElementById('noteInput');
  var phoneInput = document.getElementById('phoneInput');
  var locToggle = document.getElementById('locToggle');
  var submitBtn = document.getElementById('submitBtn');
  var cancelDelayBtn = document.getElementById('cancelDelayBtn');
  var alertBox = document.getElementById('alertBox');
  var formCard = document.getElementById('formCard');
  var statusCard = document.getElementById('statusCard');
  var stateTitle = document.getElementById('stateTitle');
  var stateSub = document.getElementById('stateSub');
  var replyBox = document.getElementById('replyBox');
  var pollBadge = document.getElementById('pollBadge');
  var urgeBtn = document.getElementById('urgeBtn');
  var fallbackTelBtn = document.getElementById('fallbackTelBtn');
  var urgeHint = document.getElementById('urgeHint');
  var backFormBtn = document.getElementById('backFormBtn');

  for (var i = 0; i < pills.length; i++) {
    pills[i].addEventListener('click', function() {
      for (var j = 0; j < pills.length; j++) pills[j].classList.remove('active');
      this.classList.add('active');
      selectedScenario = this.getAttribute('data-code') || 'blocked';
    });
  }

  function showAlert(msg, kind) {
    if (!msg) { alertBox.className = 'alert'; alertBox.textContent = ''; return; }
    alertBox.className = 'alert ' + (kind || 'err');
    alertBox.textContent = msg;
  }

  function clearCountdown() {
    if (delayTimer) { clearInterval(delayTimer); delayTimer = null; }
    cancelDelayBtn.style.display = 'none';
    submitBtn.disabled = false;
    submitBtn.textContent = '🔔 一键通知车主';
  }

  cancelDelayBtn.addEventListener('click', function() {
    clearCountdown();
    showAlert('已取消发送', 'info');
  });

  function getGeoPosition() {
    return new Promise(function(resolve) {
      if (!navigator.geolocation) { resolve(null); return; }
      navigator.geolocation.getCurrentPosition(
        function(pos) {
          resolve({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy
          });
        },
        function() { resolve(null); },
        { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 }
      );
    });
  }

  function startNoLocCountdown(waitSec, reasonMsg) {
    clearCountdown();
    var left = waitSec;
    submitBtn.disabled = true;
    cancelDelayBtn.style.display = 'block';
    showAlert(reasonMsg || ('未附带定位，防恶作剧保护倒计时 ' + left + ' 秒后自动发送...'), 'info');
    submitBtn.textContent = '⏳ ' + left + ' 秒后自动发送...';
    delayTimer = setInterval(function() {
      left -= 1;
      if (left <= 0) {
        clearCountdown();
        sendNotifyRequest(null);
      } else {
        submitBtn.disabled = true;
        submitBtn.textContent = '⏳ ' + left + ' 秒后自动发送...';
      }
    }, 1000);
  }

  async function sendNotifyRequest(geo) {
    submitBtn.disabled = true;
    submitBtn.textContent = '正在呼叫车主...';
    showAlert('', '');
    try {
      var payload = {
        plateToken: PLATE_TOKEN,
        scenario: selectedScenario,
        note: noteInput.value.trim(),
        requesterPhone: phoneInput.value.trim(),
        delayTicket: delayTicket
      };
      if (geo) {
        payload.lat = geo.lat;
        payload.lng = geo.lng;
        payload.accuracy = geo.accuracy;
      }
      var res = await fetch('/api/notify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload)
      });
      var data = await res.json();
      if (res.status === 425 && data && data.code === 'NO_LOC_DELAY_REQUIRED') {
        if (data.delayTicket) { delayTicket = data.delayTicket; pageStartMs = Date.now(); }
        startNoLocCountdown(data.waitSeconds || NO_LOC_DELAY, data.message);
        return;
      }
      if (!res.ok || !data.ok) {
        submitBtn.disabled = false;
        submitBtn.textContent = '🔔 一键通知车主';
        showAlert((data && data.message) || '发送失败，请稍后重试', 'err');
        return;
      }
      if (data.nextDelayTicket) {
        delayTicket = data.nextDelayTicket;
        pageStartMs = Date.now();
      }
      submitBtn.disabled = false;
      submitBtn.textContent = '🔔 一键通知车主';
      try { sessionStorage.setItem(storageKey, data.requestId); } catch (e) {}
      enterStatusView(data.requestId);
    } catch (err) {
      submitBtn.disabled = false;
      submitBtn.textContent = '🔔 一键通知车主';
      showAlert('网络连接异常，请检查信号后重试', 'err');
    }
  }

  submitBtn.addEventListener('click', async function() {
    showAlert('', '');
    var phone = phoneInput.value.trim();
    if (phone && !/^[0-9+\\-\\s]{6,20}$/.test(phone)) {
      showAlert('回拨电话格式不正确，请填写有效手机号或留空', 'err');
      return;
    }
    if (locToggle.checked) {
      submitBtn.disabled = true;
      submitBtn.textContent = '📍 正在核验现场位置...';
      var geo = await getGeoPosition();
      if (geo) {
        await sendNotifyRequest(geo);
        return;
      }
      var elapsed = Math.floor((Date.now() - pageStartMs) / 1000);
      var remain = Math.max(0, NO_LOC_DELAY - elapsed);
      if (remain > 0) {
        startNoLocCountdown(remain, '地库信号弱或未开启定位权限，将在 ' + remain + ' 秒后为您自动发送通知');
      } else {
        await sendNotifyRequest(null);
      }
    } else {
      var elapsed2 = Math.floor((Date.now() - pageStartMs) / 1000);
      var remain2 = Math.max(0, NO_LOC_DELAY - elapsed2);
      if (remain2 > 0) {
        startNoLocCountdown(remain2, '未开启定位，防误触倒计时 ' + remain2 + ' 秒后自动发送');
      } else {
        await sendNotifyRequest(null);
      }
    }
  });

  function showUrgeHint(msg, kind) {
    if (!msg) { urgeHint.className = 'alert'; urgeHint.textContent = ''; return; }
    urgeHint.className = 'alert ' + (kind || 'info');
    urgeHint.textContent = msg;
  }

  async function fetchFallbackContact() {
    if (!currentRequestId || fallbackFetching || unlockedPhone) return;
    fallbackFetching = true;
    try {
      var res = await fetch('/api/fallback-contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId: currentRequestId, plateToken: PLATE_TOKEN })
      });
      var data = await res.json();
      if (res.ok && data && data.ok && data.contactPhone) {
        unlockedPhone = data.contactPhone;
        updateUrgeUi();
        return;
      }
      urgeBtn.style.display = 'block';
      urgeBtn.disabled = false;
      urgeBtn.textContent = '☎️ 点击获取车主应急联系电话';
      if (data && data.message) showUrgeHint(data.message, res.status === 425 ? 'info' : 'err');
    } catch (e) {
      urgeBtn.style.display = 'block';
      urgeBtn.disabled = false;
      urgeBtn.textContent = '☎️ 点击获取车主应急联系电话';
      showUrgeHint('网络异常，请点击按钮重试获取应急电话', 'err');
    } finally {
      fallbackFetching = false;
    }
  }

  function updateUrgeUi() {
    if (!latestItem || latestItem.status !== 'pending') {
      urgeBtn.style.display = 'none';
      fallbackTelBtn.style.display = 'none';
      unlockedPhone = '';
      showUrgeHint('', '');
      if (urgeTicker) { clearInterval(urgeTicker); urgeTicker = null; }
      return;
    }
    if (latestItem.urgedAt) {
      if (unlockedPhone) {
        urgeBtn.style.display = 'none';
        fallbackTelBtn.style.display = 'block';
        fallbackTelBtn.href = 'tel:' + unlockedPhone;
        fallbackTelBtn.textContent = '📞 车主暂未响应 · 点击直接拨打车主电话：' + unlockedPhone;
        showUrgeHint('电话叫醒已满等待时限仍未收到回执，已为您解锁车主应急电话', 'info');
        return;
      }
      fallbackTelBtn.style.display = 'none';
      if (latestItem.fallbackUnlockAt) {
        var fbLeft = Math.max(0, Math.ceil((latestItem.fallbackUnlockAt - Date.now()) / 1000));
        if (fbLeft > 0) {
          urgeBtn.style.display = 'none';
          var mins = Math.floor(fbLeft / 60);
          var secs = fbLeft % 60;
          var fmt = (mins > 0 ? mins + '分' : '') + (secs < 10 && mins > 0 ? '0' : '') + secs + '秒';
          showUrgeHint('✅ 已发起二次加急强呼 · 若 ' + fmt + ' 内仍无反馈，将自动为您提供车主手机号', 'info');
        } else if (!fallbackFetching) {
          urgeBtn.style.display = 'none';
          fetchFallbackContact();
        }
        return;
      }
      urgeBtn.style.display = 'none';
      showUrgeHint('✅ 已为您发起二次加急强呼（含电话/强提醒通道），请稍候车主赶来', 'info');
      return;
    }
    fallbackTelBtn.style.display = 'none';
    var remain = Math.max(0, URGE_AFTER_SEC - Math.floor((Date.now() - latestItem.createdAt) / 1000));
    urgeBtn.style.display = 'block';
    if (remain > 0) {
      urgeBtn.disabled = true;
      urgeBtn.textContent = '⏳ 如未接单，' + remain + ' 秒后可发起二次加急强呼';
    } else if (!urgeBusy) {
      urgeBtn.disabled = false;
      urgeBtn.textContent = '🔔 车主暂未看到？点此发起二次加急强提醒';
    }
  }

  urgeBtn.addEventListener('click', async function() {
    if (!currentRequestId || urgeBusy) return;
    if (latestItem && latestItem.urgedAt && !unlockedPhone) {
      await fetchFallbackContact();
      return;
    }
    urgeBusy = true;
    urgeBtn.disabled = true;
    urgeBtn.textContent = '正在发起二次加急强呼...';
    showUrgeHint('', '');
    try {
      var res = await fetch('/api/urge', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId: currentRequestId, plateToken: PLATE_TOKEN })
      });
      var data = await res.json();
      if (!res.ok || !data.ok) {
        showUrgeHint((data && data.message) || '加急失败，请稍后重试', res.status === 425 ? 'info' : 'err');
      } else if (data.request) {
        renderStatusData(data.request);
      }
    } catch (e) {
      showUrgeHint('网络异常，请检查信号后重试', 'err');
    } finally {
      urgeBusy = false;
      updateUrgeUi();
    }
  });

  function renderStatusData(item) {
    latestItem = item;
    replyBox.style.display = 'none';
    if (item.status === 'pending') {
      stateTitle.textContent = '✅ 已推送强提醒，等待车主确认...';
      stateSub.textContent = '事由：' + item.scenarioLabel + ' · 页面每 3 秒自动同步车主回执';
      pollBadge.textContent = '● 实时同步中';
    } else if (item.status === 'claimed') {
      var who = item.claimedBy || '车主';
      var etaText = item.eta ? (' · 预计 ' + item.eta) : '';
      stateTitle.textContent = '🚗 ' + who + '已接单' + etaText;
      stateSub.textContent = '车主已知晓并正在赶往车辆旁，请稍候片刻';
      if (item.ownerReply) {
        replyBox.style.display = 'block';
        replyBox.textContent = '💬 ' + who + '回复：“' + item.ownerReply + '”';
      }
    } else if (item.status === 'completed') {
      stateTitle.textContent = '🎉 车主已处理完成';
      stateSub.textContent = '感谢您的理解与配合，祝您一路顺风！';
      pollBadge.textContent = '✓ 已完成';
      if (item.ownerReply) {
        replyBox.style.display = 'block';
        replyBox.textContent = '💬 留言：“' + item.ownerReply + '”';
      }
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    } else if (item.status === 'wrong_car') {
      stateTitle.textContent = '⚠️ 车主反馈可能认错车辆';
      stateSub.textContent = '请核对前挡风玻璃车牌信息或确认周边停放车辆。';
      pollBadge.textContent = '已结束';
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    }
    updateUrgeUi();
  }

  async function pollOnce(reqId) {
    try {
      var res = await fetch('/api/status/' + encodeURIComponent(reqId));
      if (!res.ok) return;
      var data = await res.json();
      if (data && data.ok && data.request) {
        renderStatusData(data.request);
      }
    } catch (e) {}
  }

  function enterStatusView(reqId) {
    currentRequestId = reqId;
    formCard.style.display = 'none';
    statusCard.classList.add('show');
    if (pollTimer) clearInterval(pollTimer);
    if (urgeTicker) clearInterval(urgeTicker);
    pollOnce(reqId);
    pollTimer = setInterval(function() { pollOnce(reqId); }, 3000);
    urgeTicker = setInterval(updateUrgeUi, 1000);
  }

  backFormBtn.addEventListener('click', function() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (urgeTicker) { clearInterval(urgeTicker); urgeTicker = null; }
    currentRequestId = '';
    latestItem = null;
    unlockedPhone = '';
    fallbackFetching = false;
    urgeBtn.style.display = 'none';
    fallbackTelBtn.style.display = 'none';
    showUrgeHint('', '');
    try { sessionStorage.removeItem(storageKey); } catch (e) {}
    statusCard.classList.remove('show');
    formCard.style.display = 'block';
  });

  try {
    var savedId = sessionStorage.getItem(storageKey);
    if (savedId) enterStatusView(savedId);
  } catch (e) {}
})();
</script>
</body>
</html>`;
}
