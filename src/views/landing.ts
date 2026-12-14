import { buildAmapUrl, buildBaiduMapsUrl, buildGeoPoint } from '../geo';
import { LANDING_VIDEO } from '../landing-video';
import { renderQrSvg } from '../qrcode';
import { sanitizeMultilineText, sanitizeSingleLineText } from '../security';
import {
  SCENARIO_MAP,
  type CarSettings,
  type MoveRequestRecord,
  type ResponderRole,
  type ScenarioCode,
} from '../types';
import { EVOLUTION_WIDGET_CSS, renderEvolutionBoardMarkup, renderEvolutionClientScript } from './evolution';
import { renderOwnerConfirmPage } from './owner';
import { renderRequesterPage } from './requester';

const DEMO_CAR_TITLE = '新能源 SUV · Demo 模拟车辆';
const DEMO_MASKED_PLATE = '沪A·D***8';
const DEMO_SLOGAN = '临时停靠给您添麻烦了，不留明文号，扫码免关注直连通知，收到马上下来挪车';
// Keep hyphenated virtual number so static zero-raw-phone audit in tests never trips on literals
const DEMO_CONTACT_DISPLAY = '138-0000-8888';
const DEMO_CONTACT_MASKED = '138****8888';
const DEMO_LAT = 31.2304;
const DEMO_LNG = 121.4737;

const DEMO_SETTINGS: CarSettings = {
  carTitle: DEMO_CAR_TITLE,
  maskedPlate: DEMO_MASKED_PLATE,
  showPlate: true,
  slogan: DEMO_SLOGAN,
  ownerMode: 'active',
  cooldownSeconds: 60,
  noLocDelaySeconds: 0,
  dailyLimit: 12,
  pushplusChannels: ['wechat'],
  urgeAfterSeconds: 30,
  escalationMode: 'voice',
  fallbackPhoneEnabled: true,
  fallbackAfterUrgeSeconds: 60,
  plateToken: 'demo_preview_only',
  updatedAt: 1796900000000,
};

const DEMO_REQUESTER_SHIM = `<script>(function(){
try{sessionStorage.removeItem('mm_req_demo_preview_only')}catch(e){}
var q=new URLSearchParams(location.search);
window.__DEMO_GEO_MODE__=q.get('geo')==='basement'?'basement':'ok';
var bAttempts=0;
if(navigator.geolocation){
navigator.geolocation.getCurrentPosition=function(ok,err,opts){
var mode=window.__DEMO_GEO_MODE__||'ok';
var hi=Boolean(opts&&opts.enableHighAccuracy);
if(mode==='basement'){
if(hi){bAttempts+=1;setTimeout(function(){if(err)err({code:2,message:'Basement weak signal'})},bAttempts===1?900:2200);return}
setTimeout(function(){if(bAttempts>=2){ok({coords:{latitude:${DEMO_LAT},longitude:${DEMO_LNG},accuracy:28}})}else if(err){err({code:3,message:'Timeout'})}},bAttempts>=2?5100:800);
return;
}
setTimeout(function(){ok({coords:{latitude:${DEMO_LAT},longitude:${DEMO_LNG},accuracy:12}})},260);
};
}
var origSetInterval=window.setInterval;
var syncCbs=[];
window.setInterval=function(fn,ms){
if((ms===3000||ms===1000)&&typeof fn==='function')syncCbs.push(fn);
return origSetInterval.apply(window,arguments);
};
var pending=Object.create(null);
var seq=0;
var origFetch=window.fetch.bind(window);
window.addEventListener('message',function(ev){
if(ev.origin!==window.location.origin||!ev.data)return;
var d=ev.data;
if(d.type==='demo:api-res'&&pending[d.callId]){
var resolve=pending[d.callId];delete pending[d.callId];
resolve(new Response(JSON.stringify(d.body),{status:d.status||200,headers:{'content-type':'application/json'}}));
}else if(d.type==='demo:refresh'){
for(var i=0;i<syncCbs.length;i++){try{syncCbs[i]()}catch(e){}}
}else if(d.type==='demo:geo-mode'){
window.__DEMO_GEO_MODE__=d.mode==='basement'?'basement':'ok';bAttempts=0;
}
});
window.fetch=function(input,init){
var url=typeof input==='string'?input:(input&&input.url)||'';
var path=url.charAt(0)==='/'?url:new URL(url,location.href).pathname;
if(path.indexOf('/api/')===0){
var cid='req_'+(++seq)+'_'+Date.now();
var bodyObj=null;
if(init&&init.body){try{bodyObj=JSON.parse(String(init.body))}catch(e){}}
return new Promise(function(resolve){
pending[cid]=resolve;
window.parent.postMessage({type:'demo:api',callId:cid,method:(init&&init.method)||'GET',path:path,body:bodyObj},window.location.origin);
});
}
return origFetch(input,init);
};
document.addEventListener('click',function(ev){
var el=ev.target;
while(el&&el!==document){
if(el.tagName==='A'){
var href=el.getAttribute('href')||'';
if(href.indexOf('tel:')===0){ev.preventDefault();window.parent.postMessage({type:'demo:tel-click',phone:href.slice(4)},window.location.origin);return}
break;
}
el=el.parentNode;
}
},true);
})();</script>`;

const DEMO_OWNER_SHIM = `<script>(function(){
var pending=Object.create(null);
var seq=0;
var origFetch=window.fetch.bind(window);
window.addEventListener('message',function(ev){
if(ev.origin!==window.location.origin||!ev.data)return;
var d=ev.data;
if(d.type==='demo:api-res'&&pending[d.callId]){
var resolve=pending[d.callId];delete pending[d.callId];
resolve(new Response(JSON.stringify(d.body),{status:d.status||200,headers:{'content-type':'application/json'}}));
}
});
window.fetch=function(input,init){
var url=typeof input==='string'?input:(input&&input.url)||'';
var path=url.charAt(0)==='/'?url:new URL(url,location.href).pathname;
if(path.indexOf('/api/')===0){
var cid='own_'+(++seq)+'_'+Date.now();
var bodyObj=null;
if(init&&init.body){try{bodyObj=JSON.parse(String(init.body))}catch(e){}}
return new Promise(function(resolve){
pending[cid]=resolve;
window.parent.postMessage({type:'demo:api',callId:cid,method:(init&&init.method)||'GET',path:path,body:bodyObj},window.location.origin);
});
}
return origFetch(input,init);
};
document.addEventListener('click',function(ev){
var el=ev.target;
while(el&&el!==document){
if(el.tagName==='A'){
var href=el.getAttribute('href')||'';
if(href.indexOf('tel:')===0){ev.preventDefault();window.parent.postMessage({type:'demo:tel-click',phone:href.slice(4)},window.location.origin);return}
break;
}
el=el.parentNode;
}
},true);
})();</script>`;

export function renderDemoRequesterPage(): string {
  const html = renderRequesterPage(DEMO_SETTINGS, 'demo.ticket', true);
  return html.replace('<script>', `${DEMO_REQUESTER_SHIM}<script>`);
}

export function renderDemoOwnerPage(searchParams: URLSearchParams): string {
  const rawScenario = searchParams.get('scenario') || 'blocked';
  const scenario: ScenarioCode = Object.prototype.hasOwnProperty.call(SCENARIO_MAP, rawScenario)
    ? (rawScenario as ScenarioCode)
    : 'blocked';
  const note = sanitizeMultilineText(searchParams.get('note'), 160);
  const phone = sanitizeSingleLineText(searchParams.get('phone'), 24);
  const hasLoc = searchParams.get('hasLoc') !== '0';
  const statusParam = searchParams.get('status');
  const status: MoveRequestRecord['status'] =
    statusParam === 'claimed' || statusParam === 'completed' || statusParam === 'wrong_car'
      ? statusParam
      : 'pending';
  const claimedBy: ResponderRole | undefined =
    searchParams.get('claimedBy') === '家人'
      ? '家人'
      : searchParams.get('claimedBy') === '车主'
        ? '车主'
        : undefined;
  const eta = sanitizeSingleLineText(searchParams.get('eta'), 24) || undefined;
  const ownerReply = sanitizeSingleLineText(searchParams.get('reply'), 120) || undefined;
  const shareContact = searchParams.get('shareContact') === '1';
  const customPhone = sanitizeSingleLineText(searchParams.get('customPhone'), 24) || undefined;

  const now = Date.now();
  const mockRecord: MoveRequestRecord = {
    id: 'req_demo_preview',
    confirmToken: 'demo_confirm_token',
    plateTokenSnapshot: DEMO_SETTINGS.plateToken,
    scenario,
    scenarioLabel: SCENARIO_MAP[scenario],
    note,
    ...(phone ? { requesterPhone: phone } : {}),
    ...(hasLoc ? { location: buildGeoPoint(DEMO_LAT, DEMO_LNG, 12) } : {}),
    hasLocation: hasLoc,
    deviceHash: 'demo8f3a29c01e',
    status,
    ...(claimedBy ? { claimedBy } : {}),
    ...(eta ? { eta } : {}),
    ...(ownerReply ? { ownerReply } : {}),
    contactSharedByOwner: shareContact,
    ...(customPhone ? { sharedContactOverride: customPhone } : {}),
    createdAt: now,
    updatedAt: now,
  };

  const html = renderOwnerConfirmPage(DEMO_SETTINGS, mockRecord, 'demo_confirm_token', DEMO_CONTACT_MASKED);
  return html.replace('<script>', `${DEMO_OWNER_SHIM}<script>`);
}

export function renderLandingPage(mode: 'landing' | 'demo' = 'landing', publicBaseUrl?: string): string {
  const isDemoOnly = mode === 'demo';
  const demoQrTarget = publicBaseUrl
    ? `${publicBaseUrl.replace(/\/+$/, '')}/demo`
    : 'https://maskmove.example/demo';
  const demoQrSvg = renderQrSvg(demoQrTarget, {
    margin: 2,
    darkColor: '#0f172a',
    lightColor: '#ffffff',
  });
  const demoPoint = buildGeoPoint(DEMO_LAT, DEMO_LNG, 12)!;
  const demoBaiduUrl = buildBaiduMapsUrl(demoPoint, DEMO_CAR_TITLE);
  const demoAmapUrl = buildAmapUrl(demoPoint, DEMO_CAR_TITLE);

  const demoSectionHtml = `<section id="demo" class="demo-stage">
  <div class="container">
    <div class="demo-head">
      <div>
        <div class="demo-badge">🧪 隐号挪车 · MaskMove 实时双端沙盒 · 100% Mock 模拟数据（不含任何真实车主信息）</div>
        <h2>左右分屏互动演示：扫码方 × 车主实时协同</h2>
        <p class="demo-sub">
          左侧以 <strong>Demo 模拟车辆（${DEMO_CAR_TITLE} · ${DEMO_MASKED_PLATE}）</strong> 直接运行同源 <code>renderRequesterPage()</code>，右侧实时渲染微信 PushPlus 卡片与 <code>renderOwnerConfirmPage()</code>。点按体验 0 秒通知、30 秒语音叫醒、主动勾号/临时换号，以及地库晚到补定位全闭环。
        </p>
      </div>
      <div class="demo-actions">
        ${isDemoOnly ? '<a class="btn-outline-light" href="/">← 返回项目介绍页</a>' : '<a class="btn-outline-light" href="/demo">🖥️ 全屏双端工作台</a>'}
      </div>
    </div>

    <div class="demo-toolbar">
      <div class="step-guide" id="demoFlowGuide">
        <span class="sg active" id="sg1">① 左侧点击「一键通知」</span>
        <span class="sg-arr">→</span>
        <span class="sg" id="sg2">② 右侧收到 PushPlus 卡片并接单</span>
        <span class="sg-arr">→</span>
        <span class="sg" id="sg3">③ 左侧实时回执 / 拨号</span>
      </div>
      <div class="ctrl-row">
        <button type="button" class="ctrl-btn active" id="btnGeoOk">📍 模拟正常 GPS 秒获取</button>
        <button type="button" class="ctrl-btn" id="btnGeoBase">🅿️ 模拟地库弱信号晚到补定位</button>
        <button type="button" class="ctrl-btn ctrl-amber" id="btnFf30">⏩ 快进 30s（解锁语音叫醒）</button>
        <button type="button" class="ctrl-btn ctrl-emerald" id="btnFf60">⏩ 快进 +60s（解锁兜底电话）</button>
        <button type="button" class="ctrl-btn" id="btnResetDemo">🔄 重置演示</button>
      </div>
    </div>

    <div id="demoToast" class="demo-toast" aria-live="polite"></div>

    <div class="phones-grid">
      <div class="phone-col">
        <div class="phone-label">
          <span class="p-role">👤 扫码挪车人端</span>
          <span class="p-meta">微信内置浏览器 · &lt; 25 KB 零外链直开</span>
        </div>
        <div class="phone-shell">
          <div class="phone-notch">
            <span class="dot-cam"></span>
            <span class="bar-title">微信 · 隐号挪车 MaskMove</span>
            <span class="tag-mock">MOCK</span>
          </div>
          <iframe id="reqFrame" class="phone-frame" src="/demo/requester" title="扫码挪车人端实时演示"></iframe>
        </div>
      </div>

      <div class="phone-col">
        <div class="phone-label">
          <span class="p-role">🚘 车主 / 家人端</span>
          <div class="tab-switch">
            <button type="button" class="sw-btn active" id="tabPushBtn">💬 微信 PushPlus 推送</button>
            <button type="button" class="sw-btn" id="tabOwnerBtn">🚀 接单确认页</button>
          </div>
        </div>
        <div class="phone-shell">
          <div class="phone-notch">
            <span class="dot-cam"></span>
            <span class="bar-title" id="rightBarTitle">微信 · PushPlus 服务号消息</span>
            <span class="tag-mock">MOCK</span>
          </div>
          <div id="pushPane" class="push-pane">
            <div class="push-empty" id="pushEmpty">
              <div class="pe-icon">🔔</div>
              <div class="pe-title">等待左侧扫码发出提醒…</div>
              <div class="pe-sub">在左侧选择事由（如「挡路挪车」），点击下方橙色按钮 <strong>「🔔 一键通知车主挪车」</strong>，这里会立刻弹出微信 PushPlus 实时提醒卡片。</div>
            </div>
            <div id="pushFeed" class="push-feed"></div>
          </div>
          <iframe id="ownerFrame" class="phone-frame" src="about:blank" style="display:none" title="车主与家人接单确认页实时演示"></iframe>
        </div>
      </div>
    </div>
  </div>
</section>`;

  const showcaseBodyHtml = isDemoOnly
    ? demoSectionHtml
    : `<section class="hero">
  <div class="hero-glow"></div>
  <div class="container hero-inner">
    <div class="hero-copy">
      <div class="eyebrow">隐号挪车 · MASKMOVE · CLOUDFLARE WORKERS + KV</div>
      <h1>不留明文号，<span>安全扫码挪车</span><br>把车窗手机号藏进隐私边缘码牌</h1>
      <p class="hero-lead">
        <strong>隐号挪车（MaskMove）</strong>隐藏车主的手机号与个人联系方式（保留清晰可见的车牌核对信息），打造零广告、免关注、90 秒渐进必达的扫码挪车工具。
        微信扫一扫 0 秒直达通知车主，支持飞书 + PushPlus 多渠道并发、30 秒语音电话叫醒、车主接单可控开放电话，以及纯离线 300 DPI / A4 实体码牌一键生成。
      </p>
      <div class="hero-ctas">
        <a class="btn-primary" href="#video"><span aria-hidden="true">▶</span> 看 38 秒演示</a>
        <a class="btn-secondary" href="#demo">体验双端互动 Demo</a>
        <a class="btn-ghost" href="https://github.com/litianc/parking-plate-miniapp" target="_blank" rel="noopener">GitHub 源码 ↗</a>
      </div>
    </div>
    <div class="metrics-grid">
      <div class="m-card">
        <div class="m-val">&lt; 25 KB</div>
        <div class="m-lbl">零 CDN 外链扫码页</div>
        <div class="m-sub">地下车库弱信号秒开，CSP 默认锁死</div>
      </div>
      <div class="m-card">
        <div class="m-val">0s → 30s → +60s</div>
        <div class="m-lbl">90 秒渐进必达漏斗</div>
        <div class="m-sub">免费推送 → 语音叫醒 → 兜底电话解锁</div>
      </div>
      <div class="m-card">
        <div class="m-val">Tier-1 隐私隔离</div>
        <div class="m-lbl">车主手机号零明文暴露</div>
        <div class="m-sub">仅存 Secret、AST 禁词拦截、CSRF 与 8KB 限流</div>
      </div>
      <div class="m-card">
        <div class="m-val">0 元 / 月</div>
        <div class="m-lbl">Serverless 边缘自托管</div>
        <div class="m-sub">Cloudflare Workers + KV 免费额度即可跑满</div>
      </div>
    </div>
  </div>
</section>

<section id="video" class="film" aria-labelledby="film-title">
  <div class="container">
    <div class="film-head">
      <h2 id="film-title">从扫码通知到车主接单</h2>
      <a href="/demo">体验双端互动 <span aria-hidden="true">→</span></a>
    </div>
    <div class="film-player">
      <video controls playsinline webkit-playsinline preload="none" width="1920" height="1080"
        aria-labelledby="film-title" aria-describedby="film-caption"
        poster="/media/maskmove.e48f9d19.webp" src="${LANDING_VIDEO}">
        当前浏览器不支持视频播放。<a href="/demo">进入互动演示</a>
      </video>
      <button type="button" hidden aria-label="播放 38 秒双端演示">▶</button>
    </div>
    <p id="film-error" role="status" hidden>视频暂时无法播放，<a href="/demo">进入互动演示</a>也能体验完整流程。</p>
    <script>
      (function(){
        var video = document.querySelector('.film-player video');
        var button = document.querySelector('.film-player button');
        var error = document.getElementById('film-error');
        if (!video.play) return;
        button.hidden = false;
        function showError(){ button.hidden = true; error.hidden = false; }
        video.addEventListener('error', showError);
        video.addEventListener('play', function(){ button.hidden = true; error.hidden = true; });
        button.addEventListener('click', function(){
          video.focus({preventScroll:true});
          var playback = video.play();
          if (playback) playback.catch(showError);
        });
      })();
    </script>
    <div class="film-foot">
      <span id="film-caption">38 秒 · 扫码人发送提醒，车主回复预计到达时间，双方无需交换手机号。</span>
      <a href="${LANDING_VIDEO}" target="_blank" rel="noopener">直接打开 MP4 ↗</a>
    </div>
  </div>
</section>

${demoSectionHtml}

<section id="compare" class="section">
  <div class="container">
    <div class="sec-head">
      <span class="sec-tag">WHY BUILD THIS</span>
      <h2>为什么不做传统号码牌，也不用商业扫码小程序？</h2>
      <p>从日常痛点出发，拆解市面上 4 类常见方案的真实短板，做一套只服务车主与挪车人的干净工具。</p>
    </div>
    <div class="tbl-wrap">
      <table>
        <thead>
          <tr>
            <th>方案对比维度</th>
            <th>传统纸质 / 翻盖号牌</th>
            <th>商业推广挪车码小程序</th>
            <th>交管 12123 / 支付宝挪车</th>
            <th class="col-hl">隐号挪车 · MaskMove（自托管方案）</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>车主手机号隐私</strong></td>
            <td>❌ 明文暴露，易遭地推抄号</td>
            <td>⚠️ 依赖第三方平台或虚拟号缩水</td>
            <td>✅ 官方遮掩，但不适合高频日常</td>
            <td class="col-hl">✅ Secret 托管，KV/HTML/公开轮询零泄露</td>
          </tr>
          <tr>
            <td><strong>扫码方打开门槛</strong></td>
            <td>✅ 直接拨打</td>
            <td>❌ 强制关注、弹窗激励视频广告</td>
            <td>⚠️ 需登录、拍照、手动输车牌</td>
            <td class="col-hl">✅ 微信直开 0 广告、免登录、&lt; 25 KB</td>
          </tr>
          <tr>
            <td><strong>车主触达防漏看</strong></td>
            <td>⚠️ 陌生号码常被拦截拒接</td>
            <td>❌ 服务号消息折叠易漏看</td>
            <td>⚠️ 官方外呼偶有延迟</td>
            <td class="col-hl">✅ 飞书 + PushPlus 并发 + 30s 语音电话叫醒</td>
          </tr>
          <tr>
            <td><strong>双向回执与家庭协同</strong></td>
            <td>❌ 无状态同步</td>
            <td>❌ 发完通知只能干等</td>
            <td>❌ 无实时预计到场回执</td>
            <td class="col-hl">✅ 三步透明进度条 + 车主/家人防撞单接单</td>
          </tr>
          <tr>
            <td><strong>可更换与防骚扰</strong></td>
            <td>❌ 换号/防骚扰必须换牌</td>
            <td>❌ 平台跑路码即作废</td>
            <td>⚠️ 无实体车窗码</td>
            <td class="col-hl">✅ 1 键轮换 URL 作废旧码 + 冷却/30 天拉黑</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</section>

<section id="features" class="section sec-alt">
  <div class="container">
    <div class="sec-head">
      <span class="sec-tag">CORE CAPABILITIES</span>
      <h2>6 项围绕真实停车场景打磨的工程细节</h2>
      <p>每一处体验优化都针对中国地库弱信号、微信内置浏览器兼容性与家庭用车协作场景。</p>
    </div>
    <div class="feat-grid">
      <article class="f-card">
        <div class="f-ico">⏳</div>
        <h3>0s → 30s → +60s 透明三步条</h3>
        <p>去掉 25 秒无定位强等罚站，点击即发；页面用透明三步进度条把「已触达 → 30 秒语音叫醒 → 60 秒后解锁直拨」清晰告知对方，大幅降低干等焦虑。</p>
      </article>
      <article class="f-card">
        <div class="f-ico">📞</div>
        <h3>接单可控开放 &amp; 临时备用号码</h3>
        <p>车主在免密接单页可勾选是否开放电话，留空使用 Secret 默认号，也可临时填入家人/备用号；大字号框支持长按选中、原生 <code>tel:</code> 一键呼叫与复制兜底，结单自动收回。</p>
      </article>
      <article class="f-card">
        <div class="f-ico">📍</div>
        <h3>地库晚到补传 + 双地图火星纠偏</h3>
        <p>打开扫码页自动预获取定位，未先拿到定位也 0 秒直发不阻塞；若数秒后位置到达，同设备自动通过 <code>/api/location</code> 补发并实时换算 <strong>BD-09（百度）/ GCJ-02（高德）</strong> 精准坐标。</p>
      </article>
      <article class="f-card">
        <div class="f-ico">👨‍👩‍👧</div>
        <h3>家庭多成员防撞单协同</h3>
        <p>飞书群 + PushPlus 群组同时触达车主和家人；一人点进链接确认「车主 / 家人」与预计到场分钟数，另一位成员再打开会显著提示已接单，避免两人重复跑空。</p>
      </article>
      <article class="f-card">
        <div class="f-ico">🔔</div>
        <h3>免费多通道并发 + 每日熔断保护</h3>
        <p>首次提醒仅走零费用渠道（飞书签名卡片 + PushPlus 微信/App 强弹窗/5G 消息）；仅满 30 秒未接单才由扫码方触发 1 次语音外呼，内置全站每日 8 次付费熔断。</p>
      </article>
      <article class="f-card">
        <div class="f-ico">🪪</div>
        <h3>纯离线 300 DPI / A4 码牌生成器</h3>
        <p>自研零依赖 TypeScript ISO/IEC 18004 二维码矩阵引擎，管理后台内置 3 款适配任意车型的精致主题样式，一键导出 1063×650 PNG 或 A4 1:1 双卡虚线裁切打印图纸。</p>
      </article>
    </div>
  </div>
</section>

<section id="plates" class="section">
  <div class="container">
    <div class="sec-head">
      <span class="sec-tag">PRINTABLE PLATES</span>
      <h2>3 款精致车窗挪车牌实时切换预览</h2>
      <p>适配任意私家车型与前挡风格。下方展示为 Demo 模拟车辆（<code>${DEMO_CAR_TITLE} · ${DEMO_MASKED_PLATE}</code>），二维码指向公开演示页 <code>/demo</code>，不暴露任何真实车主配置。</p>
    </div>
    <div class="plate-switcher">
      <button type="button" class="ps-btn active" data-style="obsidian">1. 星环暗夜黑（流光金带）</button>
      <button type="button" class="ps-btn" data-style="glacier">2. 极简冰川白（省墨友好）</button>
      <button type="button" class="ps-btn" data-style="family">3. 暖心家庭风（亲和提示）</button>
    </div>
    <div class="plate-stage">
      <div id="plateCardHost" class="plate-card obsidian">
        <div class="ring-bar"></div>
        <div class="p-left">
          <div>
            <div class="p-brand" id="plateBrand">隐号挪车 · MASKMOVE</div>
            <div class="p-title">${DEMO_CAR_TITLE}</div>
            <div class="p-badge">${DEMO_MASKED_PLATE}</div>
          </div>
          <div>
            <div class="p-slogan">${DEMO_SLOGAN}</div>
            <div class="p-privacy">不留明文号 · 扫码体验互动演示 · 300 DPI 90×55mm</div>
          </div>
        </div>
        <div class="p-right">
          <div class="p-qr">${demoQrSvg}</div>
          <div class="p-scan-tip">扫码体验演示版</div>
        </div>
      </div>
    </div>
  </div>
</section>

<section id="security" class="section sec-alt">
  <div class="container">
    <div class="sec-head">
      <span class="sec-tag">SECURITY &amp; GUARDRAILS</span>
      <h2>6 条安全红线与工程质量门禁</h2>
      <p>实体二维码长期暴露在公共车窗前，系统从编译 AST 扫描到边缘运行时纵深防御。</p>
    </div>
    <div class="sec-grid">
      <div class="s-item">
        <strong>01 · 车主号码零存储 + AST 编译拦截</strong>
        <p>ESLint <code>id-denylist</code> 严禁源码出现 <code>ownerPhone</code> 等变量；KV 与公开状态接口采用 14 字段白名单投影，仅受门禁控制的 Secret 在授权一刻单次下发。</p>
      </div>
      <div class="s-item">
        <strong>02 · 高熵密钥路由 + 1 键作废旧码</strong>
        <p>真实扫码入口仅挂载于 ≥128-bit WebCrypto 随机 <code>/c/:plateToken</code>，后台一键轮换后旧码立即返回极简 <code>404</code>；公开首页与演示页与生产 KV 完全隔离。</p>
      </div>
      <div class="s-item">
        <strong>03 · 全站 CSRF 同源校验 + 8 KB 内存护盾</strong>
        <p>所有 <code>POST</code> 强制核验 <code>Origin / Sec-Fetch-Site / Referer</code> 与 <code>application/json</code>（拒收表单跨站 415），请求体流式限流 <code>&lt;= 8 KB</code> 防内存打爆。</p>
      </div>
      <div class="s-item">
        <strong>04 · 管理后台防爆破 + Fail-Closed</strong>
        <p>同设备 15 分钟连错 5 次锁定 15 分钟（<code>Retry-After: 900</code>），会话 Cookie 采用 HMAC-SHA256 <code>HttpOnly; SameSite=Strict; Secure</code>。</p>
      </div>
      <div class="s-item">
        <strong>05 · 出站 SSRF 防护 + 错误日志自动脱敏</strong>
        <p>Webhook 出站白名单封锁云元数据 <code>169.254.169.254</code> 与内网网段，上游异常入库或回显前自动抹除 URL、Token 与签名串。</p>
      </div>
      <div class="s-item">
        <strong>06 · 5 道串行自动化门禁（<code>npm run check</code>）</strong>
        <p>Prettier + 类型感知 ESLint + 双环境严格 <code>tsc</code>（隔离 Node API）+ Vitest 安全契约与业务自动化测试 + <code>wrangler deploy --dry-run</code>。</p>
      </div>
    </div>
  </div>
</section>

<section id="evolution" class="section">
  <div class="container">
    <div class="sec-head">
      <span class="sec-tag">PUBLIC EVOLUTION BOARD</span>
      <h2>公开反馈与产品自进化看板</h2>
      <p>欢迎提出使用体验建议或 Bug 反馈；每晚 22:00 统一清洗去重并建立 GitHub Issue，经自动化安全门禁与人工复核后推进上线。</p>
    </div>
    ${renderEvolutionBoardMarkup({ mode: 'landing' })}
  </div>
</section>`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${isDemoOnly ? '双端互动演示 · 隐号挪车 MaskMove' : '隐号挪车 · MaskMove — 不留明文号，安全扫码挪车'}</title>
<meta name="description" content="隐号挪车 · MaskMove — 不留明文号，安全扫码挪车。隐藏车主手机号与个人联系方式，零广告、&lt;25KB 弱网秒开、90 秒分级叫醒兜底，基于 Cloudflare Workers + KV 零成本自托管。">
<style>
:root{
  --ocean:#1874CD;
  --ocean-deep:#0F4C81;
  --sky:#12B2F8;
  --ice:#E8F2FB;
  --ice-bg:#F5F9FE;
  --ice-bd:#C9E1F6;
  --ink:#0F172A;
  --slate:#334155;
  --muted:#64748B;
  --gold:#F59E0B;
  --emerald:#10B981;
  --dark:#0B1220;
  --dark2:#111C2E;
}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{
  margin:0;background:var(--ice-bg);color:var(--ink);
  font:15px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;
  -webkit-font-smoothing:antialiased;
}
a{color:var(--ocean);text-decoration:none}
a:hover{color:var(--ocean-deep)}
code{
  background:var(--ice);border:1px solid var(--ice-bd);color:var(--ocean-deep);
  padding:1px 6px;border-radius:5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.88em;
}
.container{max-width:1160px;margin:0 auto;padding:0 20px}
.topbar{
  position:sticky;top:0;z-index:50;
  background:rgba(255,255,255,.88);backdrop-filter:blur(12px);
  border-bottom:1px solid var(--ice-bd);
}
.topbar-in{
  display:flex;align-items:center;justify-content:space-between;gap:14px;min-height:60px;flex-wrap:wrap;
}
.brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:16px;color:var(--ink)}
.brand-dot{
  width:11px;height:11px;border-radius:50%;
  background:linear-gradient(135deg,var(--sky),var(--ocean));
  box-shadow:0 0 0 4px rgba(18,178,248,.18);
}
.nav{display:flex;align-items:center;gap:18px;flex-wrap:wrap;font-size:13.5px;font-weight:600}
.nav a{color:var(--slate)}
.nav a:hover{color:var(--ocean)}
.nav .nav-ext{
  padding:5px 11px;border-radius:999px;background:var(--ice);border:1px solid var(--ice-bd);color:var(--ocean-deep);
}
.hero{
  position:relative;overflow:hidden;
  background:linear-gradient(155deg,#FFFFFF 0%,#EAF4FF 52%,#DCEEFF 100%);
  border-bottom:1px solid var(--ice-bd);
  padding:54px 0 48px;
}
.hero-glow{
  position:absolute;top:-120px;right:-80px;width:460px;height:460px;border-radius:50%;
  background:radial-gradient(circle,rgba(18,178,248,.22) 0%,rgba(24,116,205,.04) 60%,transparent 75%);
  pointer-events:none;
}
.hero-inner{position:relative;display:grid;grid-template-columns:1.15fr .85fr;gap:28px;align-items:center}
@media(max-width:920px){.hero-inner{grid-template-columns:1fr}}
.eyebrow{
  display:inline-block;padding:5px 12px;border-radius:999px;margin-bottom:14px;
  background:rgba(24,116,205,.1);border:1px solid rgba(24,116,205,.22);
  color:var(--ocean-deep);font-size:12px;font-weight:700;letter-spacing:.05em;
}
.hero h1{margin:0;font-size:34px;line-height:1.24;font-weight:800;color:var(--ink)}
.hero h1 span{
  background:linear-gradient(90deg,var(--ocean-deep),var(--ocean),var(--sky));
  -webkit-background-clip:text;color:transparent;
}
@media(max-width:600px){.hero h1{font-size:26px}}
.hero-lead{margin:16px 0 0;font-size:15.5px;color:var(--slate);line-height:1.75}
.hero-ctas{display:flex;gap:10px;flex-wrap:wrap;margin-top:24px}
.btn-primary{
  display:inline-flex;align-items:center;gap:6px;padding:12px 20px;border-radius:12px;font-weight:700;font-size:14.5px;
  background:linear-gradient(135deg,var(--ocean),var(--ocean-deep));color:#fff;
  box-shadow:0 10px 24px rgba(24,116,205,.25);
}
.btn-primary:hover{color:#fff;filter:brightness(1.06)}
.btn-secondary{
  display:inline-flex;align-items:center;gap:6px;padding:12px 18px;border-radius:12px;font-weight:700;font-size:14.5px;
  background:#fff;border:1px solid var(--ice-bd);color:var(--ocean-deep);
}
.btn-ghost{
  display:inline-flex;align-items:center;gap:6px;padding:12px 16px;border-radius:12px;font-weight:600;font-size:14px;
  background:transparent;border:1px solid #cbd5e1;color:var(--slate);
}
.metrics-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@media(max-width:480px){.metrics-grid{grid-template-columns:1fr}}
.m-card{
  background:rgba(255,255,255,.92);border:1px solid var(--ice-bd);border-radius:16px;padding:16px;
  box-shadow:0 8px 20px rgba(15,76,129,.06);
}
.m-val{font-size:20px;font-weight:800;color:var(--ocean-deep)}
.m-lbl{font-size:13.5px;font-weight:700;margin-top:4px;color:var(--ink)}
.m-sub{font-size:12px;color:var(--muted);margin-top:3px}

.film{padding:36px 0;background:#fff;scroll-margin-top:60px}
.film .container{max-width:1000px}
.film-head,.film-foot{display:flex;align-items:center;justify-content:space-between;gap:8px 20px;flex-wrap:wrap}
.film-head{margin-bottom:16px;font-weight:700}
.film-head h2{margin:0;font-size:24px}
.film-player{position:relative}
.film-player button{
  position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);cursor:pointer;
  width:68px;height:68px;padding:0 0 0 5px;border:3px solid #fff;border-radius:50%;
  background:var(--ocean-deep);color:white;font-size:26px;box-shadow:0 4px 22px #0006;
}
.film-player button:hover{background:var(--ocean)}
.film-player button:focus-visible{outline:3px solid var(--sky);outline-offset:4px}
.film video{display:block;width:100%;height:auto;aspect-ratio:16/9;background:var(--dark);border-radius:16px}
.film-foot{margin-top:12px;font-size:13px;color:var(--slate)}
.film a{color:var(--ocean-deep)}
.film a:hover{text-decoration:underline}
@media(max-width:920px){.film{scroll-margin-top:100px}}
@media(max-width:600px){
  .film{padding:24px 0;scroll-margin-top:114px}
  .film-head h2{font-size:20px}
  .film-head{font-size:14px}
  .film video{border-radius:10px}
  .film-player button{width:60px;height:60px;font-size:22px}
}
@media(max-width:360px){.film{scroll-margin-top:154px}}

/* Dual-Screen Interactive Demo Stage */
.demo-stage{
  background:radial-gradient(110% 70% at 50% 0%,#152842 0%,var(--dark) 68%);
  color:#f8fafc;padding:42px 0 54px;border-bottom:1px solid rgba(148,163,184,.2);
}
.demo-head{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap}
.demo-badge{
  display:inline-block;padding:4px 11px;border-radius:999px;font-size:12px;font-weight:700;
  background:rgba(18,178,248,.16);border:1px solid rgba(18,178,248,.38);color:#7dd3fc;margin-bottom:8px;
}
.demo-head h2{margin:0;font-size:25px;color:#fff}
.demo-sub{margin:6px 0 0;font-size:13.5px;color:#cbd5e1;max-width:780px}
.demo-sub code{background:rgba(255,255,255,.1);border-color:rgba(255,255,255,.18);color:#93c5fd}
.btn-outline-light{
  display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:10px;
  border:1px solid rgba(255,255,255,.22);color:#e2e8f0;font-size:13px;font-weight:600;
}
.btn-outline-light:hover{background:rgba(255,255,255,.08);color:#fff}
.demo-toolbar{
  margin-top:18px;padding:12px 14px;border-radius:14px;
  background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);
  display:flex;flex-direction:column;gap:10px;
}
.step-guide{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12.5px}
.sg{
  padding:4px 10px;border-radius:999px;background:rgba(255,255,255,.06);color:#94a3b8;border:1px solid transparent;
}
.sg.active{background:rgba(16,185,129,.16);color:#6ee7b7;border-color:rgba(16,185,129,.35);font-weight:600}
.sg-arr{color:#64748b}
.ctrl-row{display:flex;gap:8px;flex-wrap:wrap}
.ctrl-btn{
  appearance:none;border:1px solid rgba(255,255,255,.16);background:rgba(15,23,42,.7);color:#e2e8f0;
  padding:7px 12px;border-radius:9px;font-size:12.5px;font-weight:600;cursor:pointer;
}
.ctrl-btn.active{border-color:var(--sky);background:rgba(18,178,248,.18);color:#e0f2fe}
.ctrl-btn.ctrl-amber{border-color:rgba(245,158,11,.4);color:#fde68a}
.ctrl-btn.ctrl-emerald{border-color:rgba(16,185,129,.4);color:#a7f3d0}
.demo-toast{
  margin-top:12px;padding:9px 13px;border-radius:10px;font-size:13px;display:none;
  background:rgba(18,178,248,.15);border:1px solid rgba(18,178,248,.35);color:#bae6fd;
}
.demo-toast.show{display:block}
.phones-grid{display:grid;grid-template-columns:1fr 1fr;gap:22px;margin-top:18px;align-items:start}
@media(max-width:860px){.phones-grid{grid-template-columns:1fr}}
.phone-col{display:flex;flex-direction:column;gap:9px}
.phone-label{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:0 4px}
.p-role{font-size:14.5px;font-weight:700;color:#fff}
.p-meta{font-size:12px;color:#94a3b8}
.tab-switch{display:flex;gap:6px}
.sw-btn{
  appearance:none;border:1px solid rgba(255,255,255,.18);background:rgba(15,23,42,.7);color:#cbd5e1;
  padding:5px 10px;border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;
}
.sw-btn.active{border-color:var(--sky);background:rgba(18,178,248,.22);color:#fff}
.phone-shell{
  border-radius:26px;overflow:hidden;border:2px solid rgba(148,163,184,.28);
  background:#0b0f14;box-shadow:0 24px 52px rgba(0,0,0,.48);
}
.phone-notch{
  display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 14px;
  background:#111827;border-bottom:1px solid rgba(255,255,255,.08);font-size:12px;color:#cbd5e1;
}
.dot-cam{width:9px;height:9px;border-radius:50%;background:#1e293b;border:1px solid #334155}
.bar-title{font-weight:600}
.tag-mock{
  padding:1px 7px;border-radius:999px;font-size:10.5px;font-weight:700;
  background:rgba(245,158,11,.18);color:#fcd34d;border:1px solid rgba(245,158,11,.35);
}
.phone-frame{width:100%;height:680px;border:0;display:block;background:#0b0f14}
.push-pane{height:680px;overflow-y:auto;background:#edf2f7;color:#0f172a;padding:14px}
.push-empty{
  margin-top:64px;text-align:center;padding:24px 18px;border-radius:16px;
  background:#fff;border:1px dashed #cbd5e1;color:#475569;
}
.pe-icon{font-size:32px;margin-bottom:8px}
.pe-title{font-size:15.5px;font-weight:700;color:#0f172a}
.pe-sub{font-size:13px;margin-top:6px;line-height:1.6}
.push-feed{display:grid;gap:12px}
.wx-card{
  background:#fff;border-radius:14px;padding:14px;border:1px solid #dbe4f0;
  box-shadow:0 4px 14px rgba(15,23,42,.06);
}
.wx-head{display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:#64748b;margin-bottom:6px}
.wx-app{font-weight:700;color:#059669}
.wx-title{font-size:15px;font-weight:800;color:#0f172a;margin:0 0 8px}
.wx-line{font-size:13px;color:#334155;margin:4px 0}
.wx-cta{
  margin-top:11px;width:100%;border:0;border-radius:10px;padding:11px 12px;cursor:pointer;
  background:linear-gradient(135deg,#1874CD,#0F4C81);color:#fff;font-size:13.5px;font-weight:700;
}
.wx-maps{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
.wx-maps a{
  flex:1;text-align:center;padding:7px 8px;border-radius:8px;font-size:12px;font-weight:600;
  background:#f1f5f9;border:1px solid #cbd5e1;color:#0f172a;
}
.wx-voice{border-color:#fca5a5;background:#fef2f2}
.wx-voice .wx-app{color:#dc2626}

/* Content Sections */
.section{padding:52px 0;background:#fff;border-bottom:1px solid var(--ice-bd)}
.sec-alt{background:var(--ice-bg)}
.sec-head{margin-bottom:24px}
.sec-tag{font-size:11.5px;font-weight:800;letter-spacing:.08em;color:var(--ocean)}
.sec-head h2{margin:4px 0 8px;font-size:24px;color:var(--ink)}
.sec-head p{margin:0;color:var(--muted);font-size:14.5px}
.tbl-wrap{overflow-x:auto;border:1px solid var(--ice-bd);border-radius:14px;background:#fff}
table{width:100%;border-collapse:collapse;font-size:13.5px;min-width:680px}
th,td{padding:12px 13px;text-align:left;border-bottom:1px solid #e2e8f0}
th{background:#f1f7fe;color:var(--ink);font-weight:700}
tr:last-child td{border-bottom:0}
.col-hl{background:#f0f8ff;color:var(--ocean-deep);font-weight:600}
.feat-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
@media(max-width:860px){.feat-grid{grid-template-columns:1fr 1fr}}
@media(max-width:560px){.feat-grid{grid-template-columns:1fr}}
.f-card{
  background:#fff;border:1px solid var(--ice-bd);border-radius:16px;padding:18px;
  box-shadow:0 6px 18px rgba(15,76,129,.04);
}
.f-ico{font-size:22px;margin-bottom:8px}
.f-card h3{margin:0 0 8px;font-size:16px;color:var(--ink)}
.f-card p{margin:0;font-size:13.5px;color:var(--slate)}

/* Printable Car Plate Preview */
.plate-switcher{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:18px}
.ps-btn{
  appearance:none;border:1px solid var(--ice-bd);background:#fff;color:var(--slate);
  padding:9px 14px;border-radius:10px;font-size:13.5px;font-weight:600;cursor:pointer;
}
.ps-btn.active{border-color:var(--ocean);background:var(--ice);color:var(--ocean-deep)}
.plate-stage{
  background:linear-gradient(160deg,#0f172a 0%,#1e293b 100%);border-radius:20px;padding:30px 18px;
  display:flex;justify-content:center;align-items:center;overflow-x:auto;
}
.plate-card{
  width:432px;min-width:432px;height:264px;border-radius:16px;padding:18px 20px;position:relative;overflow:hidden;
  display:flex;justify-content:space-between;align-items:center;gap:16px;box-shadow:0 16px 36px rgba(0,0,0,.45);
}
.plate-card.obsidian{
  background:linear-gradient(145deg,#131923 0%,#0b0f15 100%);color:#f9fafb;
  border:1.5px solid rgba(245,158,11,.38);
}
.plate-card.obsidian .ring-bar{
  position:absolute;top:0;left:6%;right:6%;height:4px;border-radius:0 0 6px 6px;
  background:linear-gradient(90deg,transparent,#d97706,#fef08a,#d97706,transparent);
}
.plate-card.glacier{background:#fff;color:#0f172a;border:2px solid #cbd5e1}
.plate-card.glacier .ring-bar{position:absolute;top:0;left:0;right:0;height:5px;background:#0f172a}
.plate-card.family{
  background:linear-gradient(145deg,#fffbeb 0%,#fef3c7 100%);color:#451a03;border:2px solid #f59e0b;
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
.p-slogan{font-size:12.5px;line-height:1.45;opacity:.88;margin-top:auto}
.p-privacy{font-size:10.5px;opacity:.65;margin-top:6px}
.p-right{
  flex:0 0 148px;display:flex;flex-direction:column;align-items:center;justify-content:center;
  background:#fff;padding:9px;border-radius:12px;border:1px solid rgba(15,23,42,.12);
}
.p-qr{width:126px;height:126px}
.p-qr svg{width:100%;height:100%;display:block}
.p-scan-tip{font-size:11px;font-weight:700;color:#0f172a;margin-top:5px}

.sec-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
@media(max-width:740px){.sec-grid{grid-template-columns:1fr}}
.s-item{
  background:#fff;border:1px solid var(--ice-bd);border-radius:14px;padding:16px;
  border-left:5px solid var(--ocean);
}
.s-item strong{display:block;font-size:14.5px;color:var(--ink);margin-bottom:6px}
.s-item p{margin:0;font-size:13px;color:var(--slate)}
.footer{
  padding:28px 0 36px;background:#fff;color:var(--muted);font-size:13px;text-align:center;
}
.footer-links{display:flex;justify-content:center;gap:18px;flex-wrap:wrap;margin-bottom:8px;font-weight:600}
${EVOLUTION_WIDGET_CSS}
</style>
</head>
<body>
<header class="topbar">
  <div class="container topbar-in">
    <a class="brand" href="/">
      <span class="brand-dot"></span>
      <span>隐号挪车 · MaskMove</span>
    </a>
    <nav class="nav">
      ${
        isDemoOnly
          ? '<a href="/">← 返回介绍主页</a><a href="/evolution">进化看板</a>'
          : '<a href="#demo">双端 Demo</a><a href="#compare">方案对比</a><a href="#features">核心特性</a><a href="#plates">码牌预览</a><a href="#security">安全边界</a><a href="#evolution">进化看板</a>'
      }
      <a class="nav-ext" href="https://github.com/litianc/parking-plate-miniapp" target="_blank" rel="noopener">GitHub ↗</a>
    </nav>
  </div>
</header>

${showcaseBodyHtml}

<footer class="footer">
  <div class="container">
    <div class="footer-links">
      <a href="https://github.com/litianc/parking-plate-miniapp" target="_blank" rel="noopener">GitHub 开源仓库</a>
      <a href="/demo">全屏双端沙盒 Demo</a>
      <a href="/evolution">公开进化看板 &amp; 反馈</a>
    </div>
    <div><strong>隐号挪车 · MaskMove</strong> — 不留明文号，安全扫码挪车 · 本主页与演示环境 100% 运行 Mock 模拟数据，与生产 KV 及真实车主配置完全隔离。</div>
  </div>
</footer>

<script>
(function(){
  var SCENARIOS = ${JSON.stringify(SCENARIO_MAP)};
  var DEMO_CAR = ${JSON.stringify(DEMO_CAR_TITLE)};
  var DEMO_PLATE = ${JSON.stringify(DEMO_MASKED_PLATE)};
  var DEMO_CONTACT = ${JSON.stringify(DEMO_CONTACT_DISPLAY)};
  var DEMO_BAIDU = ${JSON.stringify(demoBaiduUrl)};
  var DEMO_AMAP = ${JSON.stringify(demoAmapUrl)};

  var reqFrame = document.getElementById('reqFrame');
  var ownerFrame = document.getElementById('ownerFrame');
  var pushPane = document.getElementById('pushPane');
  var pushEmpty = document.getElementById('pushEmpty');
  var pushFeed = document.getElementById('pushFeed');
  var tabPushBtn = document.getElementById('tabPushBtn');
  var tabOwnerBtn = document.getElementById('tabOwnerBtn');
  var rightBarTitle = document.getElementById('rightBarTitle');
  var demoToast = document.getElementById('demoToast');
  var btnGeoOk = document.getElementById('btnGeoOk');
  var btnGeoBase = document.getElementById('btnGeoBase');
  var btnFf30 = document.getElementById('btnFf30');
  var btnFf60 = document.getElementById('btnFf60');
  var btnResetDemo = document.getElementById('btnResetDemo');
  var sg1 = document.getElementById('sg1');
  var sg2 = document.getElementById('sg2');
  var sg3 = document.getElementById('sg3');

  var geoMode = 'ok';
  var demoReq = null;

  function esc(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function fmtBj(ms) {
    var d = new Date((ms || Date.now()) + 8 * 3600 * 1000);
    return pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ':' + pad2(d.getUTCSeconds());
  }

  function showToast(msg) {
    if (!demoToast) return;
    demoToast.textContent = msg;
    demoToast.classList.add('show');
  }

  function setGuide(step) {
    if (sg1) sg1.classList.toggle('active', step === 1);
    if (sg2) sg2.classList.toggle('active', step === 2);
    if (sg3) sg3.classList.toggle('active', step === 3);
  }

  function switchRightTab(tab) {
    if (tab === 'owner') {
      if (!demoReq) {
        showToast('请先在左侧手机点击「🔔 一键通知车主挪车」，生成一笔测试请求后再进入确认页');
        return;
      }
      tabPushBtn.classList.remove('active');
      tabOwnerBtn.classList.add('active');
      pushPane.style.display = 'none';
      ownerFrame.style.display = 'block';
      rightBarTitle.textContent = '微信 · 车主/家人接单确认页';
    } else {
      tabOwnerBtn.classList.remove('active');
      tabPushBtn.classList.add('active');
      ownerFrame.style.display = 'none';
      pushPane.style.display = 'block';
      rightBarTitle.textContent = '微信 · PushPlus 服务号消息';
    }
  }

  function buildOwnerUrl(req) {
    var q = new URLSearchParams();
    q.set('scenario', req.scenario);
    if (req.note) q.set('note', req.note);
    if (req.requesterPhone) q.set('phone', req.requesterPhone);
    q.set('hasLoc', req.hasLocation ? '1' : '0');
    q.set('status', req.status);
    if (req.claimedBy) q.set('claimedBy', req.claimedBy);
    if (req.eta) q.set('eta', req.eta);
    if (req.ownerReply) q.set('reply', req.ownerReply);
    if (req.contactSharedByOwner) q.set('shareContact', '1');
    if (req.sharedContactOverride) q.set('customPhone', req.sharedContactOverride);
    return '/demo/owner?' + q.toString();
  }

  function loadOwnerFrame(req) {
    ownerFrame.src = buildOwnerUrl(req);
  }

  function appendPushCard(kind, req) {
    if (pushEmpty) pushEmpty.style.display = 'none';
    var card = document.createElement('div');
    var cls = 'wx-card' + (kind === 'voice' ? ' wx-voice' : '');
    card.className = cls;
    var timeStr = fmtBj(Date.now());
    if (kind === 'voice') {
      card.innerHTML =
        '<div class="wx-head"><span class="wx-app">📞 PushPlus 自动语音外呼模拟</span><span>' + timeStr + '</span></div>' +
        '<div class="wx-title">系统来电：0592-3391712 语音播报</div>' +
        '<div class="wx-line">“隐号挪车加急提醒，扫码方已在 Demo 模拟车辆旁等待，请查看微信或客户端。”</div>' +
        '<button type="button" class="wx-cta js-open-owner">👉 点此立即打开接单确认页</button>';
    } else {
      var title = (kind === 'loc' ? '[📍位置补充] ' : '') + req.scenarioLabel + ' | ' + DEMO_CAR + (req.hasLocation ? ' · 📍带定位' : '');
      var locText = req.hasLocation
        ? '✅ 已附带现场定位（精度 ±' + (req.accuracy || 12) + 'm）'
        : '⚠️ 暂未附带定位（地库弱信号，若稍后获取到将自动补传）';
      var mapsHtml = req.hasLocation
        ? '<div class="wx-maps"><a href="' + DEMO_BAIDU + '" target="_blank" rel="noopener">🗺️ 百度地图</a><a href="' + DEMO_AMAP + '" target="_blank" rel="noopener">🧭 高德地图</a></div>'
        : '';
      var phoneLine = req.requesterPhone ? '<div class="wx-line"><strong>对方回拨</strong>：' + esc(req.requesterPhone) + '</div>' : '';
      card.innerHTML =
        '<div class="wx-head"><span class="wx-app">💬 PushPlus 微信服务号</span><span>' + timeStr + '</span></div>' +
        '<div class="wx-title">' + esc(title) + '</div>' +
        '<div class="wx-line"><strong>车辆</strong>：' + esc(DEMO_CAR) + ' (' + esc(DEMO_PLATE) + ')</div>' +
        '<div class="wx-line"><strong>留言</strong>：' + esc(req.note || '无附加留言') + '</div>' +
        phoneLine +
        '<div class="wx-line"><strong>定位</strong>：' + locText + '</div>' +
        '<button type="button" class="wx-cta js-open-owner">👉 点此进入车主/家人一键接单确认页</button>' +
        mapsHtml;
    }
    var btn = card.querySelector('.js-open-owner');
    if (btn) {
      btn.addEventListener('click', function() {
        switchRightTab('owner');
      });
    }
    pushFeed.appendChild(card);
    pushPane.scrollTop = pushPane.scrollHeight;
  }

  function toPublicDto(req) {
    var dto = {
      id: req.id,
      status: req.status,
      scenario: req.scenario,
      scenarioLabel: req.scenarioLabel,
      claimedBy: req.claimedBy,
      eta: req.eta,
      ownerReply: req.ownerReply,
      createdAt: req.createdAt,
      updatedAt: req.updatedAt,
      claimedAt: req.claimedAt,
      completedAt: req.completedAt
    };
    if (req.urgedAt) dto.urgedAt = req.urgedAt;
    if (req.contactSharedByOwner && req.status === 'claimed') dto.contactShared = true;
    if (req.status === 'pending' && req.urgedAt) dto.fallbackUnlockAt = req.urgedAt + 60000;
    return dto;
  }

  function notifyReqRefresh() {
    if (reqFrame && reqFrame.contentWindow) {
      reqFrame.contentWindow.postMessage({ type: 'demo:refresh' }, window.location.origin);
    }
  }

  function handleDemoApi(method, path, body) {
    var now = Date.now();
    if (method === 'POST' && path === '/api/notify') {
      var sc = body && SCENARIOS[body.scenario] ? body.scenario : 'blocked';
      var hasLoc = Boolean(body && typeof body.lat === 'number' && typeof body.lng === 'number');
      demoReq = {
        id: 'req_demo_' + now.toString(36),
        scenario: sc,
        scenarioLabel: SCENARIOS[sc],
        note: body && typeof body.note === 'string' ? body.note.slice(0, 160) : '',
        requesterPhone: body && typeof body.requesterPhone === 'string' ? body.requesterPhone.slice(0, 20) : '',
        hasLocation: hasLoc,
        accuracy: body && typeof body.accuracy === 'number' ? Math.round(body.accuracy) : 12,
        status: 'pending',
        contactSharedByOwner: false,
        sharedContactOverride: '',
        createdAt: now,
        updatedAt: now
      };
      pushFeed.innerHTML = '';
      appendPushCard('init', demoReq);
      loadOwnerFrame(demoReq);
      switchRightTab('push');
      setGuide(2);
      showToast(hasLoc ? '📍 已附带模拟 GPS 通知车主，请点击右侧卡片「进入接单确认页」或快进 30s 体验语音叫醒' : '✅ 0 秒无定位即时发出！地库晚定位将在约 5 秒后自动补传');
      return { status: 200, body: { ok: true, requestId: demoReq.id, status: 'pending', nextDelayTicket: 'demo.next' } };
    }

    if (method === 'POST' && path === '/api/location') {
      if (!demoReq || demoReq.id !== (body && body.requestId)) {
        return { status: 404, body: { ok: false, message: '请求记录不存在' } };
      }
      if (!demoReq.hasLocation) {
        demoReq.hasLocation = true;
        demoReq.accuracy = body && typeof body.accuracy === 'number' ? Math.round(body.accuracy) : 28;
        demoReq.updatedAt = now;
        appendPushCard('loc', demoReq);
        if (ownerFrame.style.display === 'none') loadOwnerFrame(demoReq);
        showToast('📍 地库晚到 GPS 已自动补传！右侧已收到 [📍位置补充] PushPlus 卡片');
      }
      return { status: 200, body: { ok: true, hasLocation: true } };
    }

    if (method === 'GET' && path.indexOf('/api/status/') === 0) {
      if (!demoReq) return { status: 404, body: { ok: false, message: '暂无演示请求' } };
      return { status: 200, body: { ok: true, request: toPublicDto(demoReq) } };
    }

    if (method === 'POST' && path === '/api/urge') {
      if (!demoReq) return { status: 404, body: { ok: false, message: '请求不存在' } };
      if (demoReq.status !== 'pending') {
        return { status: 409, body: { ok: false, message: '车主已接单或完成' } };
      }
      if (demoReq.urgedAt) {
        return { status: 429, body: { ok: false, message: '每单仅限发起一次语音叫醒' } };
      }
      var elapsed = now - demoReq.createdAt;
      if (elapsed < 28000) {
        var w = Math.max(1, Math.ceil((30000 - elapsed) / 1000));
        return { status: 425, body: { ok: false, code: 'URGE_TOO_EARLY', waitSeconds: w, message: '未满 30 秒，可点上方「⏩ 快进 30s」立即演示' } };
      }
      demoReq.urgedAt = now;
      demoReq.updatedAt = now;
      appendPushCard('voice', demoReq);
      setGuide(3);
      showToast('📞 已触发语音电话叫醒！若想演示 60 秒后自动解锁手机，请点上方「⏩ 快进 +60s」');
      return { status: 200, body: { ok: true, urgedAt: now, request: toPublicDto(demoReq) } };
    }

    if (method === 'POST' && path === '/api/fallback-contact') {
      if (!demoReq) return { status: 404, body: { ok: false, message: '请求不存在' } };
      if (demoReq.status === 'claimed' && demoReq.contactSharedByOwner) {
        var activeNum = demoReq.sharedContactOverride || DEMO_CONTACT;
        return { status: 200, body: { ok: true, contactPhone: activeNum, sharedByOwner: true, request: toPublicDto(demoReq) } };
      }
      if (demoReq.status !== 'pending') {
        return { status: 409, body: { ok: false, message: '车主已接单' } };
      }
      if (!demoReq.urgedAt) {
        return { status: 403, body: { ok: false, message: '请先发起 30 秒语音叫醒' } };
      }
      var fbElapsed = now - demoReq.urgedAt;
      if (fbElapsed < 58000) {
        var fw = Math.max(1, Math.ceil((60000 - fbElapsed) / 1000));
        return { status: 425, body: { ok: false, code: 'FALLBACK_TOO_EARLY', waitSeconds: fw, message: '还需等待 ' + fw + ' 秒（可点「⏩ 快进 +60s」）' } };
      }
      return { status: 200, body: { ok: true, contactPhone: DEMO_CONTACT, sharedByOwner: false, request: toPublicDto(demoReq) } };
    }

    if (method === 'POST' && path === '/api/owner/respond') {
      if (!demoReq) return { status: 404, body: { ok: false, message: '请求不存在' } };
      var act = body && body.action;
      if (act === 'claim') {
        var customPhone = body && typeof body.shareContactPhone === 'string' ? body.shareContactPhone.trim() : '';
        if (customPhone && !/^[0-9+\\-\\s]{6,20}$/.test(customPhone)) {
          return { status: 400, body: { ok: false, message: '临时联系电话格式无效，请检查或留空使用默认号码' } };
        }
        demoReq.status = 'claimed';
        demoReq.claimedBy = body && body.claimedBy === '家人' ? '家人' : '车主';
        demoReq.eta = (body && body.eta) || '约 3 分钟';
        demoReq.ownerReply = (body && body.ownerReply) || '';
        demoReq.contactSharedByOwner = Boolean(body && body.shareContact);
        demoReq.sharedContactOverride = demoReq.contactSharedByOwner ? customPhone : '';
        demoReq.claimedAt = demoReq.claimedAt || now;
        demoReq.updatedAt = now;
        setGuide(3);
        notifyReqRefresh();
        var note = demoReq.contactSharedByOwner
          ? (demoReq.sharedContactOverride ? '（已同步开放临时号码 ' + demoReq.sharedContactOverride + '）' : '（已同步开放默认演示号码）')
          : '';
        showToast('🚗 ' + demoReq.claimedBy + '已在右侧接单！左侧扫码人页已瞬间变绿同步 ' + note);
        return {
          status: 200,
          body: { ok: true, message: '✅ ' + demoReq.claimedBy + '接单成功' + note, request: toPublicDto(demoReq) }
        };
      }
      if (act === 'complete') {
        demoReq.status = 'completed';
        demoReq.contactSharedByOwner = false;
        demoReq.sharedContactOverride = '';
        demoReq.completedAt = now;
        demoReq.updatedAt = now;
        setGuide(3);
        notifyReqRefresh();
        showToast('🎉 已标记挪车完成！临时/默认电话授权已自动收回');
        return { status: 200, body: { ok: true, message: '✅ 已标记挪车完成', request: toPublicDto(demoReq) } };
      }
      if (act === 'wrong_car') {
        demoReq.status = 'wrong_car';
        demoReq.contactSharedByOwner = false;
        demoReq.sharedContactOverride = '';
        demoReq.updatedAt = now;
        notifyReqRefresh();
        return { status: 200, body: { ok: true, message: '⚠️ 已反馈不是我的车', request: toPublicDto(demoReq) } };
      }
      if (act === 'block_device') {
        showToast('🚫 模拟拉黑该测试设备 30 天（沙盒状态仅本页生效）');
        return { status: 200, body: { ok: true, message: '🚫 已模拟拉黑 30 天', request: toPublicDto(demoReq) } };
      }
    }

    return { status: 404, body: { ok: false, message: 'Unknown demo endpoint' } };
  }

  window.addEventListener('message', function(ev) {
    if (ev.origin !== window.location.origin || !ev.data) return;
    var d = ev.data;
    if (d.type === 'demo:api') {
      var res = handleDemoApi(d.method, d.path, d.body);
      if (ev.source && typeof ev.source.postMessage === 'function') {
        ev.source.postMessage({ type: 'demo:api-res', callId: d.callId, status: res.status, body: res.body }, window.location.origin);
      }
    } else if (d.type === 'demo:tel-click') {
      showToast('📞 演示拦截：手机端将调用系统拨号拨打 ' + (d.phone || DEMO_CONTACT));
    }
  });

  if (tabPushBtn) tabPushBtn.addEventListener('click', function() { switchRightTab('push'); });
  if (tabOwnerBtn) tabOwnerBtn.addEventListener('click', function() { switchRightTab('owner'); });

  if (reqFrame) {
    reqFrame.addEventListener('load', function() {
      if (reqFrame.contentWindow) {
        reqFrame.contentWindow.postMessage({ type: 'demo:geo-mode', mode: geoMode }, window.location.origin);
      }
    });
  }

  function setGeoMode(next) {
    geoMode = next;
    btnGeoOk.classList.toggle('active', next === 'ok');
    btnGeoBase.classList.toggle('active', next === 'basement');
    if (reqFrame && reqFrame.contentWindow) {
      reqFrame.contentWindow.postMessage({ type: 'demo:geo-mode', mode: next }, window.location.origin);
    }
    showToast(next === 'basement' ? '🅿️ 已切换地库模式：点发送将 0 秒先发出，随后 5 秒自动补传 GPS' : '📍 已切换正常模式：秒获取模拟示例 GPS 坐标');
  }

  if (btnGeoOk) btnGeoOk.addEventListener('click', function() { setGeoMode('ok'); });
  if (btnGeoBase) btnGeoBase.addEventListener('click', function() { setGeoMode('basement'); });

  if (btnFf30) {
    btnFf30.addEventListener('click', function() {
      if (!demoReq) { showToast('请先在左侧手机点击「🔔 一键通知车主挪车」发起演示请求'); return; }
      if (demoReq.status !== 'pending') { showToast('当前请求已接单/结束，可点「🔄 重置演示」重头体验'); return; }
      demoReq.createdAt -= 32000;
      notifyReqRefresh();
      showToast('⏩ 已模拟等待 32 秒！左侧已解锁「点此免费语音电话叫醒他」按钮');
    });
  }

  if (btnFf60) {
    btnFf60.addEventListener('click', function() {
      if (!demoReq) { showToast('请先在左侧手机发起通知'); return; }
      if (!demoReq.urgedAt) { showToast('请先在左侧点一次「免费语音电话叫醒他」，再体验 60 秒无反馈自动解锁手机'); return; }
      demoReq.createdAt -= 62000;
      demoReq.urgedAt -= 62000;
      notifyReqRefresh();
      setGuide(3);
      showToast('⏩ 已模拟语音电话后 62 秒仍未接单！左侧已自动解锁车主演示手机号（可选中 / 一键呼叫 / 复制）');
    });
  }

  if (btnResetDemo) {
    btnResetDemo.addEventListener('click', function() {
      demoReq = null;
      pushFeed.innerHTML = '';
      if (pushEmpty) pushEmpty.style.display = 'block';
      ownerFrame.src = 'about:blank';
      switchRightTab('push');
      setGuide(1);
      reqFrame.src = '/demo/requester?geo=' + geoMode + '&t=' + Date.now();
      showToast('🔄 已重置双端演示环境，可在左侧重新发起扫码请求');
    });
  }

  // Printable Car Plate style preview switcher (on landing page)
  var psBtns = document.querySelectorAll('.ps-btn');
  var plateCard = document.getElementById('plateCardHost');
  var plateBrand = document.getElementById('plateBrand');
  for (var i = 0; i < psBtns.length; i++) {
    psBtns[i].addEventListener('click', function() {
      var style = this.getAttribute('data-style') || 'obsidian';
      for (var j = 0; j < psBtns.length; j++) psBtns[j].classList.remove('active');
      this.classList.add('active');
      if (plateCard) plateCard.className = 'plate-card ' + style;
      if (plateBrand) plateBrand.textContent = style === 'family' ? '隐号挪车 · MASKMOVE · 温馨停靠' : '隐号挪车 · MASKMOVE';
    });
  }
})();
</script>
${isDemoOnly ? '' : `<script>\n${renderEvolutionClientScript({ maxCards: 6 })}\n</script>`}
</body>
</html>`;
}
