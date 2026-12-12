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

export function renderRequesterPage(
  settings: CarSettings,
  delayTicket: string,
  fallbackEnabled = false,
): string {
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
  const locDescText =
    settings.noLocDelaySeconds > 0
      ? `开启后立即送达；地库无定位将延迟 ${settings.noLocDelaySeconds} 秒防误触发送`
      : '顺带车旁位置方便车主找车；地库无信号同样 0 秒立即送达';
  const pageTitle = settings.carTitle.includes('隐号挪车')
    ? `${settings.carTitle} · MaskMove`
    : `${settings.carTitle} · 隐号挪车 MaskMove`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#0b0f14">
<meta name="format-detection" content="telephone=yes">
<title>${escapeHtml(pageTitle)}</title>
<style>
:root{--bg:#0b0f14;--card:#131922;--card2:#19212d;--line:rgba(255,255,255,.09);--txt:#f3f4f6;--sub:#9ca3af;--gold:#f59e0b;--emerald:#10b981;--danger:#ef4444}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;min-height:100vh;background:radial-gradient(120% 60% at 50% 0%,#1a2332 0%,var(--bg) 62%);color:var(--txt);font:15px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;padding:16px 14px 36px}
.wrap{max-width:440px;margin:0 auto}
.hero{position:relative;background:linear-gradient(165deg,#18202c 0%,#11161f 100%);border:1px solid var(--line);border-radius:20px;padding:20px 18px 16px;overflow:hidden;box-shadow:0 16px 36px rgba(0,0,0,.38)}
.starring{position:absolute;top:0;left:8%;right:8%;height:3px;border-radius:0 0 6px 6px;background:linear-gradient(90deg,transparent,#d97706,#fde68a,#d97706,transparent);box-shadow:0 0 16px rgba(251,191,36,.65)}
.top-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.brand-tag{font-size:12px;color:#fcd34d;letter-spacing:.06em;font-weight:600}
.status-pill{display:inline-flex;align-items:center;gap:6px;font-size:12px;padding:4px 10px;border-radius:999px;background:rgba(255,255,255,.06);border:1px solid var(--line);color:#e5e7eb}
.dot{width:7px;height:7px;border-radius:50%}
.dot-green{background:#10b981;box-shadow:0 0 8px #10b981}
.dot-cyan{background:#38bdf8;box-shadow:0 0 8px #38bdf8}
.dot-amber{background:#f59e0b;box-shadow:0 0 8px #f59e0b}
.title-row{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:10px;flex-wrap:wrap}
h1{margin:0;font-size:21px;font-weight:700;letter-spacing:.01em}
.plate{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;font-weight:700;letter-spacing:.06em;padding:4px 10px;border-radius:8px;background:linear-gradient(135deg,#065f46,#047857);color:#ecfdf5;border:1px solid rgba(167,243,208,.3)}
.slogan{margin:10px 0 0;font-size:13.5px;color:#d1d5db}
.mode-hint{margin:6px 0 0;font-size:12px;color:var(--sub)}
.card{margin-top:14px;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:16px}
.sec-label{font-size:13px;font-weight:600;color:#d1d5db;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center}
.sec-sub{font-size:11.5px;color:var(--sub);font-weight:400}
.pills{display:grid;grid-template-columns:1fr 1fr;gap:9px}
.pill{appearance:none;border:1px solid var(--line);background:var(--card2);color:var(--txt);border-radius:12px;padding:11px 10px;font-size:14px;font-weight:500;text-align:left;cursor:pointer;transition:all .15s ease}
.pill.active{border-color:#f59e0b;background:rgba(245,158,11,.14);color:#fef3c7;box-shadow:0 0 0 1px rgba(245,158,11,.35) inset}
textarea,input[type="tel"]{width:100%;background:var(--card2);color:var(--txt);border:1px solid var(--line);border-radius:12px;padding:11px 12px;font:inherit;font-size:14px;outline:none;transition:border-color .15s}
textarea:focus,input[type="tel"]:focus{border-color:#f59e0b}
textarea{resize:none;height:74px;margin-top:12px}
.field-gap{margin-top:12px}
.loc-row{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:12px;padding:11px 12px;border-radius:12px;background:var(--card2);border:1px solid var(--line)}
.loc-title{font-size:13.5px;font-weight:600}
.loc-desc{font-size:11.5px;color:var(--sub);margin-top:2px}
.loc-ok{color:#6ee7b7}
.loc-warn{color:#fcd34d}
.switch{position:relative;width:46px;height:26px;flex:0 0 auto}
.switch input{opacity:0;width:0;height:0}
.slider{position:absolute;inset:0;background:#374151;border-radius:999px;cursor:pointer;transition:.2s}
.slider:before{content:"";position:absolute;height:20px;width:20px;left:3px;top:3px;background:#fff;border-radius:50%;transition:.2s}
.switch input:checked + .slider{background:var(--emerald)}
.switch input:checked + .slider:before{transform:translateX(20px)}
.btn-main{margin-top:15px;width:100%;border:0;border-radius:14px;padding:14px 16px;font-size:16px;font-weight:700;cursor:pointer;background:linear-gradient(135deg,#f59e0b,#d97706);color:#111827;box-shadow:0 8px 22px rgba(245,158,11,.28);transition:opacity .15s,transform .1s}
.btn-main:active{transform:scale(.99)}
.btn-main:disabled{opacity:.65;cursor:not-allowed}
.btn-tip{margin-top:8px;text-align:center;font-size:11.5px;color:var(--sub)}
.btn-ghost{margin-top:10px;width:100%;border:1px solid var(--line);border-radius:12px;padding:10px;background:transparent;color:var(--sub);font-size:13px;cursor:pointer}
.alert{margin-top:12px;padding:10px 12px;border-radius:11px;font-size:13px;display:none}
.alert.err{display:block;background:rgba(239,68,68,.14);border:1px solid rgba(239,68,68,.35);color:#fecaca}
.alert.info{display:block;background:rgba(245,158,11,.13);border:1px solid rgba(245,158,11,.35);color:#fde68a}
.status-box{display:none}
.status-box.show{display:block}
.live-badge{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;font-size:12px;background:rgba(16,185,129,.14);color:#6ee7b7;border:1px solid rgba(16,185,129,.3)}
.state-hero{margin-top:12px;padding:14px;border-radius:14px;background:var(--card2);border:1px solid var(--line)}
.state-title{font-size:17px;font-weight:700;margin:0}
.state-sub{font-size:13px;color:var(--sub);margin-top:5px}
.steps{margin-top:12px;border-top:1px solid var(--line);padding-top:10px;display:grid;gap:8px;font-size:12.5px}
.step{padding:8px 10px;border-radius:10px;background:rgba(255,255,255,.04);color:var(--sub);border:1px solid transparent}
.step.done{color:#d1fae5;background:rgba(16,185,129,.1);border-color:rgba(16,185,129,.25)}
.step.active{color:#fef3c7;background:rgba(245,158,11,.12);border-color:rgba(245,158,11,.3)}
.reply-box{margin-top:12px;padding:11px 12px;border-radius:12px;background:rgba(16,185,129,.11);border:1px solid rgba(16,185,129,.28);color:#d1fae5;font-size:14px;display:none}
.contact-card{display:none;margin-top:12px;padding:14px;border-radius:14px;background:rgba(16,185,129,.1);border:1px solid rgba(16,185,129,.35)}
.contact-lbl{font-size:12.5px;color:#a7f3d0;font-weight:600}
.contact-num{margin:8px 0 12px;padding:10px 12px;border-radius:10px;background:rgba(0,0,0,.28);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:23px;font-weight:800;letter-spacing:.06em;color:#ecfdf5;text-align:center;-webkit-user-select:text;user-select:text;-webkit-touch-callout:default}
.contact-acts{display:grid;grid-template-columns:2fr 1fr;gap:8px}
.btn-call{display:flex;align-items:center;justify-content:center;gap:6px;border-radius:12px;padding:13px 12px;font-size:15.5px;font-weight:700;text-decoration:none;background:linear-gradient(135deg,#10b981,#059669);color:#052e16;box-shadow:0 6px 18px rgba(16,185,129,.28)}
.btn-copy{appearance:none;border:1px solid rgba(16,185,129,.4);border-radius:12px;padding:13px 8px;background:rgba(16,185,129,.14);color:#d1fae5;font-size:13.5px;font-weight:600;cursor:pointer}
.foot{margin-top:18px;text-align:center;font-size:11.5px;color:#6b7280}
</style>
</head>
<body>
<div class="wrap">
  <section class="hero">
    <div class="starring"></div>
    <div class="top-row">
      <span class="brand-tag">隐号挪车 · MaskMove</span>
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
        <div class="loc-title">附带现场定位（推荐）</div>
        <div class="loc-desc" id="locDesc">${escapeHtml(locDescText)}</div>
      </div>
      <label class="switch" aria-label="附带现场定位">
        <input type="checkbox" id="locToggle" checked>
        <span class="slider"></span>
      </label>
    </div>

    <div id="alertBox" class="alert"></div>

    <button type="button" id="submitBtn" class="btn-main">🔔 一键通知车主挪车</button>
    <div class="btn-tip">免注册 · 零广告 · 点击立即响铃（${settings.urgeAfterSeconds} 秒未接可语音电话叫醒）</div>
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
      <div class="steps" id="stepBox">
        <div class="step done" id="st1"></div>
        <div class="step" id="st2"></div>
        <div class="step" id="st3"></div>
      </div>
      <div class="reply-box" id="replyBox"></div>
    </div>
    <button type="button" id="urgeBtn" class="btn-main" style="display:none"></button>
    <div id="contactCard" class="contact-card">
      <div class="contact-lbl" id="contactLbl">📞 车主已提供联系电话（可长按选中或一键呼叫）</div>
      <div class="contact-num" id="contactNum"></div>
      <div class="contact-acts">
        <a id="fallbackTelBtn" class="btn-call" href="#">📞 一键呼叫</a>
        <button type="button" id="copyPhoneBtn" class="btn-copy">📋 复制号码</button>
      </div>
    </div>
    <div id="urgeHint" class="alert"></div>
    <button type="button" id="backFormBtn" class="btn-ghost">返回重新留言</button>
  </section>

  <div class="foot">隐号挪车 · MaskMove · 不留明文号，安全扫码挪车</div>
</div>

<script>(function(){
var PT=${safePlateTokenJson};
var NO_LOC_DELAY = ${Number(settings.noLocDelaySeconds) || 0};
var URGE_AFTER_SEC = ${Number(settings.urgeAfterSeconds) || 30};
var FALLBACK_AFTER_URGE_SEC = ${Number(settings.fallbackAfterUrgeSeconds) || 60};
var FALLBACK_ENABLED = ${fallbackEnabled ? 'true' : 'false'};
var dt=${safeDelayTicketJson},ps=Date.now(),sc='blocked',dTm=null,pTm=null,uTk=null,cid='',cur=null,uBsy=false,up='',fbVer=0,shownPhone='',fbF=false,fbErr=false,cGeo=null,gSt='idle',gPr=null,sentGeo=false,sk='mm_req_'+PT,IDLE='🔔 一键通知车主挪车';
var $=function(i){return document.getElementById(i)};
var pills=document.querySelectorAll('#scenarioGroup .pill'),ni=$('noteInput'),pi=$('phoneInput'),lt=$('locToggle'),ld=$('locDesc'),sb=$('submitBtn'),cdb=$('cancelDelayBtn'),ab=$('alertBox'),fc=$('formCard'),stc=$('statusCard'),stt=$('stateTitle'),sts=$('stateSub'),sbx=$('stepBox'),s1=$('st1'),s2=$('st2'),s3=$('st3'),rb=$('replyBox'),pb=$('pollBadge'),ub=$('urgeBtn'),cc=$('contactCard'),cLbl=$('contactLbl'),cNum=$('contactNum'),ftb=$('fallbackTelBtn'),cpb=$('copyPhoneBtn'),uh=$('urgeHint'),bfb=$('backFormBtn');
function showCC(phone,lbl){
cc.style.display='block';
if(shownPhone!==phone){
shownPhone=phone;
var dial=String(phone).replace(/[^\\d+*#]/g,'');
cNum.textContent=phone;
ftb.setAttribute('href','tel:'+dial);
cpb.textContent='📋 复制号码';
}
if(cLbl.textContent!==lbl)cLbl.textContent=lbl;
}
function hideCC(){
cc.style.display='none';
if(shownPhone){shownPhone='';cNum.textContent='';ftb.setAttribute('href','#')}
}
cpb.addEventListener('click',function(){
if(!shownPhone)return;
function ok(){cpb.textContent='✅ 已复制';setTimeout(function(){if(shownPhone)cpb.textContent='📋 复制号码'},1800)}
function fbCopy(){
try{
var ta=document.createElement('textarea');ta.value=shownPhone;ta.setAttribute('readonly','');
ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();
ta.setSelectionRange(0,ta.value.length);document.execCommand('copy');document.body.removeChild(ta);ok();
}catch(e){}
}
if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(shownPhone).then(ok,fbCopy)}else{fbCopy()}
});
function setLocTip(t,c){if(ld){ld.className='loc-desc'+(c?' '+c:'');ld.textContent=t}}
async function uploadLateGeo(id,g){
if(!id||!g||sentGeo)return;sentGeo=true;
try{
var r=await fetch('/api/location',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:id,plateToken:PT,lat:g.lat,lng:g.lng,accuracy:g.accuracy})});
var d=await r.json();
if(r.ok&&d&&d.ok){setAl(uh,'📍 已补充发送现场定位至车主（百度/高德地图可用）','info');if(cur)renderSt(cur);return}
sentGeo=false;
}catch(e){sentGeo=false}
}
function acquireGeo(force){
if(cGeo&&!force)return Promise.resolve(cGeo);
if(gPr)return gPr;
if(!navigator.geolocation){gSt='error';setLocTip('当前浏览器不支持定位，将直接通知车主','loc-warn');return Promise.resolve(null)}
gSt='loading';setLocTip('📍 正在获取现场定位，如弹出权限请点“允许”...','');
gPr=new Promise(function(resolve){
var done=false;
function onOk(p){
if(done)return;done=true;
var g={lat:p.coords.latitude,lng:p.coords.longitude,accuracy:p.coords.accuracy};
cGeo=g;gSt='ready';gPr=null;
setLocTip('✅ 已获取现场定位（精度 ±'+Math.round(g.accuracy||0)+'m），发送即附带地图','loc-ok');
if(cid&&!sentGeo)uploadLateGeo(cid,g);
resolve(g);
}
function onFinalErr(){
if(done)return;done=true;
gSt='error';gPr=null;
setLocTip('⚠️ 暂未获取到定位信号（地库属正常，仍可 0 秒直发）','loc-warn');
resolve(null);
}
function onPrimaryErr(err){
if(done)return;
if(err&&err.code===1){done=true;gSt='denied';gPr=null;setLocTip('⚠️ 浏览器未授权定位（仍可 0 秒直接呼叫车主）','loc-warn');resolve(null);return}
navigator.geolocation.getCurrentPosition(onOk,onFinalErr,{enableHighAccuracy:false,timeout:4000,maximumAge:120000});
}
navigator.geolocation.getCurrentPosition(onOk,onPrimaryErr,{enableHighAccuracy:true,timeout:10000,maximumAge:60000});
});
return gPr;
}
lt.addEventListener('change',function(){if(lt.checked){acquireGeo(true)}else{setLocTip('已关闭定位，将直接发送通知','')}});
function p2(n){return n<10?'0'+n:''+n}
function fClk(ms){var d=new Date(ms||Date.now());return p2(d.getHours())+':'+p2(d.getMinutes())+':'+p2(d.getSeconds())}
function setSt(el,c,t){el.className='step'+(c?' '+c:'');el.textContent=t}
function setAl(el,msg,k){if(!msg){el.className='alert';el.textContent='';return}el.className='alert '+(k||'err');el.textContent=msg}
function rSb(){sb.disabled=false;sb.textContent=IDLE}
for(var i=0;i<pills.length;i++){pills[i].addEventListener('click',function(){for(var j=0;j<pills.length;j++)pills[j].classList.remove('active');this.classList.add('active');sc=this.getAttribute('data-code')||'blocked'})}
function clrCd(){if(dTm){clearInterval(dTm);dTm=null}cdb.style.display='none';rSb()}
cdb.addEventListener('click',function(){clrCd();setAl(ab,'已取消发送','info')});
function startCd(w,m){clrCd();var l=w;sb.disabled=true;cdb.style.display='block';setAl(ab,m||('未附带定位，倒计时 '+l+' 秒后自动发送...'),'info');sb.textContent='⏳ '+l+' 秒后自动发送...';dTm=setInterval(function(){l-=1;if(l<=0){clrCd();sendReq(null)}else{sb.disabled=true;sb.textContent='⏳ '+l+' 秒后自动发送...'}},1000)}
async function sendReq(geo){
sb.disabled=true;sb.textContent='正在呼叫车主...';setAl(ab,'','');sentGeo=Boolean(geo);
try{
var pl={plateToken:PT,scenario:sc,note:ni.value.trim(),requesterPhone:pi.value.trim(),delayTicket:dt};
if(geo){pl.lat=geo.lat;pl.lng=geo.lng;pl.accuracy=geo.accuracy}
var res=await fetch('/api/notify',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(pl)});
var data=await res.json();
if(res.status===425&&data&&data.code==='NO_LOC_DELAY_REQUIRED'){if(data.delayTicket){dt=data.delayTicket;ps=Date.now()}startCd(data.waitSeconds||NO_LOC_DELAY,data.message);return}
if(!res.ok||!data.ok){sentGeo=false;rSb();setAl(ab,(data&&data.message)||'发送失败，请稍后重试','err');return}
if(data.nextDelayTicket){dt=data.nextDelayTicket;ps=Date.now()}
rSb();try{sessionStorage.setItem(sk,data.requestId)}catch(e){}
enterSt(data.requestId);
if(!sentGeo&&lt.checked&&cGeo)uploadLateGeo(data.requestId,cGeo);
}catch(e){sentGeo=false;rSb();setAl(ab,'网络连接异常，请检查信号后重试','err')}
}
sb.addEventListener('click',async function(){
setAl(ab,'','');var ph=pi.value.trim();
if(ph&&!/^[0-9+\\-\\s]{6,20}$/.test(ph)){setAl(ab,'回拨电话格式不正确，请填写有效手机号或留空','err');return}
if(lt.checked){
if(cGeo){await sendReq(cGeo);return}
if(gSt!=='denied'){
sb.disabled=true;sb.textContent='📍 正在获取定位（请点允许）...';
var geo=await Promise.race([acquireGeo(false),new Promise(function(r){setTimeout(function(){r(null)},4500)})]);
if(geo){await sendReq(geo);return}
}
}
var rem=Math.max(0,NO_LOC_DELAY-Math.floor((Date.now()-ps)/1000));
if(rem>0){startCd(rem,(lt.checked?'地库信号弱或未开启定位权限，将在 ':'未开启定位，倒计时 ')+rem+' 秒后自动发送')}else{await sendReq(null)}
});
async function fetchFb(){
if(!cid||fbF||up)return;fbF=true;fbErr=false;
try{
var res=await fetch('/api/fallback-contact',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:cid,plateToken:PT})});
var data=await res.json();
if(res.ok&&data&&data.ok&&data.contactPhone){up=data.contactPhone;fbVer=cur?cur.updatedAt:0;fbErr=false;updUrge();return}
fbErr=true;ub.style.display='block';ub.disabled=false;ub.textContent='☎️ 点击获取车主应急联系电话';
if(data&&data.message)setAl(uh,data.message,res.status===425?'info':'err');
}catch(e){fbErr=true;ub.style.display='block';ub.disabled=false;ub.textContent='☎️ 点击获取车主应急联系电话';setAl(uh,'网络异常，请点击按钮重试获取应急电话','err')}finally{fbF=false}
}
function updUrge(){
if(cur&&cur.status==='claimed'&&cur.contactShared){
sbx.style.display='none';
if(up&&fbVer&&cur.updatedAt!==fbVer){up='';fbVer=0}
if(up){ub.style.display='none';showCC(up,'📞 车主已提供联系电话（可长按选中或一键呼叫）');setAl(uh,'车主已接单并主动向您开放直拨电话，如情况紧急可直接联系','info')}
else if(fbErr){hideCC();ub.style.display='block';ub.disabled=false;ub.textContent='☎️ 点击获取车主联系电话'}
else if(!fbF){ub.style.display='none';hideCC();fetchFb()}
return;
}
if(!cur||cur.status!=='pending'){sbx.style.display='none';ub.style.display='none';hideCC();up='';fbVer=0;fbErr=false;setAl(uh,'','');if(uTk){clearInterval(uTk);uTk=null}return}
sbx.style.display='grid';
setSt(s1,'done','✅ 第 1 步：已于 '+fClk(cur.createdAt)+' 推送车主随身设备（通常 30 秒内接单）');
var hasFb=Boolean(cur.fallbackUnlockAt)||FALLBACK_ENABLED;
if(cur.urgedAt){
setSt(s2,'done','✅ 第 2 步：已发起系统语音电话 / 强提醒直呼车主手机');
if(up){setSt(s3,'done','✅ 第 3 步：已解锁车主应急直拨电话，可长按选中或一键呼叫');ub.style.display='none';showCC(up,'📞 已解锁车主应急电话（可长按选中或一键呼叫）');setAl(uh,'电话叫醒超时未接单，已为您解锁车主应急直拨电话','info');return}
hideCC();
if(cur.fallbackUnlockAt){
var fbL=Math.max(0,Math.ceil((cur.fallbackUnlockAt-Date.now())/1000));
if(fbL>0){setSt(s3,'active','⏳ 第 3 步：电话呼叫等待中，'+fbL+' 秒无回执自动显示车主手机号');ub.style.display='none';var m=Math.floor(fbL/60),s=fbL%60;setAl(uh,'✅ 已发起语音电话直呼 · 若 '+(m>0?m+'分':'')+(s<10&&m>0?'0':'')+s+'秒内仍无反馈，将自动解锁直拨手机号','info')}
else if(fbErr){setSt(s3,'active','👉 第 3 步：已满等待时限，请点击下方按钮获取直拨电话');ub.style.display='block';ub.disabled=false;ub.textContent='☎️ 点击获取车主应急联系电话'}
else if(!fbF){setSt(s3,'active','⏳ 第 3 步：正在解锁车主直拨手机号...');ub.style.display='none';fetchFb()}
return;
}
setSt(s3,'active','📡 第 3 步：持续强提醒呼叫中，车主接单后本页将变绿提示');ub.style.display='none';setAl(uh,'✅ 已为您发起语音电话/强提醒直呼，请稍候车主赶来','info');return;
}
hideCC();
setSt(s3,'',hasFb?('🔒 第 3 步：电话叫醒后 '+FALLBACK_AFTER_URGE_SEC+' 秒仍无回执 → 自动解锁车主直拨电话'):'📡 第 3 步：车主或家人接单后，本页将第一时间变绿显示预计到场时间');
var rem=Math.max(0,URGE_AFTER_SEC-Math.floor((Date.now()-cur.createdAt)/1000));
ub.style.display='block';
if(rem>0){setSt(s2,'active','⏳ 第 2 步：若 '+rem+' 秒内未接单 → 解锁【免费语音电话】直呼车主');ub.disabled=true;ub.textContent='⏳ 等待车主接单（'+rem+' 秒后可语音电话叫醒）'}
else if(!uBsy){setSt(s2,'active','👉 第 2 步：已满 '+URGE_AFTER_SEC+' 秒未接单 → 请点击下方按钮语音电话叫醒');ub.disabled=false;ub.textContent='📞 车主可能没看微信 · 点此免费语音电话叫醒他'}
}
ub.addEventListener('click',async function(){
if(!cid||uBsy)return;
if(cur&&(cur.urgedAt||(cur.status==='claimed'&&cur.contactShared))&&!up){fbErr=false;await fetchFb();return}
uBsy=true;ub.disabled=true;ub.textContent='正在发起语音电话直呼...';setAl(uh,'','');
try{
var res=await fetch('/api/urge',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:cid,plateToken:PT})});
var data=await res.json();
if(!res.ok||!data.ok){setAl(uh,(data&&data.message)||'加急失败，请稍后重试',res.status===425?'info':'err')}else if(data.request){renderSt(data.request)}
}catch(e){setAl(uh,'网络异常，请检查信号后重试','err')}finally{uBsy=false;updUrge()}
});
function renderSt(item){
cur=item;rb.style.display='none';
if(item.status==='pending'){stt.textContent='✅ 已推送强提醒，等待车主确认...';sts.textContent='事由：'+item.scenarioLabel+' · '+(sentGeo?'📍已带现场定位':'⏳暂未附带定位')+' · 每 3 秒同步';pb.textContent='● 实时同步中'}
else if(item.status==='claimed'){var who=item.claimedBy||'车主';stt.textContent='🚗 '+who+'已接单'+(item.eta?(' · 预计 '+item.eta):'');sts.textContent='车主已知晓并正在赶往车辆旁，请稍候片刻';if(item.ownerReply){rb.style.display='block';rb.textContent='💬 '+who+'回复：“'+item.ownerReply+'”'}}
else if(item.status==='completed'){stt.textContent='🎉 车主已处理完成';sts.textContent='感谢您的理解与配合，祝您一路顺风！';pb.textContent='✓ 已完成';if(item.ownerReply){rb.style.display='block';rb.textContent='💬 留言：“'+item.ownerReply+'”'}if(pTm){clearInterval(pTm);pTm=null}}
else if(item.status==='wrong_car'){stt.textContent='⚠️ 车主反馈可能认错车辆';sts.textContent='请核对前挡风玻璃车牌信息或确认周边停放车辆。';pb.textContent='已结束';if(pTm){clearInterval(pTm);pTm=null}}
updUrge();
}
async function pollOnce(id){try{var r=await fetch('/api/status/'+encodeURIComponent(id));if(!r.ok)return;var d=await r.json();if(d&&d.ok&&d.request)renderSt(d.request)}catch(e){}}
function enterSt(id){cid=id;fbErr=false;fc.style.display='none';stc.classList.add('show');if(pTm)clearInterval(pTm);if(uTk)clearInterval(uTk);pollOnce(id);pTm=setInterval(function(){pollOnce(id)},3000);uTk=setInterval(updUrge,1000)}
bfb.addEventListener('click',function(){if(pTm){clearInterval(pTm);pTm=null}if(uTk){clearInterval(uTk);uTk=null}cid='';cur=null;up='';fbVer=0;fbF=false;fbErr=false;sentGeo=false;ub.style.display='none';hideCC();setAl(uh,'','');try{sessionStorage.removeItem(sk)}catch(e){}stc.classList.remove('show');fc.style.display='block'});
try{var sId=sessionStorage.getItem(sk);if(sId){enterSt(sId)}else if(lt.checked){acquireGeo(false)}}catch(e){if(lt.checked)acquireGeo(false)}
})();</script>
</body>
</html>`;
}
