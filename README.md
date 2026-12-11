# 理想 i8 · 北京私家车隐私挪车牌 (Cloudflare Workers + KV)

专为 **北京家庭私家车（理想 i8）** 打造的零广告、免关注、零手机号暴露的扫码挪车与多车主协同服务，部署于 Cloudflare Workers + KV（自定义域名 `car.litianc.cn`）。

---

## 核心特性与多层安全边界

> 完整的威胁模型、KV TTL 生命周期、HTTP 安全矩阵、Lint 规则与后续功能迭代准入要求详见：  
> 👉 **[`docs/03-安全边界与工程迭代规范.md`](docs/03-安全边界与工程迭代规范.md)** 与 **[`AGENTS.md`](AGENTS.md)**

1. **车主真实手机号分级隔离 + 90 秒全程渐进式叫醒兜底（Tier 1 隐私红线 + AST 门禁）**
   - 源码、HTML、KV 与公开状态轮询 `/api/status/:requestId` 中**绝不存储或返回车主手机号**（ESLint `id-denylist` 直接在编译前拦截 `ownerPhone` 等字段定义）。
   - 扫码方可选填自己的回拨手机号（仅加密推送给车主和家人，公开状态轮询接口采用显式字段白名单绝不回显）。
   - 仅当配置了 Cloudflare Secret `FALLBACK_OWNER_CONTACT` 且后台开关开启时，必须在「完成 `30s` 二次加急电话叫醒（可调 `15~300s`）且叫醒后满 `60s`（可调 `30~1800s`）仍无人接单」后，才由 `POST /api/fallback-contact` 单次解锁应急电话并留下审计记录，一旦接单立即锁死。
   - KV 中**不留存任何客户端明文 IP**（仅使用不可逆 SHA-256 截断指纹），所有请求、冷却、黑名单流水均设置强制 TTL 自动过期销毁。
2. **项目成果落地页 & 隔离密钥路由**
   - 根路径 `/` 为与 `litianc.cn` 同色系的项目成果落地页，内置 `/demo` **左右分屏实时互动沙盒**（完全使用 Mock 数据运行最新扫码端与车主端代码，绝不暴露真实车牌、私钥或电话）；未知扫描路径统一返回极简无特征 `404`。
   - 仅当前生效的随机高熵密钥路径 `/c/:plateToken` 可打开真实车主扫码页；如遇实体码被恶意拍照传播，可在 `/admin` 一键轮换密钥，旧链接立即作废。
3. **Web 安全纵深加固（CSRF / 请求体限流 / 防爆破 / SSRF 与日志脱敏）**
   - **全站同源校验**：所有 `POST` 接口强制校验 `Origin` / `Sec-Fetch-Site` / `Referer` 与 `Content-Type: application/json`，管理 Cookie 启用 `HttpOnly; SameSite=Strict; Secure`。
   - **流式请求体内存保护**：所有 JSON 请求体按分块流式计数硬性限制 **`<= 8 KB`**（超出立即中断流返回 `413`），杜绝大包耗尽 Worker 内存。
   - **管理台防爆破**：同一设备 15 分钟内连续输错 5 次口令自动锁定 15 分钟（`429` + `Retry-After: 900`）；未配置 `ADMIN_PASSWORD` 时强制 Fail-Closed (`503`)。
   - **出站 SSRF 防护与脱敏**：所有 Webhook 仅允许公网 `https://`（拒绝内网/云元数据 IP），上游异常入库或回显前自动脱敏 URL 与 Token。
   - **全套安全响应头**：全站启用严格 `CSP`（`frame-ancestors 'none'`）、`HSTS`、`Referrer-Policy: no-referrer` 与最小化 `Permissions-Policy`（仅扫码页开放 `geolocation=(self)`）。
4. **北京地下车库弱网极速直开**
   - `/c/:plateToken` 采用零外部 CDN 依赖的单页内联架构（总大小约 **22 KB < 25 KB**，无任何外链 JS/CSS/字体请求），地库弱信号下秒开。
5. **0 秒非阻塞即时送达 + 透明三步进度条 + 多层防骚扰**
   - **开启定位**：非阻塞快速尝试定位，并自动完成 **WGS-84 → GCJ-02（高德）→ BD-09（百度地图）** 坐标纠偏，车主点开通知即可一键跳百度地图 / 高德地图 / Apple 地图查看现场位置。
   - **无定位（地库无信号/拒绝授权）**：默认 **0 秒无定位即时直发**（`noLocDelaySeconds = 0`），避免地库等待；若车主在 `/admin` 开启防恶作剧延迟（`0~120 秒`），自动触发客户端 + 服务端双重 HMAC 签名倒计时。
   - **冷却与黑名单**：内置同设备 60 秒冷却、单日次数上限、30 天设备一键拉黑与后台解封。
6. **Android 优先多通道强提醒 & 30s + 60s 渐进升级兜底（透明三步进度条）**
   - **第 1 步（0 秒即时免费并发）**：飞书自定义机器人（支持 HMAC-SHA256 签名）+ 微信 PushPlus 多渠道并发（默认 `wechat` 微信服务号，后台可同时勾选 PushPlus 安卓/鸿蒙 `app` 厂商级强弹窗、`cmcc` 移动 5G 新消息、`cp` 企业微信等）+ 可选 Bark / 通用 Webhook。
   - **第 2 步（满 30 秒未接单 · 二次加急语音电话）**：若车主/家人未在阈值（默认 `30 秒`，可调 `15~300 秒`）内接单，扫码方等待页上的三步进度条自动亮起第 2 步并解锁「点此免费语音电话叫醒他」（`POST /api/urge`），重推所有免费通道并触发 PushPlus 语音电话（`0.3元/通`，无表情中文 TTS 播报）或系统短信（`0.1元/条`）直呼车主；内置每单限 1 次 + 全站每日最多 8 次付费加急熔断保护。
   - **第 3 步（电话呼叫满 60 秒无反馈 · 应急电话兜底）**：若语音电话叫醒后 `60 秒`内（可调 `30~1800 秒`，`/admin` 可调/可关）车主与家人仍未接单，扫码页自动调用 `POST /api/fallback-contact` 解锁 `FALLBACK_OWNER_CONTACT` 应急直拨按钮，90 秒内给出明确兜底路径，防止对方放弃等待或误拨 114。
   - **家庭多车主防撞单协同**：车主或家人从通知卡片免密一键进入 `/r/:requestId?t=:confirmToken`，选择接单人（`车主` / `家人`）与预计到场时间；若另一位家人已接单，顶部显著提示避免重复下楼跑空，扫码方页面每 3 秒实时同步进度。
7. **内置理想 i8 专属挪车牌生成器（离线纯矢量二维码）**
   - 纯 TypeScript 零依赖 ISO/IEC 18004 二维码矩阵引擎，无需任何第三方二维码 API。
   - 内置 3 款主题：**星环暗夜黑**、**极简冰川白（省墨打印友好）**、**暖心家庭风**。
   - 支持前挡风玻璃透视预览、一键导出 **300 DPI 高清 PNG（1063×650 px，90×55mm 标准名片尺寸）** 以及 **A4 1:1 双卡（主卡+备用卡）虚线裁切打印版**。

---

## 本地开发与工程质量门禁

```bash
# 1. 安装依赖
npm install

# 2. 复制本地环境变量模板并按需修改（.dev.vars 已加入 .gitignore，切勿提交）
cp .dev.vars.example .dev.vars

# 3. 启动本地开发服务（默认 http://127.0.0.1:8787）
npm run dev
```

### 代码风格、Lint、测试与上线前一键门禁

所有功能迭代与上线前均需通过一键门禁 `npm run check`：

```bash
npm run check          # 一键串行执行：格式检查 + ESLint + 双环境 Typecheck + Vitest + Wrangler Dry-Run

# 单项命令：
npm run format         # Prettier 自动格式化全仓代码与文档
npm run format:check   # Prettier 格式一致性只读检查
npm run lint           # ESLint 类型感知静态分析 + Workers/隐私安全红线规则检查
npm run typecheck      # 纯 Workers 运行时 (tsconfig.json) + 测试套件 (tests/tsconfig.json) 双重类型校验
npm test               # Vitest 核心业务测试 + 安全边界防退化契约测试
npm run check:dry-run  # Wrangler 打包体积与绑定预检（不触发线上部署）
```

---

## 3 步部署至 Cloudflare (`car.litianc.cn`)

### 第 1 步：创建 KV 命名空间并填入 ID

```bash
npx wrangler kv namespace create MOVE_CAR_KV
```

将终端输出的 `id` 替换到 [`wrangler.jsonc`](wrangler.jsonc) 中 `kv_namespaces[0].id` 的 `"REPLACE_WITH_YOUR_KV_NAMESPACE_ID"`。

### 第 2 步：写入线上运行密钥（通过 Wrangler Secret 安全注入）

```bash
# 必填：管理后台登录强口令（建议 16 位以上高强度密码）
npx wrangler secret put ADMIN_PASSWORD

# 推荐：飞书自定义机器人 Webhook 与签名密钥
npx wrangler secret put FEISHU_WEBHOOK_URL
npx wrangler secret put FEISHU_WEBHOOK_SECRET

# 推荐：PushPlus 微信推送 Token（及可选家庭群组编码）
npx wrangler secret put PUSHPLUS_TOKEN
npx wrangler secret put PUSHPLUS_TOPIC

# 可选：Bark 或通用 JSON Webhook
# npx wrangler secret put BARK_URL
# npx wrangler secret put GENERIC_WEBHOOK_URL
```

### 第 3 步：正式发布并打印挪车牌

先执行 `npm run check` 确认所有安全与测试门禁全绿，且 `litianc.cn` 已托管在当前 Cloudflare 账号下（`wrangler.jsonc` 中 `custom_domain: true` 会自动为 `car.litianc.cn` 配置解析与 SSL 证书）：

```bash
npm run deploy
```

部署完成后：

1. 访问 `https://car.litianc.cn/` 验证落地页与 `/demo` 沙盒正常（且未知路径如 `/c/invalid` 返回无特征 `404`）；
2. 访问 `https://car.litianc.cn/admin` 登录车主后台，点击 **「一键发送测试通知」** 验证飞书 / 微信 PushPlus 触达与一键接单页；
3. 切换到 **「理想 i8 挪车牌生成器」**，选择喜欢的风格，一键下载 **300 DPI PNG** 或 **A4 1:1 双卡直接打印**，沿虚线裁切过塑后放置于前挡风玻璃左下角即可。

---

## 目录结构

```text
.
├── AGENTS.md                         # 仓库研发与 AI Agent 自动化安全守则
├── eslint.config.mjs                 # ESLint 类型感知规则与安全红线 AST 门禁
├── .prettierrc.json / .editorconfig  # 统一代码风格与跨编辑器排版约束
├── tsconfig.json                     # 纯 Cloudflare Workers 运行时类型边界（隔离 Node API）
├── wrangler.jsonc                    # Cloudflare Workers 路由、KV 绑定与可观测性配置
├── src/
│   ├── index.ts                      # 路由分发、同源 CSRF 拦截、安全响应头与 API 控制器
│   ├── types.ts                      # TypeScript 类型定义与 Worker Env 绑定契约
│   ├── store.ts                      # KV 配置持久化、防误触签名票据、白名单 DTO 与请求记录管理
│   ├── geo.ts                        # WGS-84 → GCJ-02 → BD-09 坐标转换与百度/高德/苹果地图链接构建
│   ├── notify.ts                     # 多通道推送分发、出站 Webhook SSRF 校验与异常日志脱敏
│   ├── security.ts                   # HMAC 会话、流式 8KB 请求体上限、防爆破、冷却与 30 天黑名单
│   ├── qrcode.ts                     # 纯零依赖 ISO/IEC 18004 二维码矩阵与矢量 SVG 生成引擎
│   └── views/
│       ├── landing.ts                # 根路径项目展示落地页与 /demo 双端实时 Mock 沙盒
│       ├── requester.ts              # 扫码求助页 (/c/:plateToken，<25KB 零外链)
│       ├── owner.ts                  # 车主与家人免密一键接单协同页 (/r/:requestId?t=:token)
│       └── admin.ts                  # 车主管理台与理想 i8 300 DPI / A4 挪车牌生成器 (/admin)
├── tests/
│   ├── tsconfig.json                 # 测试环境类型配置（Workers + Node 静态仓库契约审计）
│   ├── helpers.ts                    # 带 TTL 与原始键值审计能力的内存 KV 测试基座
│   ├── worker.test.ts                # 核心业务功能全链路测试
│   └── security-boundaries.test.ts   # 安全边界（CSRF/DoS/防爆破/XSS/SSRF/DTO/静态密钥）防退化契约测试
└── docs/
    ├── 01-竞品调研与初步需求分析.md
    ├── 02-多流派产品做法与开源极客方案拆解.md
    └── 03-安全边界与工程迭代规范.md  # 上线前安全边界与后续功能迭代工程手册
```
