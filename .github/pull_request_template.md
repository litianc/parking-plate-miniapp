## 关联 Issue 与变更摘要

- **关联 Issue**：Closes #（如为非 Issue 修复或前置工程建设，请写 `Refs #<num>` 或说明原因）
- **变更摘要**：
  -

## 风险分级与作用域核查

- **风险标签**（二选一）：
  - [ ] `tier:auto`（仅允许修改 `src/views/landing.ts`、`src/views/evolution.ts`、`README.md`、非 `03-*` 文档及对应 `tests/landing*.test.ts` / `tests/evolution*.test.ts`）
  - [ ] `tier:human-review`（涉及核心安全、后端逻辑、KV、路由、脚本、CI、测试底座或红线文档）
- **作用域命令输出**（`npm run check:scope -- --tier <auto|human-review> --base origin/main`）：

```text
（粘贴 check:scope 输出）
```

## 回归测试确认

- [ ] 已为本次修复或新增能力补充确定性回归测试（文件与用例名：`...`）
- [ ] 已验证正向路径、边界条件及失败/降级分支（Fail-Closed）

## 运行时验证证据（Mandatory Verification Evidence）

1. **`npm run check`**（`format:check` + `lint` + `typecheck` + `test` + `wrangler deploy --dry-run`）：

```text
（粘贴实测输出摘要与通过用例数）
```

2. **`npm run smoke:local`**（本地隔离 `workerd` 运行时端到端 HTTP 冒烟）：

```text
（粘贴完整 smoke:local 通过清单）
```

3. **UI / 浏览器验证**（若修改了落地页、`evolution`、扫码页、接单页或管理台视图，须填写）：
   - [ ] 不涉及视图 HTML/JS/CSS 改动（可跳过浏览器项）
   - [ ] **UI 视觉证据（涉及 `src/views/*` 必填：桌面 1280×800 + 移动 390×844 截图与控制台 0 报错）**：
     - 桌面端 `1280×800` 截图路径/说明：`...`
     - 移动端 `390×844` 截图路径/说明：`...`
     - 控制台校验：`Console Errors: 0`（无布局错位、无截断、无未捕获异常）

## 6 条安全红线自查（全部必勾）

- [ ] **红线 1（Tier-1 隐私隔离）**：源码、HTML、KV、公开状态轮询与日志中零车主真实手机号；未新增 `ownerPhone` 等禁用标识符；未弱化 `POST /api/fallback-contact` 双路径门禁。
- [ ] **红线 2（路由与沙盒隔离）**：`/`、`/demo*`、`/evolution` 与 `/api/feedback*` 对 `MOVE_CAR_KV` 保持零读写；未知路径恒返无特征极简 `404`；真实扫码仍仅限高熵 `/c/:plateToken`。
- [ ] **红线 3（CSRF / JSON / 8 KB 上限）**：所有 `POST` 路由均经过 `verifySameOriginRequest` 与 `readBoundedJsonBody`（`<= 8192 B`）；管理 Cookie 与 Bearer Token 校验未被削弱。
- [ ] **红线 4（防骚扰 / 防刷屏 / 防爆破）**：限流、蜜罐、3 秒停留票据、管理端防爆破与未审核反馈原文隔离契约完整无退化。
- [ ] **红线 5（SSRF 与脱敏）**：出站 Webhook 仅允许公网 `https://`；错误详情经 `redactSensitiveDetail` 脱敏；所有输入均经清洗且渲染走 `escapeHtml`。
- [ ] **红线 6（扫码页预算）**：`/c/:plateToken` 保持 **0 外部 CDN 请求**、严格 CSP 与 **`< 25 KB` UTF-8 体积上限**。
- [ ] **零凭证提交**：`git status` / `git diff` 确认未提交 `.env`、`.dev.vars`、真实 Token、Webhook URL 或临时调试文件。
