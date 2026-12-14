import { isAllowedGithubRepoUrl, toPublicEvolutionBoard } from '../feedback';
import { escapeHtml } from '../security';
import type {
  EvolutionPlanStatus,
  FeedbackCategory,
  PublicEvolutionBoard,
  PublicEvolutionPlanItem,
} from '../types';

const GITHUB_REPO_URL = 'https://github.com/litianc/parking-plate-miniapp';

export interface EvolutionBootstrapPayload extends PublicEvolutionBoard {
  ok: true;
}

const DISABLED_EVOLUTION_BOOTSTRAP: EvolutionBootstrapPayload = {
  ok: true,
  enabled: false,
  pendingCount: 0,
  lastTriagedAt: null,
  formTicket: null,
  items: [],
};

const INLINE_JSON_ESCAPE_MAP: Record<string, string> = {
  '<': '\\u003c',
  '>': '\\u003e',
  '&': '\\u0026',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

/**
 * Serializes JSON for safe inline embedding inside `<script type="application/json">`,
 * preventing `</script>` tag breakout and unsafe JS line terminators.
 */
export function serializeInlineJson(value: unknown): string {
  const json = JSON.stringify(value) ?? 'null';
  return json.replace(/[<>&\u2028\u2029]/g, (ch) => INLINE_JSON_ESCAPE_MAP[ch] ?? ch);
}

function sanitizeEvolutionBootstrap(input?: EvolutionBootstrapPayload): EvolutionBootstrapPayload {
  if (!input) {
    return DISABLED_EVOLUTION_BOOTSTRAP;
  }
  const safeBoard = toPublicEvolutionBoard(
    {
      lastTriagedAt: input.lastTriagedAt,
      items: Array.isArray(input.items) ? input.items : [],
    },
    {
      enabled: Boolean(input.enabled),
      pendingCount:
        typeof input.pendingCount === 'number' && Number.isFinite(input.pendingCount)
          ? Math.max(0, Math.floor(input.pendingCount))
          : 0,
      formTicket: typeof input.formTicket === 'string' ? input.formTicket : null,
    },
  );
  return {
    ok: true,
    ...safeBoard,
  };
}

const STATUS_META_MAP: Record<EvolutionPlanStatus, { label: string; cls: string }> = {
  planned: { label: '已立项', cls: 'evo-st-planned' },
  in_progress: { label: '开发中', cls: 'evo-st-in_progress' },
  shipped: { label: '已上线', cls: 'evo-st-shipped' },
  declined: { label: '已归档', cls: 'evo-st-declined' },
};

const CATEGORY_META_MAP: Record<FeedbackCategory, string> = {
  bug: '问题反馈',
  ux: '体验优化',
  feature: '功能建议',
  copy: '文案纠错',
};

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function formatBeijingDateTime(ms: number | null | undefined): string {
  if (!ms || typeof ms !== 'number' || !Number.isFinite(ms)) {
    return '暂无分拣记录';
  }
  const d = new Date(ms + 8 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} (CST)`;
}

function renderSafeRepoLinkMarkup(label: string, url: string | undefined): string {
  if (!isAllowedGithubRepoUrl(url)) {
    return `<span>${escapeHtml(label)}</span>`;
  }
  return `<a class="evo-card-link" href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(label)} ↗</a>`;
}

function renderServerPlanCards(items: PublicEvolutionPlanItem[], maxCards: number): string {
  const slice = items.slice(0, maxCards);
  if (slice.length === 0) {
    return '<div class="evo-empty">暂无已公开的进化计划，欢迎提交第一条建议；每晚 22:00 将自动分拣去重并创建 GitHub Issue。</div>';
  }

  return slice
    .map((p) => {
      const stMeta = STATUS_META_MAP[p.status] ?? STATUS_META_MAP.planned;
      const catLabel = CATEGORY_META_MAP[p.category] ?? '建议';
      const tierLabel = p.tier === 'auto' ? '轻量迭代' : '人工复核';
      const tierCls = p.tier === 'auto' ? 'evo-tier-auto' : 'evo-tier-human';
      const mergedCount =
        typeof p.mergedCount === 'number' && Number.isFinite(p.mergedCount) ? p.mergedCount : 1;
      const issueHtml = p.issueNumber ? renderSafeRepoLinkMarkup(`Issue #${p.issueNumber}`, p.issueUrl) : '';
      const prHtml = p.prNumber ? renderSafeRepoLinkMarkup(`PR #${p.prNumber}`, p.prUrl) : '';
      const tsText = formatBeijingDateTime(p.shippedAt ?? p.updatedAt ?? p.createdAt);

      return `<article class="evo-card">
        <div class="evo-card-badges">
          <span class="evo-badge ${escapeHtml(stMeta.cls)}">${escapeHtml(stMeta.label)}</span>
          <span class="evo-badge evo-cat">${escapeHtml(catLabel)}</span>
          <span class="evo-badge ${tierCls}">${tierLabel}</span>
        </div>
        <h4 class="evo-card-title">${escapeHtml(p.publicTitle || '')}</h4>
        <p class="evo-card-summary">${escapeHtml(p.publicSummary || '')}</p>
        <div class="evo-card-meta">
          <span>合并 ${escapeHtml(String(mergedCount))} 条反馈</span>
          ${issueHtml}
          ${prHtml}
          <span>${escapeHtml(tsText)}</span>
        </div>
      </article>`;
    })
    .join('\n');
}

export const EVOLUTION_WIDGET_CSS = `
.evo-summary{
  display:grid;grid-template-columns:repeat(5,1fr);gap:10px;margin-bottom:18px;
}
@media(max-width:860px){.evo-summary{grid-template-columns:repeat(2,1fr)}}
@media(max-width:480px){.evo-summary{grid-template-columns:1fr}}
.evo-summary.evo-summary-compact{
  grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:14px;
}
@media(max-width:560px){.evo-summary.evo-summary-compact{grid-template-columns:repeat(2,1fr)}}
.evo-stat{
  background:#fff;border:1px solid var(--ice-bd);border-radius:14px;padding:12px 14px;
  box-shadow:0 4px 12px rgba(15,76,129,.04);
}
.evo-summary-compact .evo-stat{padding:10px 12px}
.evo-stat-val{font-size:20px;font-weight:800;color:var(--ocean-deep);line-height:1.25}
.evo-stat-val.evo-stat-sm{font-size:13.5px;font-weight:700;padding-top:4px}
.evo-stat-lbl{font-size:12px;color:var(--muted);margin-top:3px;font-weight:600}
.evo-notice{
  display:none;margin-bottom:16px;padding:12px 15px;border-radius:12px;font-size:13.5px;
  background:#fffbeb;border:1px solid #fcd34d;color:#92400e;
}
.evo-notice.show{display:block}
.evo-toolbar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:16px}
.evo-toolbar .evo-filters{margin-bottom:0}
.evo-filters{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}
.evo-refresh-btn{
  appearance:none;border:1px solid var(--ice-bd);background:#fff;color:var(--ocean-deep);
  padding:7px 13px;border-radius:999px;font-size:12.5px;font-weight:700;cursor:pointer;
}
.evo-refresh-btn:hover{background:var(--ice)}
.evo-refresh-btn:disabled{opacity:.6;cursor:wait}
.evo-tab{
  appearance:none;border:1px solid var(--ice-bd);background:#fff;color:var(--slate);
  padding:7px 14px;border-radius:999px;font-size:13px;font-weight:600;cursor:pointer;
}
.evo-tab.active{
  border-color:var(--ocean);background:var(--ocean);color:#fff;
  box-shadow:0 6px 16px rgba(24,116,205,.18);
}
.evo-grid{display:grid;grid-template-columns:1.25fr .9fr;gap:22px;align-items:start}
@media(max-width:920px){.evo-grid{grid-template-columns:1fr}}
.evo-grid-form-first{
  display:grid;grid-template-columns:minmax(340px,430px) minmax(0,1fr);gap:24px;align-items:start;
}
@media(max-width:920px){.evo-grid-form-first{grid-template-columns:1fr}}
.evo-board-col{min-width:0}
.evo-board-head{
  display:flex;align-items:baseline;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px;
}
.evo-board-title{margin:0;font-size:18px;font-weight:800;line-height:1.3;color:var(--ink)}
.evo-board-sync{font-size:12.5px;color:var(--muted);font-weight:600}
.evo-cards{display:grid;gap:12px}
.evo-card{
  background:#fff;border:1px solid var(--ice-bd);border-radius:16px;padding:16px 18px;
  box-shadow:0 6px 18px rgba(15,76,129,.05);
}
.evo-card-badges{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:8px}
.evo-badge{
  display:inline-flex;align-items:center;padding:2px 9px;border-radius:999px;
  font-size:11.5px;font-weight:700;border:1px solid transparent;
}
.evo-st-planned{background:#e0f2fe;color:#0369a1;border-color:#bae6fd}
.evo-st-in_progress{background:#fef3c7;color:#b45309;border-color:#fde68a}
.evo-st-shipped{background:#d1fae5;color:#047857;border-color:#a7f3d0}
.evo-st-declined{background:#f1f5f9;color:#475569;border-color:#cbd5e1}
.evo-cat{background:var(--ice);color:var(--ocean-deep);border-color:var(--ice-bd)}
.evo-tier-auto{background:#ecfdf5;color:#065f46;border-color:#a7f3d0}
.evo-tier-human{background:#fff7ed;color:#9a3412;border-color:#fed7aa}
.evo-card-title{margin:0;font-size:15.5px;font-weight:800;color:var(--ink)}
.evo-card-summary{margin:6px 0 0;font-size:13.5px;color:var(--slate);line-height:1.55}
.evo-card-meta{
  display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:11px;
  font-size:12px;color:var(--muted);
}
.evo-card-link{
  display:inline-flex;align-items:center;gap:3px;padding:2px 8px;border-radius:6px;
  background:var(--ice-bg);border:1px solid var(--ice-bd);color:var(--ocean-deep);font-weight:600;
}
.evo-empty{
  padding:28px 18px;border-radius:16px;text-align:center;color:var(--muted);font-size:13.5px;
  background:#fff;border:1px dashed var(--ice-bd);
}
.evo-more-wrap{margin-top:14px;display:flex;justify-content:flex-start}
.evo-form-card{
  background:#fff;border:1px solid var(--ice-bd);border-radius:18px;padding:18px 20px;
  box-shadow:0 10px 26px rgba(15,76,129,.07);position:relative;
}
.evo-form-primary{
  border:1.5px solid #93c5fd;
  box-shadow:0 12px 30px rgba(24,116,205,.11);
}
@media(min-width:921px){.evo-form-primary{position:sticky;top:76px}}
.evo-form-head{
  display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;
}
.evo-form-title{margin:0;font-size:18px;font-weight:800;line-height:1.3;color:var(--ink)}
.evo-form-card>.evo-form-title{margin-bottom:6px}
.evo-form-pill{
  display:inline-flex;align-items:center;padding:2px 9px;border-radius:999px;
  font-size:11.5px;font-weight:700;background:var(--ice);color:var(--ocean-deep);border:1px solid var(--ice-bd);
}
.evo-form-card h3{margin:0 0 6px;font-size:17px;color:var(--ink)}
.evo-form-sub{margin:0 0 12px;font-size:13px;color:var(--muted);line-height:1.5}
.evo-field{margin-bottom:10px}
.evo-field label{display:block;font-size:12.5px;font-weight:700;color:var(--slate);margin-bottom:4px}
.evo-field-row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
@media(max-width:520px){.evo-field-row{grid-template-columns:1fr}}
.evo-input,.evo-select,.evo-textarea{
  width:100%;padding:8px 11px;border-radius:10px;border:1px solid #cbd5e1;background:#f8fafc;
  color:var(--ink);font:inherit;font-size:13.5px;transition:border-color .15s,background .15s;
}
.evo-input:focus,.evo-select:focus,.evo-textarea:focus{
  outline:none;border-color:var(--ocean);background:#fff;box-shadow:0 0 0 3px rgba(24,116,205,.12);
}
.evo-textarea{resize:vertical;min-height:84px}
.evo-hp{
  position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;
}
.evo-privacy-tip{
  padding:8px 11px;border-radius:10px;font-size:12px;color:var(--ocean-deep);
  background:var(--ice-bg);border:1px solid var(--ice-bd);margin-bottom:12px;line-height:1.45;
}
.evo-submit-btn{
  width:100%;appearance:none;border:0;border-radius:11px;padding:12px 16px;cursor:pointer;
  background:linear-gradient(135deg,var(--ocean),var(--ocean-deep));color:#fff;
  font-size:14.5px;font-weight:700;box-shadow:0 8px 20px rgba(24,116,205,.22);
}
.evo-submit-btn:hover:not(:disabled){filter:brightness(1.06)}
.evo-submit-btn:disabled{opacity:.65;cursor:not-allowed}
.evo-form-status{
  margin-top:10px;padding:9px 12px;border-radius:10px;font-size:13px;display:none;
}
.evo-form-status.show{display:block}
.evo-form-status.ok{background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46}
.evo-form-status.err{background:#fef2f2;border:1px solid #fecaca;color:#991b1b}
.evo-receipts{margin-top:14px;display:none}
.evo-receipts.show{display:block}
.evo-receipt-head{font-size:12.5px;font-weight:700;color:var(--slate);margin-bottom:8px}
.evo-receipt-list{display:grid;gap:8px}
.evo-receipt-item{
  padding:10px 12px;border-radius:10px;background:#f0fdf4;border:1px solid #bbf7d0;
  font-size:12.5px;color:#166534;
}
.evo-receipt-id{
  font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:700;color:#14532d;
}
`;

export function renderEvolutionBoardMarkup(options: {
  mode: 'landing' | 'page';
  bootstrap?: EvolutionBootstrapPayload;
}): string {
  const isPage = options.mode === 'page';
  const hasBootstrap = Boolean(options.bootstrap);
  const safeBootstrap = options.bootstrap ? sanitizeEvolutionBootstrap(options.bootstrap) : undefined;

  let plannedCount = 0;
  let inProgressCount = 0;
  let shippedCount = 0;
  if (safeBootstrap) {
    for (const item of safeBootstrap.items) {
      if (item.status === 'planned') plannedCount += 1;
      else if (item.status === 'in_progress') inProgressCount += 1;
      else if (item.status === 'shipped') shippedCount += 1;
    }
  }

  const pendingText = safeBootstrap ? String(safeBootstrap.pendingCount) : '-';
  const plannedText = safeBootstrap ? String(plannedCount) : '-';
  const inProgressText = safeBootstrap ? String(inProgressCount) : '-';
  const shippedText = safeBootstrap ? String(shippedCount) : '-';
  const lastTriagedText = safeBootstrap
    ? escapeHtml(formatBeijingDateTime(safeBootstrap.lastTriagedAt))
    : '暂无分拣记录';
  const noticeClass =
    hasBootstrap && safeBootstrap && !safeBootstrap.enabled ? 'evo-notice show' : 'evo-notice';
  const submitDisabledAttr = hasBootstrap && safeBootstrap && !safeBootstrap.enabled ? ' disabled' : '';
  const initialCardsHtml = safeBootstrap
    ? renderServerPlanCards(safeBootstrap.items, isPage ? 100 : 6)
    : '<div class="evo-empty">正在加载已审核的公开进化记录…</div>';

  const filterTabsHtml = isPage
    ? `<div class="evo-toolbar">
      <div class="evo-filters" id="evoFilterTabs" role="tablist" aria-label="进化状态筛选">
        <button type="button" class="evo-tab active" data-status="all">全部</button>
        <button type="button" class="evo-tab" data-status="planned">已立项</button>
        <button type="button" class="evo-tab" data-status="in_progress">开发中</button>
        <button type="button" class="evo-tab" data-status="shipped">已上线</button>
        <button type="button" class="evo-tab" data-status="declined">已归档</button>
      </div>
      <button type="button" class="evo-refresh-btn" id="evoRefreshBtn">↻ 刷新看板</button>
    </div>`
    : '';

  const moreLinkHtml = isPage
    ? ''
    : `<div class="evo-more-wrap">
        <a class="btn-secondary" href="/evolution" id="evoViewAllLink">查看全部进化记录与说明 →</a>
      </div>`;

  const formTitleTag = isPage
    ? `<div class="evo-form-head">
          <h2 class="evo-form-title" id="evoFormHeading">提交问题或建议</h2>
          <span class="evo-form-pill">匿名免登录</span>
        </div>`
    : `<h3 class="evo-form-title" id="evoFormHeading">提交问题或建议</h3>`;

  const formWrapTag = isPage ? 'section' : 'aside';
  const formWrapClass = isPage ? 'evo-form-card evo-form-primary' : 'evo-form-card';

  const formCardHtml = `<${formWrapTag} class="${formWrapClass}" id="submit-feedback" aria-labelledby="evoFormHeading">
        ${formTitleTag}
        <p class="evo-form-sub">
          提交即返本地回执，原文不公开；每晚 22:00 统一分拣建 Issue。
        </p>
        <form id="evoFeedbackForm" novalidate>
          <div class="evo-field-row">
            <div class="evo-field">
              <label for="evoCategory">反馈类型</label>
              <select class="evo-select" id="evoCategory" name="category" required>
                <option value="feature">功能建议</option>
                <option value="ux">体验优化</option>
                <option value="bug">问题反馈</option>
                <option value="copy">文案纠错</option>
              </select>
            </div>
            <div class="evo-field">
              <label for="evoPageContext">关联模块</label>
              <select class="evo-select" id="evoPageContext" name="pageContext">
                <option value="landing">项目主页</option>
                <option value="demo">双端沙盒 Demo</option>
                <option value="scan_flow">扫码挪车流程</option>
                <option value="plate">实体打印码牌</option>
                <option value="other">其他</option>
              </select>
            </div>
          </div>

          <div class="evo-field">
            <label for="evoTitle">一句话标题（4~80 字）</label>
            <input class="evo-input" id="evoTitle" name="title" type="text" minlength="4" maxlength="80" required placeholder="例如：希望码牌打印页支持深色背景预览切换" />
          </div>

          <div class="evo-field">
            <label for="evoDetail">具体描述或复现场景（10~500 字）</label>
            <textarea class="evo-textarea" id="evoDetail" name="detail" minlength="10" maxlength="500" required placeholder="请描述使用设备、遇到的问题或期待的改进方式…"></textarea>
          </div>

          <div class="evo-field">
            <label for="evoNickname">称呼（选填，0~20 字）</label>
            <input class="evo-input" id="evoNickname" name="nickname" type="text" maxlength="20" placeholder="仅用于内部记录或致谢，绝不公开展示" />
          </div>

          <div class="evo-hp" aria-hidden="true">
            <label for="evoWebsiteTrap">Website</label>
            <input id="evoWebsiteTrap" name="website" type="text" tabindex="-1" autocomplete="off" />
          </div>

          <div class="evo-privacy-tip">
            🔒 隐私提醒：<strong>请勿填写手机号、真实车牌或个人隐私</strong>；提交前需停留至少 3 秒以防机器刷屏。
          </div>

          <button type="submit" class="evo-submit-btn" id="evoSubmitBtn"${submitDisabledAttr}>提交建议</button>
          <div class="evo-form-status" id="evoFormStatus" aria-live="polite"></div>
        </form>

        <div class="evo-receipts" id="evoReceiptHost">
          <div class="evo-receipt-head">我的本次会话回执（仅保存在当前浏览器）</div>
          <div class="evo-receipt-list" id="evoReceiptList"></div>
        </div>
      </${formWrapTag}>`;

  const disabledNoticeHtml = `<div class="${noticeClass}" id="evoDisabledNotice" role="status">
      当前环境尚未绑定独立反馈存储（<code>FEEDBACK_KV</code>），看板处于只读降级模式。您也可以前往
      <a href="${GITHUB_REPO_URL}/issues" target="_blank" rel="noopener">GitHub Issues ↗</a> 提交建议。
    </div>`;

  if (isPage) {
    return `
    ${disabledNoticeHtml}

    <div class="evo-grid-form-first">
      ${formCardHtml}

      <section class="evo-board-col" aria-labelledby="evoBoardHeading">
        <div class="evo-board-head">
          <h2 class="evo-board-title" id="evoBoardHeading">公开进化进度</h2>
          <div class="evo-board-sync">上次分拣：<span id="evoLastTriagedAt">${lastTriagedText}</span></div>
        </div>

        <div class="evo-summary evo-summary-compact" id="evoSummaryStrip">
          <div class="evo-stat">
            <div class="evo-stat-val" id="evoPendingCount">${pendingText}</div>
            <div class="evo-stat-lbl">待今晚分拣</div>
          </div>
          <div class="evo-stat">
            <div class="evo-stat-val" id="evoPlannedCount">${plannedText}</div>
            <div class="evo-stat-lbl">已立项</div>
          </div>
          <div class="evo-stat">
            <div class="evo-stat-val" id="evoInProgressCount">${inProgressText}</div>
            <div class="evo-stat-lbl">开发中</div>
          </div>
          <div class="evo-stat">
            <div class="evo-stat-val" id="evoShippedCount">${shippedText}</div>
            <div class="evo-stat-lbl">已上线</div>
          </div>
        </div>

        ${filterTabsHtml}

        <div class="evo-cards" id="evoPlanList">
          ${initialCardsHtml}
        </div>
      </section>
    </div>`;
  }

  return `
    <div class="evo-summary" id="evoSummaryStrip">
      <div class="evo-stat">
        <div class="evo-stat-val" id="evoPendingCount">${pendingText}</div>
        <div class="evo-stat-lbl">待今晚分拣</div>
      </div>
      <div class="evo-stat">
        <div class="evo-stat-val" id="evoPlannedCount">${plannedText}</div>
        <div class="evo-stat-lbl">已立项</div>
      </div>
      <div class="evo-stat">
        <div class="evo-stat-val" id="evoInProgressCount">${inProgressText}</div>
        <div class="evo-stat-lbl">开发中</div>
      </div>
      <div class="evo-stat">
        <div class="evo-stat-val" id="evoShippedCount">${shippedText}</div>
        <div class="evo-stat-lbl">已上线</div>
      </div>
      <div class="evo-stat">
        <div class="evo-stat-val evo-stat-sm" id="evoLastTriagedAt">${lastTriagedText}</div>
        <div class="evo-stat-lbl">上次自动分拣</div>
      </div>
    </div>

    ${disabledNoticeHtml}

    <div class="evo-grid">
      <div>
        <div class="evo-cards" id="evoPlanList">
          ${initialCardsHtml}
        </div>
        ${moreLinkHtml}
      </div>

      ${formCardHtml}
    </div>`;
}

export function renderEvolutionClientScript(options: { maxCards: number }): string {
  const maxCards = Math.max(1, Math.min(100, Math.round(options.maxCards)));
  const repoUrlPattern = '^https://github\\.com/litianc/parking-plate-miniapp/(issues|pull)/\\d+$';

  return `(function(){
  var MAX_CARDS = ${maxCards};
  var RECEIPT_STORAGE_KEY = 'mm_evo_receipts_v1';
  var REPO_URL_RE = new RegExp(${JSON.stringify(repoUrlPattern)});
  var STATUS_META = {
    planned: { label: '已立项', cls: 'evo-st-planned' },
    in_progress: { label: '开发中', cls: 'evo-st-in_progress' },
    shipped: { label: '已上线', cls: 'evo-st-shipped' },
    declined: { label: '已归档', cls: 'evo-st-declined' }
  };
  var CAT_META = {
    bug: '问题反馈',
    ux: '体验优化',
    feature: '功能建议',
    copy: '文案纠错'
  };

  var elPending = document.getElementById('evoPendingCount');
  var elPlanned = document.getElementById('evoPlannedCount');
  var elInProgress = document.getElementById('evoInProgressCount');
  var elShipped = document.getElementById('evoShippedCount');
  var elLastTriaged = document.getElementById('evoLastTriagedAt');
  var elDisabled = document.getElementById('evoDisabledNotice');
  var elPlanList = document.getElementById('evoPlanList');
  var elFilterTabs = document.getElementById('evoFilterTabs');
  var elRefreshBtn = document.getElementById('evoRefreshBtn');
  var elViewAll = document.getElementById('evoViewAllLink');
  var elForm = document.getElementById('evoFeedbackForm');
  var elSubmitBtn = document.getElementById('evoSubmitBtn');
  var elFormStatus = document.getElementById('evoFormStatus');
  var elReceiptHost = document.getElementById('evoReceiptHost');
  var elReceiptList = document.getElementById('evoReceiptList');

  if (!elPlanList) return;

  var boardState = {
    enabled: false,
    pendingCount: 0,
    lastTriagedAt: null,
    formTicket: null,
    items: []
  };
  var activeFilter = 'all';
  var hasHydrated = false;

  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function fmtBjDateTime(ms) {
    if (!ms || typeof ms !== 'number') return '暂无分拣记录';
    var d = new Date(ms + 8 * 3600 * 1000);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) +
      ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ' (CST)';
  }

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function setFormStatus(kind, msg) {
    if (!elFormStatus) return;
    if (!msg) {
      elFormStatus.className = 'evo-form-status';
      elFormStatus.textContent = '';
      return;
    }
    elFormStatus.className = 'evo-form-status show ' + (kind === 'ok' ? 'ok' : 'err');
    elFormStatus.textContent = msg;
  }

  function loadLocalReceipts() {
    try {
      var raw = sessionStorage.getItem(RECEIPT_STORAGE_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function saveLocalReceipt(receipt) {
    var list = loadLocalReceipts();
    list.unshift(receipt);
    if (list.length > 10) list = list.slice(0, 10);
    try {
      sessionStorage.setItem(RECEIPT_STORAGE_KEY, JSON.stringify(list));
    } catch (e) {
      // ignore storage errors
    }
    renderReceipts(list);
  }

  function renderReceipts(list) {
    if (!elReceiptHost || !elReceiptList) return;
    clearNode(elReceiptList);
    if (!list || list.length === 0) {
      elReceiptHost.classList.remove('show');
      return;
    }
    elReceiptHost.classList.add('show');
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (!item || typeof item.id !== 'string') continue;
      var box = document.createElement('div');
      box.className = 'evo-receipt-item';
      var line1 = document.createElement('div');
      line1.appendChild(document.createTextNode('✅ 已收到回执 '));
      var codeEl = document.createElement('span');
      codeEl.className = 'evo-receipt-id';
      codeEl.textContent = item.id;
      line1.appendChild(codeEl);
      line1.appendChild(document.createTextNode('（进入今晚 22:00 分拣队列）'));

      var line2 = document.createElement('div');
      var catName = CAT_META[item.category] || '建议';
      line2.textContent = '[' + catName + '] ' + (item.title || '') + ' · ' + fmtBjDateTime(item.createdAt);

      box.appendChild(line1);
      box.appendChild(line2);
      elReceiptList.appendChild(box);
    }
  }

  function renderSummary() {
    var planned = 0;
    var inProg = 0;
    var shipped = 0;
    for (var i = 0; i < boardState.items.length; i++) {
      var st = boardState.items[i] && boardState.items[i].status;
      if (st === 'planned') planned += 1;
      else if (st === 'in_progress') inProg += 1;
      else if (st === 'shipped') shipped += 1;
    }
    if (elPending) elPending.textContent = String(boardState.pendingCount || 0);
    if (elPlanned) elPlanned.textContent = String(planned);
    if (elInProgress) elInProgress.textContent = String(inProg);
    if (elShipped) elShipped.textContent = String(shipped);
    if (elLastTriaged) elLastTriaged.textContent = fmtBjDateTime(boardState.lastTriagedAt);
    if (elDisabled) {
      elDisabled.classList.toggle('show', boardState.enabled === false);
    }
    if (elSubmitBtn) {
      elSubmitBtn.disabled = boardState.enabled === false;
    }
  }

  function makeBadge(text, cls) {
    var span = document.createElement('span');
    span.className = 'evo-badge ' + cls;
    span.textContent = text;
    return span;
  }

  function makeSafeRepoLink(label, url) {
    if (typeof url !== 'string' || !REPO_URL_RE.test(url)) return null;
    var a = document.createElement('a');
    a.className = 'evo-card-link';
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = label + ' ↗';
    return a;
  }

  function renderCards() {
    clearNode(elPlanList);
    var filtered = [];
    for (var i = 0; i < boardState.items.length; i++) {
      var item = boardState.items[i];
      if (!item) continue;
      if (activeFilter === 'all' || item.status === activeFilter) {
        filtered.push(item);
      }
    }

    if (elViewAll && boardState.items.length > MAX_CARDS) {
      elViewAll.textContent = '查看全部 ' + boardState.items.length + ' 条进化记录 →';
    }

    var slice = filtered.slice(0, MAX_CARDS);
    if (slice.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'evo-empty';
      empty.textContent = activeFilter === 'all'
        ? '暂无已公开的进化计划，欢迎提交第一条建议；每晚 22:00 将自动分拣去重并创建 GitHub Issue。'
        : '当前筛选状态下暂无进化计划记录。';
      elPlanList.appendChild(empty);
      return;
    }

    for (var j = 0; j < slice.length; j++) {
      var p = slice[j];
      var card = document.createElement('article');
      card.className = 'evo-card';

      var badges = document.createElement('div');
      badges.className = 'evo-card-badges';
      var stMeta = STATUS_META[p.status] || STATUS_META.planned;
      badges.appendChild(makeBadge(stMeta.label, stMeta.cls));
      badges.appendChild(makeBadge(CAT_META[p.category] || '建议', 'evo-cat'));
      badges.appendChild(
        makeBadge(p.tier === 'auto' ? '轻量迭代' : '人工复核', p.tier === 'auto' ? 'evo-tier-auto' : 'evo-tier-human')
      );

      var title = document.createElement('h4');
      title.className = 'evo-card-title';
      title.textContent = p.publicTitle || '';

      var summary = document.createElement('p');
      summary.className = 'evo-card-summary';
      summary.textContent = p.publicSummary || '';

      var meta = document.createElement('div');
      meta.className = 'evo-card-meta';
      var merged = document.createElement('span');
      merged.textContent = '合并 ' + (p.mergedCount || 1) + ' 条反馈';
      meta.appendChild(merged);

      if (p.issueNumber) {
        var issueLabel = 'Issue #' + p.issueNumber;
        var issueAnchor = makeSafeRepoLink(issueLabel, p.issueUrl);
        if (issueAnchor) {
          meta.appendChild(issueAnchor);
        } else {
          var issueSpan = document.createElement('span');
          issueSpan.textContent = issueLabel;
          meta.appendChild(issueSpan);
        }
      }

      if (p.prNumber) {
        var prLabel = 'PR #' + p.prNumber;
        var prAnchor = makeSafeRepoLink(prLabel, p.prUrl);
        if (prAnchor) {
          meta.appendChild(prAnchor);
        } else {
          var prSpan = document.createElement('span');
          prSpan.textContent = prLabel;
          meta.appendChild(prSpan);
        }
      }

      var ts = document.createElement('span');
      ts.textContent = fmtBjDateTime(p.shippedAt || p.updatedAt || p.createdAt);
      meta.appendChild(ts);

      card.appendChild(badges);
      card.appendChild(title);
      card.appendChild(summary);
      card.appendChild(meta);
      elPlanList.appendChild(card);
    }
  }

  function setRefreshPending(loading) {
    if (!elRefreshBtn) return;
    elRefreshBtn.disabled = loading;
    elRefreshBtn.textContent = loading ? '刷新中…' : '↻ 刷新看板';
  }

  function applyBoardPayload(data) {
    if (!data || !data.ok) {
      if (!hasHydrated) {
        boardState.enabled = false;
        renderSummary();
        renderCards();
      }
      return;
    }
    hasHydrated = true;
    boardState.enabled = Boolean(data.enabled);
    boardState.pendingCount = typeof data.pendingCount === 'number' ? data.pendingCount : 0;
    boardState.lastTriagedAt = typeof data.lastTriagedAt === 'number' ? data.lastTriagedAt : null;
    boardState.formTicket = typeof data.formTicket === 'string' ? data.formTicket : null;
    boardState.items = Array.isArray(data.items) ? data.items : [];
    renderSummary();
    renderCards();
  }

  function readBootstrapPayload() {
    var el = document.getElementById('evolution-bootstrap');
    if (!el) return null;
    try {
      var raw = el.textContent || '';
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || parsed.ok !== true) return null;
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function fetchPublicBoard() {
    setRefreshPending(true);
    fetch('/api/feedback/public', { headers: { accept: 'application/json' } })
      .then(function(res) { return res.json(); })
      .then(function(data) {
        applyBoardPayload(data);
      })
      .catch(function() {
        if (!hasHydrated) {
          boardState.enabled = false;
          renderSummary();
          renderCards();
        }
      })
      .finally(function() {
        setRefreshPending(false);
      });
  }

  if (elRefreshBtn) {
    elRefreshBtn.addEventListener('click', function() {
      fetchPublicBoard();
    });
  }

  if (elFilterTabs) {
    elFilterTabs.addEventListener('click', function(ev) {
      var target = ev.target;
      if (!target || typeof target.getAttribute !== 'function') return;
      var st = target.getAttribute('data-status');
      if (!st) return;
      activeFilter = st;
      var btns = elFilterTabs.querySelectorAll('.evo-tab');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('active', btns[i].getAttribute('data-status') === st);
      }
      renderCards();
    });
  }

  if (elForm) {
    elForm.addEventListener('submit', function(ev) {
      ev.preventDefault();
      if (boardState.enabled === false) {
        setFormStatus('err', '当前环境暂未启用反馈写入，欢迎前往 GitHub Issues 提交。');
        return;
      }
      var catEl = document.getElementById('evoCategory');
      var ctxEl = document.getElementById('evoPageContext');
      var titleEl = document.getElementById('evoTitle');
      var detailEl = document.getElementById('evoDetail');
      var nickEl = document.getElementById('evoNickname');
      var hpEl = document.getElementById('evoWebsiteTrap');

      var category = catEl ? catEl.value : 'feature';
      var pageContext = ctxEl ? ctxEl.value : 'other';
      var title = titleEl ? titleEl.value.trim() : '';
      var detail = detailEl ? detailEl.value.trim() : '';
      var nickname = nickEl ? nickEl.value.trim() : '';
      var website = hpEl ? hpEl.value : '';

      if (title.length < 4 || title.length > 80) {
        setFormStatus('err', '请填写 4~80 个字符的反馈标题。');
        return;
      }
      if (detail.length < 10 || detail.length > 500) {
        setFormStatus('err', '请填写 10~500 个字符的具体描述。');
        return;
      }

      if (elSubmitBtn) elSubmitBtn.disabled = true;
      setFormStatus('', '');

      fetch('/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          category: category,
          pageContext: pageContext,
          title: title,
          detail: detail,
          nickname: nickname,
          website: website,
          formTicket: boardState.formTicket || ''
        })
      })
        .then(function(res) {
          return res.json().then(function(json) {
            return { status: res.status, data: json };
          });
        })
        .then(function(result) {
          var data = result.data || {};
          if (result.status !== 200 || !data.ok) {
            setFormStatus('err', data.message || '提交失败，请稍后重试。');
            if (result.status === 400 && data.code === 'INVALID_FORM_TICKET') {
              fetchPublicBoard();
            }
            return;
          }

          boardState.pendingCount =
            typeof data.pendingCount === 'number' ? data.pendingCount : boardState.pendingCount + 1;
          renderSummary();

          saveLocalReceipt({
            id: data.feedbackId || 'fb_received',
            category: category,
            title: title,
            createdAt: Date.now()
          });

          setFormStatus(
            'ok',
            '已收到回执 ' + (data.feedbackId || '') + '，已进入今晚 22:00 分拣队列（未审核原文不会公开上墙）。'
          );
          if (titleEl) titleEl.value = '';
          if (detailEl) detailEl.value = '';
          if (nickEl) nickEl.value = '';
          fetchPublicBoard();
        })
        .catch(function() {
          setFormStatus('err', '网络请求异常，请检查网络连接后重试。');
        })
        .finally(function() {
          if (elSubmitBtn) elSubmitBtn.disabled = boardState.enabled === false;
        });
    });
  }

  renderReceipts(loadLocalReceipts());
  var bootstrapped = readBootstrapPayload();
  if (bootstrapped) {
    applyBoardPayload(bootstrapped);
  } else {
    fetchPublicBoard();
  }
})();`;
}

export function renderEvolutionPage(
  bootstrap: EvolutionBootstrapPayload = DISABLED_EVOLUTION_BOOTSTRAP,
): string {
  const safeBootstrap = sanitizeEvolutionBootstrap(bootstrap);
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>问题反馈与进化看板 · 隐号挪车 MaskMove</title>
<meta name="description" content="隐号挪车 · MaskMove 问题反馈与公开进化看板：直接提交问题或改进建议，每晚 22:00 分拣建 Issue 并追踪上线进度。">
<style>
:root{
  --ocean:#1874CD;
  --ocean-deep:#0F4C81;
  --sky:#12B2F8;
  --ice:#E8F2FB;
  --ice-bg:#F5F9FE;
  --ice-bd:#C9E1F6;
  --ink:#0F172A;
  --slate:#1E293B;
  --muted:#64748B;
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
  background:rgba(255,255,255,.94);backdrop-filter:blur(12px);
  border-bottom:1px solid var(--ice-bd);
}
.topbar-in{
  display:flex;align-items:center;justify-content:space-between;gap:14px;min-height:56px;flex-wrap:wrap;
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
.evo-hero{
  background:#fff;border-bottom:1px solid var(--ice-bd);padding:24px 0 20px;
}
@media(max-width:640px){.evo-hero{padding:18px 0 16px}}
.evo-hero h1{
  margin:0;font-size:clamp(24px,3vw,30px);font-weight:800;line-height:1.28;
  letter-spacing:-.015em;color:#0F172A;
}
.evo-hero-sub{margin:8px 0 0;color:#334155;max-width:760px;font-size:14.5px;line-height:1.6}
.evo-main{padding:24px 0 36px;background:var(--ice-bg);border-bottom:1px solid var(--ice-bd)}
.evo-loop-section{padding:20px 0;background:#fff;border-bottom:1px solid var(--ice-bd)}
.evo-loop-label{margin:0 0 10px;font-size:13px;font-weight:800;color:var(--ocean-deep)}
.evo-steps{
  list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(4,1fr);gap:10px;
}
@media(max-width:920px){.evo-steps{grid-template-columns:repeat(2,1fr)}}
@media(max-width:520px){.evo-steps{grid-template-columns:1fr}}
.evo-step{
  display:flex;align-items:flex-start;gap:9px;padding:10px 12px;border-radius:12px;
  background:var(--ice-bg);border:1px solid var(--ice-bd);font-size:12.5px;color:var(--slate);line-height:1.45;
}
.evo-step-num{
  flex:0 0 22px;height:22px;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;
  background:var(--ocean);color:#fff;font-size:11.5px;font-weight:800;
}
.evo-step strong{display:block;color:var(--ink);font-size:13px;margin-bottom:2px}
.footer{
  padding:22px 0 30px;background:#fff;color:var(--muted);font-size:13px;text-align:center;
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
      <a href="/">← 项目主页</a>
      <a href="/demo">双端 Demo</a>
      <a href="#submit-feedback">提交反馈</a>
      <a href="#evolution-board">进化进度</a>
      <a href="#loop">处理流程</a>
      <a class="nav-ext" href="${GITHUB_REPO_URL}" target="_blank" rel="noopener">GitHub ↗</a>
    </nav>
  </div>
</header>

<section class="evo-hero">
  <div class="container">
    <h1>问题反馈与进化看板</h1>
    <p class="evo-hero-sub">有使用问题或改进建议请直接在下方提交；每晚 22:00 自动分拣建 Issue，人工复核上线后同步公开进度。</p>
  </div>
</section>

<main id="evolution-board" class="evo-main">
  <div class="container">
    ${renderEvolutionBoardMarkup({ mode: 'page', bootstrap: safeBootstrap })}
  </div>
</main>

<section id="loop" class="evo-loop-section" aria-labelledby="evoLoopHeading">
  <div class="container">
    <h2 class="evo-loop-label" id="evoLoopHeading">处理流程 · 独立反馈库与车主数据物理隔离</h2>
    <ol class="evo-steps">
      <li class="evo-step">
        <span class="evo-step-num" aria-hidden="true">1</span>
        <div><strong>匿名提交</strong>自动掩码手机号，回执仅存本地浏览器</div>
      </li>
      <li class="evo-step">
        <span class="evo-step-num" aria-hidden="true">2</span>
        <div><strong>每晚 22:00 分拣</strong>去重清洗并创建公开 GitHub Issue</div>
      </li>
      <li class="evo-step">
        <span class="evo-step-num" aria-hidden="true">3</span>
        <div><strong>门禁验证</strong>白名单隔离改动并通过自动化测试</div>
      </li>
      <li class="evo-step">
        <span class="evo-step-num" aria-hidden="true">4</span>
        <div><strong>复核上线公示</strong>人工审合并部署后同步更新看板状态</div>
      </li>
    </ol>
  </div>
</section>

<footer class="footer">
  <div class="container">
    <div class="footer-links">
      <a href="/">返回项目介绍主页</a>
      <a href="/demo">全屏双端沙盒 Demo</a>
      <a href="${GITHUB_REPO_URL}" target="_blank" rel="noopener">GitHub 开源仓库</a>
    </div>
    <div><strong>隐号挪车 · MaskMove</strong> — 公开反馈存储与挪车业务 <code>MOVE_CAR_KV</code> 物理完全隔离。</div>
  </div>
</footer>

<script type="application/json" id="evolution-bootstrap">${serializeInlineJson(safeBootstrap)}</script>
<script>
${renderEvolutionClientScript({ maxCards: 100 })}
</script>
</body>
</html>`;
}
