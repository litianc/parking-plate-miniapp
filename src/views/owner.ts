import { buildAmapUrl, buildAppleMapsUrl, buildBaiduMapsUrl } from '../geo';
import { escapeHtml } from '../security';
import type { CarSettings, MoveRequestRecord } from '../types';

function formatBjTime(ms: number): string {
  const d = new Date(ms + 8 * 60 * 60 * 1000);
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${m}-${day} ${hh}:${mm}:${ss}`;
}

export function renderOwnerConfirmPage(
  settings: CarSettings,
  record: MoveRequestRecord,
  confirmToken: string,
  contactMasked?: string,
): string {
  const baiduUrl = record.location ? buildBaiduMapsUrl(record.location, settings.carTitle) : '';
  const amapUrl = record.location ? buildAmapUrl(record.location, settings.carTitle) : '';
  const appleUrl = record.location ? buildAppleMapsUrl(record.location, settings.carTitle) : '';

  const initialRecordJson = JSON.stringify({
    id: record.id,
    status: record.status,
    claimedBy: record.claimedBy || '',
    eta: record.eta || '约 3 分钟',
    ownerReply: record.ownerReply || '',
    contactShared: Boolean(record.contactSharedByOwner && (contactMasked || record.sharedContactOverride)),
    deviceHash: record.deviceHash,
  });

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="format-detection" content="telephone=yes">
<title>车主接单确认 · ${escapeHtml(settings.carTitle)} · 隐号挪车 MaskMove</title>
<style>
:root{
  --bg:#0b0f14;--card:#141b25;--card2:#1b2432;--line:rgba(255,255,255,.1);
  --txt:#f9fafb;--sub:#9ca3af;--emerald:#10b981;--amber:#f59e0b;--danger:#ef4444;
}
*{box-sizing:border-box}
body{
  margin:0;min-height:100vh;background:var(--bg);color:var(--txt);
  font:15px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
  padding:16px 14px 40px;
}
.wrap{max-width:460px;margin:0 auto}
.banner{
  padding:13px 14px;border-radius:14px;margin-bottom:12px;
  background:rgba(16,185,129,.15);border:1px solid rgba(16,185,129,.4);color:#d1fae5;
}
.banner.warn{background:rgba(245,158,11,.15);border-color:rgba(245,158,11,.4);color:#fef3c7}
.banner-title{font-weight:700;font-size:15px}
.banner-sub{font-size:12.5px;opacity:.9;margin-top:3px}
.card{
  background:var(--card);border:1px solid var(--line);border-radius:18px;
  padding:16px;margin-bottom:14px;
}
.brand-tag{font-size:11.5px;color:#fcd34d;font-weight:700;letter-spacing:.06em;margin-bottom:6px}
.top-meta{display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--sub)}
h1{margin:8px 0 4px;font-size:20px}
.kv{margin-top:10px;padding:11px 12px;border-radius:12px;background:var(--card2);font-size:14px}
.kv-row{margin-top:6px}
.kv-row:first-child{margin-top:0}
.lbl{color:var(--sub)}
.btn-row{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:12px}
.btn-link{
  display:inline-flex;align-items:center;justify-content:center;gap:6px;
  text-decoration:none;padding:10px 12px;border-radius:11px;font-size:13.5px;font-weight:600;
  background:var(--card2);color:var(--txt);border:1px solid var(--line);
}
.btn-link-wide{grid-column:1 / -1}
.btn-tel{
  display:flex;align-items:center;justify-content:center;gap:8px;margin-top:10px;
  text-decoration:none;padding:11px 14px;border-radius:12px;font-weight:700;
  background:rgba(56,189,248,.14);color:#bae6fd;border:1px solid rgba(56,189,248,.35);
}
.sec-title{font-size:13px;font-weight:600;color:#d1d5db;margin:12px 0 8px}
.sec-title:first-child{margin-top:0}
.chips{display:flex;gap:8px;flex-wrap:wrap}
.chip{
  appearance:none;border:1px solid var(--line);background:var(--card2);color:var(--txt);
  padding:8px 13px;border-radius:10px;font-size:13.5px;font-weight:600;cursor:pointer;
}
.chip.active{border-color:var(--emerald);background:rgba(16,185,129,.18);color:#a7f3d0}
.quick-chip{font-weight:400;font-size:12.5px;padding:6px 10px}
input[type="text"],input[type="tel"]{
  width:100%;margin-top:9px;padding:10px 12px;border-radius:11px;
  border:1px solid var(--line);background:var(--card2);color:var(--txt);font:inherit;font-size:14px;
}
.btn-claim{
  margin-top:14px;width:100%;border:0;border-radius:13px;padding:14px;
  font-size:16px;font-weight:700;cursor:pointer;
  background:linear-gradient(135deg,#10b981,#059669);color:#052e16;
}
.actions-grid{display:grid;grid-template-columns:1fr 1fr;gap:9px}
.btn-act{
  appearance:none;border:1px solid var(--line);background:var(--card2);color:var(--txt);
  padding:11px 10px;border-radius:12px;font-size:13.5px;font-weight:600;cursor:pointer;
}
.btn-complete{grid-column:1 / -1;border-color:rgba(16,185,129,.4);color:#6ee7b7}
.btn-danger{border-color:rgba(239,68,68,.38);color:#fca5a5}
.toast{
  margin-top:10px;padding:10px 12px;border-radius:10px;font-size:13px;display:none;
  background:rgba(16,185,129,.15);border:1px solid rgba(16,185,129,.35);color:#d1fae5;
}
.toast.show{display:block}
.share-box{
  margin-top:12px;padding:11px 12px;border-radius:12px;
  background:rgba(16,185,129,.08);border:1px solid rgba(16,185,129,.28);
}
.share-row{
  display:flex;align-items:flex-start;gap:10px;cursor:pointer;
}
.share-row input{margin-top:3px;width:18px;height:18px;accent-color:#10b981;flex:0 0 auto}
.share-title{font-size:13.5px;font-weight:600;color:#d1fae5}
.share-sub{font-size:11.5px;color:var(--sub);margin-top:2px}
.share-extra{margin-top:8px}
</style>
</head>
<body>
<div class="wrap">
  <div id="claimBanner" class="banner" style="display:none">
    <div class="banner-title" id="bannerTitle"></div>
    <div class="banner-sub" id="bannerSub"></div>
  </div>

  <section class="card">
    <div class="brand-tag">隐号挪车 · MaskMove · 车主接单协同</div>
    <div class="top-meta">
      <span>${escapeHtml(settings.carTitle)} ${settings.maskedPlate ? `(${escapeHtml(settings.maskedPlate)})` : ''}</span>
      <span>${formatBjTime(record.createdAt)}</span>
    </div>
    <h1>${escapeHtml(record.scenarioLabel)}</h1>
    <div class="kv">
      <div class="kv-row"><span class="lbl">对方留言：</span>${escapeHtml(record.note || '（未填写附加留言）')}</div>
      <div class="kv-row">
        <span class="lbl">位置核验：</span>
        ${
          record.location
            ? `✅ 已附带现场 GPS（GCJ-02: ${record.location.gcjLat}, ${record.location.gcjLng}${
                record.location.accuracy ? ` · ±${record.location.accuracy}m` : ''
              }）`
            : '⚠️ 对方未附带定位（可能位于地下车库）'
        }
      </div>
      <div class="kv-row"><span class="lbl">设备指纹：</span><code>${escapeHtml(record.deviceHash.slice(0, 10))}</code></div>
    </div>

    ${
      record.requesterPhone
        ? `<a class="btn-tel" href="tel:${escapeHtml(record.requesterPhone)}">📞 一键回拨对方电话：${escapeHtml(record.requesterPhone)}</a>`
        : ''
    }

    ${
      record.location
        ? `<div class="btn-row">
            <a class="btn-link" href="${escapeHtml(baiduUrl)}" target="_blank" rel="noopener">🗺️ 百度地图查看</a>
            <a class="btn-link" href="${escapeHtml(amapUrl)}" target="_blank" rel="noopener">🧭 高德地图查看</a>
            <a class="btn-link btn-link-wide" href="${escapeHtml(appleUrl)}" target="_blank" rel="noopener">🍎 Apple 地图查看</a>
          </div>`
        : ''
    }
  </section>

  <section class="card">
    <div class="sec-title">1. 选择接单人（车主 / 家人防撞单协同）</div>
    <div class="chips" id="responderGroup">
      <button type="button" class="chip active" data-val="车主">🙋‍♂️ 车主本人</button>
      <button type="button" class="chip" data-val="家人">👨‍👩‍👧 家人协同</button>
    </div>

    <div class="sec-title">2. 预计到场时间</div>
    <div class="chips" id="etaGroup">
      <button type="button" class="chip" data-val="马上到">⚡ 马上到</button>
      <button type="button" class="chip active" data-val="约 3 分钟">🏃 约 3 分钟</button>
      <button type="button" class="chip" data-val="约 5 分钟">🚶 约 5 分钟</button>
    </div>

    <div class="sec-title">3. 同步给扫码方的回复（选填）</div>
    <div class="chips" id="quickReplies">
      <button type="button" class="chip quick-chip" data-reply="收到提醒，马上下来挪车，抱歉久等！">收到，马上下来！</button>
      <button type="button" class="chip quick-chip" data-reply="正在乘电梯下地库，请稍候片刻">正在乘电梯下楼</button>
      <button type="button" class="chip quick-chip" data-reply="感谢提醒，马上过来查看车辆情况">感谢提醒，马上来</button>
    </div>
    <input type="text" id="replyInput" maxlength="120" value="${escapeHtml(record.ownerReply || '收到提醒，马上下来处理，抱歉给您添麻烦了！')}" placeholder="输入给扫码方的实时回复...">

    <div class="share-box">
      <label class="share-row">
        <input type="checkbox" id="shareContactChk"${record.contactSharedByOwner ? ' checked' : ''}>
        <div>
          <div class="share-title">📞 同时向对方开放联系电话${contactMasked ? `（默认 ${escapeHtml(contactMasked)}）` : ''}</div>
          <div class="share-sub">${
            contactMasked
              ? '勾选后对方页面立即显示拨号按钮；留空即使用默认号，也可临时改填家人/其他手机号'
              : '勾选后可在下方填写本次临时开放给对方的手机号（标记完成后自动收回）'
          }</div>
        </div>
      </label>
      <div class="share-extra" id="shareExtraBox" style="display:${
        record.contactSharedByOwner || !contactMasked ? 'block' : 'none'
      }">
        <input type="tel" inputmode="tel" id="customContactInput" maxlength="20" value="${escapeHtml(
          record.sharedContactOverride || '',
        )}" placeholder="${
          contactMasked
            ? `留空使用默认号（${escapeHtml(contactMasked)}），或输入家人/临时手机号`
            : '输入本次临时开放给对方的手机号'
        }">
      </div>
    </div>

    <button type="button" id="claimBtn" class="btn-claim">🚀 确认接单并同步给对方</button>
    <div id="toastBox" class="toast"></div>
  </section>

  <section class="card">
    <div class="sec-title">后续处理与防骚扰操作</div>
    <div class="actions-grid">
      <button type="button" id="completeBtn" class="btn-act btn-complete">✅ 标记已挪车完成</button>
      <button type="button" id="wrongCarBtn" class="btn-act">⚠️ 不是我的车</button>
      <button type="button" id="blockBtn" class="btn-act btn-danger">🚫 拉黑此设备 30 天</button>
    </div>
  </section>
</div>

<script>
(function(){
  var REQ_ID = ${JSON.stringify(record.id)};
  var TOKEN = ${JSON.stringify(confirmToken)};
  var state = ${initialRecordJson};
  var responder = state.claimedBy || '车主';
  var eta = state.eta || '约 3 分钟';

  var claimBanner = document.getElementById('claimBanner');
  var bannerTitle = document.getElementById('bannerTitle');
  var bannerSub = document.getElementById('bannerSub');
  var replyInput = document.getElementById('replyInput');
  var shareChk = document.getElementById('shareContactChk');
  var shareExtraBox = document.getElementById('shareExtraBox');
  var customContactInput = document.getElementById('customContactInput');
  var toastBox = document.getElementById('toastBox');

  function syncShareExtra() {
    if (!shareExtraBox || !shareChk) return;
    shareExtraBox.style.display = shareChk.checked ? 'block' : 'none';
  }
  if (shareChk) {
    shareChk.addEventListener('change', syncShareExtra);
  }
  if (customContactInput) {
    customContactInput.addEventListener('input', function() {
      if (this.value.trim() && shareChk && !shareChk.checked) {
        shareChk.checked = true;
        syncShareExtra();
      }
    });
  }

  function syncBanner() {
    if (shareChk) {
      shareChk.checked = Boolean(state.contactShared);
      syncShareExtra();
    }
    if ((state.status === 'completed' || state.status === 'wrong_car') && customContactInput) {
      customContactInput.value = '';
    }
    if (state.status === 'claimed') {
      claimBanner.style.display = 'block';
      claimBanner.className = 'banner warn';
      bannerTitle.textContent = '🔔 协同提示：' + (state.claimedBy || '车主') + ' 已接单（预计 ' + (state.eta || '马上到') + '）' + (state.contactShared ? '（已向对方开放直拨电话）' : '');
      bannerSub.textContent = state.contactShared
        ? '对方等待页已显示您的一键拨号按钮；取消勾选并重新提交可收回。'
        : '避免家人重复下楼跑空；您仍可更新预计时间或标记已完成。';
    } else if (state.status === 'completed') {
      claimBanner.style.display = 'block';
      claimBanner.className = 'banner';
      bannerTitle.textContent = '✅ 本次挪车已标记完成';
      bannerSub.textContent = '扫码方页面已同步显示处理完成。';
    } else if (state.status === 'wrong_car') {
      claimBanner.style.display = 'block';
      claimBanner.className = 'banner warn';
      bannerTitle.textContent = '⚠️ 已反馈“不是我的车”';
      bannerSub.textContent = '扫码方已收到核对车牌提示。';
    } else {
      claimBanner.style.display = 'none';
    }
  }

  function bindChips(groupId, initialVal, onSelect) {
    var btns = document.querySelectorAll('#' + groupId + ' .chip');
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].getAttribute('data-val') === initialVal) {
        for (var k = 0; k < btns.length; k++) btns[k].classList.remove('active');
        btns[i].classList.add('active');
      }
      btns[i].addEventListener('click', function() {
        for (var j = 0; j < btns.length; j++) btns[j].classList.remove('active');
        this.classList.add('active');
        onSelect(this.getAttribute('data-val'));
      });
    }
  }

  bindChips('responderGroup', responder, function(v) { responder = v; });
  bindChips('etaGroup', eta, function(v) { eta = v; });

  var quickBtns = document.querySelectorAll('#quickReplies .quick-chip');
  for (var i = 0; i < quickBtns.length; i++) {
    quickBtns[i].addEventListener('click', function() {
      replyInput.value = this.getAttribute('data-reply') || '';
    });
  }

  function showToast(msg) {
    toastBox.textContent = msg;
    toastBox.classList.add('show');
  }

  async function sendOwnerAction(payload) {
    payload.requestId = REQ_ID;
    payload.token = TOKEN;
    var res = await fetch('/api/owner/respond', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
    var data = await res.json();
    if (!res.ok || !data.ok) {
      alert((data && data.message) || '操作失败');
      return null;
    }
    if (data.request) {
      state = data.request;
      syncBanner();
    }
    showToast(data.message || '已同步给扫码方');
    return data;
  }

  document.getElementById('claimBtn').addEventListener('click', function() {
    var share = Boolean(shareChk && shareChk.checked);
    var customPhone = (share && customContactInput) ? customContactInput.value.trim() : '';
    if (customPhone && !/^[0-9+\\-\\s]{6,20}$/.test(customPhone)) {
      alert('临时联系电话格式无效，请检查或留空使用默认号码');
      return;
    }
    sendOwnerAction({
      action: 'claim',
      claimedBy: responder,
      eta: eta,
      ownerReply: replyInput.value.trim(),
      shareContact: share,
      shareContactPhone: customPhone
    });
  });

  document.getElementById('completeBtn').addEventListener('click', function() {
    sendOwnerAction({
      action: 'complete',
      ownerReply: replyInput.value.trim()
    });
  });

  document.getElementById('wrongCarBtn').addEventListener('click', function() {
    sendOwnerAction({ action: 'wrong_car' });
  });

  document.getElementById('blockBtn').addEventListener('click', function() {
    if (!confirm('确认将该扫码设备拉黑 30 天吗？（后续可在 /admin 管理后台随时解除）')) return;
    sendOwnerAction({ action: 'block_device', reason: '车主在接单页一键拉黑' });
  });

  syncBanner();
})();
</script>
</body>
</html>`;
}
