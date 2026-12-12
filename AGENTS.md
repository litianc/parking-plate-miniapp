# AGENTS.md — `parking-plate-miniapp` 研发与安全守则

本仓库为 **隐号挪车 · MaskMove 开源隐私挪车牌（Cloudflare Workers + KV）**。任何在此仓库工作的开发者或 AI Agent 在修改代码前，必须先阅读并严格遵守以下安全边界与工程约束（完整细节见 [`docs/03-安全边界与工程迭代规范.md`](docs/03-安全边界与工程迭代规范.md)）。

## 1. 不可突破的安全红线

1. **车主手机号隔离与三级门禁兜底（Tier 1）**：严禁在源码、HTML、KV、`GET /api/status/:requestId` 公开轮询或日志中存储/返回车主真实手机号（ESLint 已禁用 `ownerPhone / ownerMobile / realPhone / emergencyPhone` 标识符）。扫码方选填的 `requesterPhone` 仅推给车主通知与确认页；若配置了 `FALLBACK_OWNER_CONTACT` Secret，仅允许在 `POST /api/fallback-contact` 满足「未拉黑」且符合以下任一授权路径后单次返回并记录审计时间 `fallbackUnlockedAt`：(a) 车主或家人在 `/r/:requestId` 接单页主动勾选开放电话（`status === 'claimed' && contactSharedByOwner === true`，结单自动收回），或 (b)「后台兜底开启 + 仍处于 `pending` + 已完成二次加急叫醒（`urgedAt`，默认满 `urgeAfterSeconds = 30s`）+ 叫醒后满 `fallbackAfterUrgeSeconds`（默认 `60s`）无反馈」。
2. **生产密钥路由与落地页隔离**：`/` 为零 KV 静态项目介绍落地页，`/demo*` 仅运行完全隔离的 Mock 沙盒数据；未知路径必须返回无车辆特征的极简 `404`；真实扫码页仅在随机高熵 `/c/:plateToken` 提供，且 `/admin` 轮换密钥后旧链接必须立即 `404`。
3. **零外链与弱网体积预算**：`/c/:plateToken` 必须保持 **零外部 CDN 请求** 且 UTF-8 大小 **`< 25 KB`**，适配地下车库弱信号与严格 CSP。
4. **CSRF、请求体上限与防爆破**：
   - 所有 `POST` 路由必须经过 `verifySameOriginRequest(request, env)` 同源校验；
   - 所有接收 JSON 的路由必须使用 `readBoundedJsonBody(request)`（强制 `application/json` + `<= 8 KB` 流式大小上限）；
   - 新增文本输入必须经过 `sanitizeSingleLineText` / `sanitizeMultilineText` 清洗并在 HTML 渲染时使用 `escapeHtml`。
5. **零提交密钥**：严禁创建、修改或提交包含真实凭据的 `.env`、`.dev.vars` 或硬编码 Webhook URL / Token。

## 2. Cloudflare Workers 代码与风格约束

- **随机数**：禁止 `Math.random()`，统一使用 `crypto.getRandomValues()`（`generateRandomToken`）。
- **环境变量**：禁止访问 `process.env`，统一从 Worker `env: Env` 参数读取，且保持 `src/` 仅依赖 `@cloudflare/workers-types`（由 `tsconfig.json` 隔离）。
- **异步安全**：禁止悬空 Promise（`@typescript-eslint/no-floating-promises`），禁止 `ctx.passThroughOnException()`，禁止 `any`。
- **格式化**：保持 Prettier 规范（单引号、分号、2 空格、行宽 110），修改文件后执行 `npm run format`。

## 3. 提交前必跑质量门禁

每次完成功能开发或修复后，**必须运行并全部通过一键门禁**：

```bash
npm run check
```

（依次执行：`format:check` → `lint` → `typecheck` → `test` → `wrangler deploy --dry-run`）。未获用户明确指令前，**切勿执行正式线上 `npm run deploy`**。
