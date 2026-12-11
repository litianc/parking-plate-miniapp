# 隐号挪车 · MaskMove

> **不留明文号，安全扫码挪车** — 基于 Cloudflare Workers + KV 的开源隐私挪车牌与 90 秒分级叫醒系统

**隐号挪车（MaskMove）** 把前挡风玻璃上的明文手机号替换为边缘高熵扫码门牌：**隐藏车主的手机号与个人联系方式**（保留清晰可见的脱敏车牌便于现场核对车辆），为扫码挪车人提供**零广告、免关注、`< 25 KB` 地下车库弱网秒开**的直连通知体验，并全流程运行于 **Cloudflare Workers + KV 免费额度（$0/月）**。

---

## 在线展示与互动沙盒

| 公开入口                                              | 说明                                                                                 | 数据隔离           |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------ |
| **项目介绍落地页** (`https://car.litianc.cn/`)        | 产品特性、方案对比、3 款码牌预览与嵌入式沙盒                                         | 零生产 KV 读写     |
| **全屏双端互动 Demo** (`https://car.litianc.cn/demo`) | 左侧扫码端 + 右侧 PushPlus / 车主接单端实时联动，支持模拟地库补传 GPS 与快进 30s/60s | 100% Mock 模拟车辆 |

> 真实车主扫码入口仅挂载于随机高熵密钥路径 `/c/:plateToken`（未知路径统一返回极简 `404`），公开仓库与演示环境不包含任何生产码牌密钥或个人手机号。

---

## 核心价值与特性

1. **只藏联系方式，不藏核对车牌**
   - 车主真实手机号码通过 Cloudflare Secret `FALLBACK_OWNER_CONTACT` 托管，**源码、HTML、KV 与公开状态轮询 `/api/status/:requestId` 零明文存储或泄露**（ESLint `id-denylist` 编译前拦截 `ownerPhone` 等标识符）。
   - 车窗实体码牌与扫码页支持展示脱敏车牌（如 `沪A·D***8`），方便路人第一时间确认车辆而不暴露车主隐私。
2. **零广告、`< 25 KB` 弱网极速直开**
   - `/c/:plateToken` 采用零外部 CDN 依赖的单页内联架构（无外链 JS/CSS/字体请求），地库弱信号环境下微信扫码秒开，免登录、免关注公众号。
3. **90 秒渐进式分级叫醒与可控兜底（`0s → 30s → +60s`）**
   - **0 秒即时触达**：默认 `noLocDelaySeconds = 0` 即时发送，并发推送飞书（支持 HMAC-SHA256 签名卡片）+ PushPlus 多渠道（微信服务号、安卓/鸿蒙 App 强弹窗、移动 5G 消息、企业微信）+ 可选 Bark / 通用 Webhook。
   - **30 秒未接单 · 语音/短信强呼**：满阈值（默认 `30s`，可调 `15~300s`）仍未接单时，扫码端三步进度条自动解锁「点此免费语音电话叫醒他」（`POST /api/urge`），内置每单限 1 次与全站每日 8 次付费熔断保护。
   - **+60 秒无反馈 · 应急电话兜底**：语音电话叫醒后满阈值（默认 `60s`，可调 `30~1800s`）仍未处理时，经 `POST /api/fallback-contact` 单次解锁应急拨号按钮并记录审计时间 `fallbackUnlockedAt`。
   - **车主接单可控开放 & 临时换号**：车主或家人在 `/r/:requestId?t=:confirmToken` 接单时可主动勾选向本次扫码方开放默认电话或临时填入家人号码，标记完成后自动收回权限。
4. **地库晚到补定位 + 火星坐标纠偏**
   - 未获取到 GPS 时不阻塞提交；若数秒后浏览器定位到达，同设备通过 `POST /api/location` 自动补传并实时换算 **WGS-84 → GCJ-02（高德）/ BD-09（百度地图）** 与 Apple 地图坐标。
5. **家庭多成员防撞单协同与防骚扰机制**
   - 车主与家人共用通知推送，任意一方接单后顶部显著提示已接单状态，避免多人同时下楼跑空。
   - 内置同设备冷却、每日发送上限、30 天设备一键拉黑与后台解封，以及管理台 `/admin` 1 键轮换扫码密钥立即作废旧码牌。
6. **纯离线 300 DPI / A4 双卡码牌生成器**
   - 自研零依赖 TypeScript ISO/IEC 18004 二维码矩阵引擎，支持 **星环暗夜黑 / 极简冰川白 / 暖心家庭风** 3 套样式，一键导出 `1063×650 px`（`90×55mm` @ 300 DPI）PNG 与 A4 1:1 虚线裁切打印图纸。

---

## 架构与分级叫醒流程

```mermaid
flowchart LR
  subgraph PublicSandbox["公开展示与隔离沙盒 (零生产 KV)"]
    Root["GET / 产品介绍落地页"]
    Demo["GET /demo 双端 Mock 沙盒"]
  end

  subgraph ProdRoutes["生产隔离路由 (Cloudflare Workers + KV)"]
    Scan["GET /c/:plateToken 扫码页 (<25KB 零外链)"]
    Notify["POST /api/notify 0s 即时多通道并发"]
    Loc["POST /api/location 地库晚到 GPS 补传"]
    Urge["POST /api/urge 满 30s 语音/短信叫醒"]
    Fallback["POST /api/fallback-contact +60s/接单授权解锁"]
    Owner["GET /r/:id 车主与家人接单页"]
    Admin["GET /admin 管理台 & 300 DPI 码牌生成"]
  end

  Scan -->|"1. 立即发送"| Notify
  Scan -.->|"GPS 晚到补传"| Loc
  Notify -->|"2. 飞书 / PushPlus / Bark"| Owner
  Notify -->|"满 30s 未接单"| Urge
  Urge -->|"满 +60s 仍未接单"| Fallback
  Owner -->|"接单勾选开放/临时号码"| Fallback
  Admin -->|"1 键轮换 token 作废旧码"| Scan
```

> 完整的安全红线、威胁模型、KV TTL 生命周期与 HTTP 安全矩阵详见 [`AGENTS.md`](AGENTS.md) 与 [`docs/03-安全边界与工程迭代规范.md`](docs/03-安全边界与工程迭代规范.md)。

---

## 3 步部署至 Cloudflare Workers + KV（$0/月）

### 第 1 步：克隆仓库并绑定 KV 命名空间

```bash
git clone https://github.com/litianc/parking-plate-miniapp.git
cd parking-plate-miniapp
npm install
npx wrangler kv namespace create MOVE_CAR_KV
```

将输出的 KV `id` 填入 [`wrangler.jsonc`](wrangler.jsonc) 的 `kv_namespaces[0].id`，并把 `routes[0].pattern` 修改为你托管在 Cloudflare 上的自定义域名（或开启 `workers_dev: true` 使用默认 `*.workers.dev` 域名）。

### 第 2 步：注入线上运行密钥（Wrangler Secret）

```bash
# 必填：管理后台登录强口令（建议 16 位以上）
npx wrangler secret put ADMIN_PASSWORD

# 推荐：飞书自定义机器人 Webhook 与签名密钥
npx wrangler secret put FEISHU_WEBHOOK_URL
npx wrangler secret put FEISHU_WEBHOOK_SECRET

# 推荐：PushPlus 推送 Token（及可选家庭群组编码）
npx wrangler secret put PUSHPLUS_TOKEN
npx wrangler secret put PUSHPLUS_TOPIC

# 可选：超时兜底或接单主动开放使用的默认应急电话（绝不落盘 KV）
npx wrangler secret put FALLBACK_OWNER_CONTACT

# 可选：Bark 或通用 JSON Webhook
# npx wrangler secret put BARK_URL
# npx wrangler secret put GENERIC_WEBHOOK_URL
```

### 第 3 步：通过门禁检查并部署、打印码牌

```bash
npm run check
npm run deploy
```

部署完成后：

1. 访问你的域名 `/` 与 `/demo` 确认落地页与双端模拟沙盒正常（且 `/c/invalid` 返回极简无特征 `404`）；
2. 访问 `/admin` 登录车主管理台，配置车辆名称、脱敏车牌、温馨提示语，并点击 **「一键发送测试通知」** 校验推送与接单页；
3. 切换到 **「隐号挪车牌生成器（300 DPI / A4）」**，挑选喜欢的样式，导出 **300 DPI PNG** 或 **A4 1:1 双卡裁切版**，打印后放置于前挡风玻璃左下角即可。

---

## 本地开发与工程质量门禁

```bash
cp .dev.vars.example .dev.vars   # 复制本地变量模板（.dev.vars 已 gitignore）
npm run dev                      # 启动本地开发服务（http://127.0.0.1:8787）
npm run check                    # 串行门禁：format:check -> lint -> typecheck -> test -> wrangler dry-run
```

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
│   ├── geo.ts                        # WGS-84 -> GCJ-02 -> BD-09 坐标转换与百度/高德/苹果地图链接构建
│   ├── notify.ts                     # 多通道推送分发、出站 Webhook SSRF 校验与异常日志脱敏
│   ├── security.ts                   # HMAC 会话、流式 8KB 请求体上限、防爆破、冷却与 30 天黑名单
│   ├── qrcode.ts                     # 纯零依赖 ISO/IEC 18004 二维码矩阵与矢量 SVG 生成引擎
│   └── views/
│       ├── landing.ts                # 隐号挪车 · MaskMove 落地页 (/) 与 /demo 双端实时 Mock 沙盒
│       ├── requester.ts              # 扫码求助页 (/c/:plateToken，<25KB 零外链)
│       ├── owner.ts                  # 车主与家人免密一键接单协同页 (/r/:requestId?t=:token)
│       └── admin.ts                  # 车主管理台与 300 DPI / A4 隐号挪车牌生成器 (/admin)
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
