# 理想 i8 · 北京私家车隐私挪车牌 (Cloudflare Workers + KV)

专为 **北京家庭私家车（理想 i8）** 打造的零广告、免关注、零手机号暴露的扫码挪车与多车主协同服务，部署于 Cloudflare Workers + KV（自定义域名 `car.litianc.cn`）。

---

## 核心特性与安全机制

1. **车主真实手机号零暴露（Tier 1 隐私红线）**
   - 代码、KV、HTML 与所有接口响应中**绝不存储或下发车主手机号**。
   - 扫码方可选填自己的回拨手机号（仅推送给车主和家人，公开轮询接口 `/api/status/:requestId` 不回显任何隐私信息）。
2. **隐藏根路径 & 一键轮换密钥路由**
   - 根路径 `/` 及任意未知路径统一返回极简无特征 `404`，防止公网扫描器探测车辆信息。
   - 仅当前生效的随机长密钥路径 `/c/:plateToken` 可打开扫码页；如遇实体码被恶意拍照传播，可在 `/admin` 一键轮换密钥，旧链接立即作废。
3. **北京地下车库弱网极速直开**
   - `/c/:plateToken` 采用零外部 CDN 依赖的单页内联架构（总大小约 **17 KB**，无任何外链 JS/CSS/字体请求），地库弱信号下秒开。
4. **防恶作剧位置校验 + 多层防骚扰**
   - **开启定位**：秒发通知，并自动完成 **WGS-84 → GCJ-02 火星坐标纠偏**，车主点开通知即可一键跳高德 / Apple 地图查看现场位置。
   - **无定位（地库无信号/拒绝授权）**：触发客户端 + 服务端双重签名倒计时（默认 25 秒，后台可调），既劝退路人好奇乱扫，又不阻塞地库真实挪车。
   - **冷却与黑名单**：内置同设备 60 秒冷却、单日次数上限、30 天设备一键拉黑与后台解封。
5. **Android 优先多通道强提醒 & 家庭多车主防撞单协同**
   - 并行推送（`Promise.allSettled`）：**飞书自定义机器人**（支持 HMAC-SHA256 签名校验）+ **微信 PushPlus**（支持群组一对多广播给家人），可选 **Bark** 与 **通用 JSON Webhook**。
   - 车主或家人从通知卡片免密一键进入 `/r/:requestId?t=:confirmToken`，选择接单人（`车主` / `家人`）与预计到场时间（`马上到` / `约 3 分钟` / `约 5 分钟`）；若另一位家人已接单，顶部显著提示避免重复下楼跑空，扫码方页面每 3 秒实时同步进度。
6. **内置理想 i8 专属挪车牌生成器（离线纯矢量二维码）**
   - 纯 TypeScript 零依赖 ISO/IEC 18004 二维码矩阵引擎，无需任何第三方二维码 API。
   - 内置 3 款主题：**星环暗夜黑**、**极简冰川白（省墨打印友好）**、**暖心家庭风**。
   - 支持前挡风玻璃透视预览、一键导出 **300 DPI 高清 PNG（1063×650 px，90×55mm 标准名片尺寸）** 以及 **A4 1:1 双卡（主卡+备用卡）虚线裁切打印版**。

---

## 本地开发与测试

```bash
# 1. 安装依赖
npm install

# 2. 复制本地环境变量模板并按需修改（.dev.vars 已加入 .gitignore，切勿提交）
cp .dev.vars.example .dev.vars

# 3. 启动本地开发服务（默认 http://127.0.0.1:8787）
npm run dev
```

启动后：
- 打开 `http://127.0.0.1:8787/admin`，输入 `.dev.vars` 中的 `ADMIN_PASSWORD` 登录管理台，即可获取当前 `/c/:plateToken` 扫码链接、测试通知通道及导出打印码牌。

常用校验命令：

```bash
npm run typecheck      # TypeScript 严格类型检查
npm test               # Vitest 单元测试与端到端路由回归测试
npm run check:dry-run  # Wrangler 打包与绑定预检（不触发线上部署）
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
# 必填：管理后台登录强口令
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

确认 `litianc.cn` 已托管在当前 Cloudflare 账号下（`wrangler.jsonc` 中 `custom_domain: true` 会自动为 `car.litianc.cn` 配置解析与 SSL 证书）：

```bash
npm run deploy
```

部署完成后：
1. 访问 `https://car.litianc.cn/admin` 登录车主后台；
2. 点击 **「一键发送测试通知」** 验证飞书 / 微信 PushPlus 触达与一键接单页；
3. 切换到 **「理想 i8 挪车牌生成器」**，选择喜欢的风格，一键下载 **300 DPI PNG** 或 **A4 1:1 双卡直接打印**，沿虚线裁切过塑后放置于前挡风玻璃左下角即可。

---

## 目录结构

```text
src/
├── index.ts          # 路由分发、安全响应头与 API 控制器
├── types.ts          # TypeScript 类型定义与 Worker Env 绑定契约
├── store.ts          # KV 配置持久化、防误触签名票据与请求记录管理
├── geo.ts            # WGS-84 → GCJ-02 火星坐标转换与高德/苹果地图链接构建
├── notify.ts         # Android 优先多通道通知分发（飞书签名卡片 / PushPlus / Bark / Webhook）
├── security.ts       # HMAC-SHA256 会话签名、常量时间比对、60s 冷却、日限额与 30 天设备黑名单
├── qrcode.ts         # 纯零依赖 ISO/IEC 18004 二维码矩阵与矢量 SVG 生成引擎
└── views/
    ├── requester.ts  # 扫码求助页 (/c/:plateToken，<25KB 零外链)
    ├── owner.ts      # 车主与家人免密一键接单协同页 (/r/:requestId?t=:token)
    └── admin.ts      # 车主管理台与理想 i8 300 DPI / A4 挪车牌生成器 (/admin)
tests/
└── worker.test.ts    # Vitest 全链路安全、坐标、防骚扰、二维码与轮换回归测试
docs/
├── 01-竞品调研与初步需求分析.md
└── 02-多流派产品做法与开源极客方案拆解.md
```
