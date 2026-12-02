---
name: dsh-mobile-wechat-deploy
description: "把 dsh-mobile-wechat 手机端插件（DSH 移动界面：会话/工作区/技能/用量/设置 五个 Tab）一次性部署到当前或目标 DSH 实例：安装 bundle、处理可选依赖（技能管理、DeepSeek 用量）、重启与刷新、手机端 10 项功能验收、失败回滚。当用户说“给这台 DSH 装手机端界面 / 把手机端插件迁移到另一台 DSH / 一键部署 dsh-mobile-wechat / 其他 DSH 跑一遍装好”时使用。"
whenToUse: "需要在任意 DSH Web 实例上安装、迁移或验收 dsh-mobile-wechat（微信风格手机端界面）时；包括新机器从零部署、已有实例升级到最新版、以及部署后排查“手机端没出现外壳 / Tab 缺失 / 手势失效 / 设置弹窗是 PC 布局”等问题。"
---

# dsh-mobile-wechat 一键部署与验收

目标：在一台**新的或已有的** DSH Web 实例上，把 `dsh-mobile-wechat` 装好并验收手机端全部功能。
本 skill 是“可执行流程”，照做即可；命令中 `${VAR}` 为占位符，按第 1 步探测结果替换。

插件是什么：标准 DSH profile bundle（Host 半 `lib/index.js` 只做挂载，浏览器半 `client/client.js` 是完整移动外壳），
桌面端不受影响。全部功能与数据读取都在包里；唯一外部依赖是两个**可选**插件（技能 / 用量 Tab）。

## 0. 铁律（先读）

1. **只允许一种挂载方式**：要么 bundle（profile 依赖 + bundles 列表），要么绝对路径 insert。
   同时存在会在「插件」页出现两个同名条目并重复渲染 UI。
2. **不要手改 `client/client.js`**：它是 `node tools/build.mjs` 的产物；改源码后必须重新 build 并 `--check`。
3. **重启 dsh web 会杀掉当前 Agent 会话**：如果你正跑在目标实例里，先向用户确认，或改为“安装后让用户/守护进程重启”。
4. **不要打印 `$DSH_HOME/.credentials.yaml` 里的 secret**：只允许在本机脚本内读取用于生成临时 cookie。
5. 部署完成后必须跑第 5 节的**验收清单**；缺哪个功能就按第 6 节排查，不要直接说“装好了”。

## 1. 前置检查（5 条命令内完成）

```bash
# 1) DSH 安装位置与版本（找一个能跑 dsh 的入口）
if command -v dsh >/dev/null 2>&1; then DSH="dsh"; else DSH="node /opt/deepseek-harness/apps/cli/lib/bin.js"; fi
$DSH --version   # 记录版本，用于兼容性判断

# 2) DSH_HOME 与正在使用的 profile（默认 web）
echo "${DSH_HOME:-$HOME/.dsh}"
ls "${DSH_HOME:-$HOME/.dsh}/profiles"        # 目录名就是 profile 名
ps -eo pid,args | grep -E "dsh.*(web|--profile)" | grep -v grep   # 看实际 boot 的 --profile

# 3) 插件源码位置（本仓库）：必须包含 prebuilt 的 client/client.js
PLUGIN_SRC=/path/to/dsh-mobile-wechat
node "$PLUGIN_SRC/tools/build.mjs" --check && echo "client bundle OK"
cat "$PLUGIN_SRC/package.json" | head -8            # name=dsh-mobile-wechat, dsh.client.platform=web

# 4) pnpm / node（profile 依赖安装用）
node -v ; pnpm --version || npx pnpm --version

# 5) 目标 profile 现状（记录，便于回滚）
PROFILE=${DSH_HOME:-$HOME/.dsh}/profiles/web
cp "$PROFILE/package.json" "/tmp/profile-package.$(date +%s).json"
grep -n "dsh-mobile-wechat" "$PROFILE/package.json" "$PROFILE/cordis.patch.yml" || echo "尚未安装"
```

判定：
- 已安装（依赖或 bundles 里已有 `dsh-mobile-wechat`）→ 走**升级**：只更新源码/版本并检查 bundles，不要重复添加。
- 未安装 → 走第 2 节。
- `client/client.js` 缺失或 `--check` 失败 → 先在源码里 `node tools/build.mjs`，再继续。

## 2. 安装（优先官方 CLI）

### 方式 A（推荐）：插件管理器 CLI

```bash
cd "$PLUGIN_SRC"
# 让 profile 依赖指向本机源码目录（link:），插件管理器会自动补 dsh.profile.bundles
$DSH plugin --profile "$PROFILE_NAME" add "link:$PLUGIN_SRC"
# 或： add "$PLUGIN_SRC" / add dsh-mobile-wechat（若已发布到 registry）
```

> `dsh plugin --profile <name> <pnpm 参数>` 等价于在 profile 目录执行 pnpm；安装后插件管理器会
> 自动把 bundle 加进 `dsh.profile.bundles`，并保留原有依赖顺序。

### 方式 B（兜底）：手工编辑 profile

`$PROFILE/package.json`：

```json
{
  "dependencies": { "dsh-mobile-wechat": "link:/abs/path/to/dsh-mobile-wechat" },
  "dsh": { "profile": { "bundles": [ "...现有条目...", "dsh-mobile-wechat" ] } }
}
```

然后：

```bash
cd "$PROFILE"
pnpm install --prefer-offline        # 生成 node_modules/dsh-mobile-wechat 链接
ls -l node_modules/dsh-mobile-wechat  # 必须是指向源码目录的 symlink
```

再次检查反重复：`$PROFILE/cordis.patch.yml` 里**不要**再有
`insert: [{ id: mobile-wechat, name: /abs/path/.../lib/index.js }]` 这样的绝对路径条目。
（包内 `cordis.patch.yml` 会由 bundle 机制自动插入 Host 条目。）

## 3. 可选依赖（没有也能用，只是少了对应 Tab）

| 功能 | 依赖插件 | 探测 |
| --- | --- | --- |
| 「技能」Tab | `dsh-skills-manager`（提供 `GET /dsh-skills-manager/api/skills`） | `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3080/dsh-skills-manager/api/skills` 期望 200 |
| 「用量」Tab | `dsh-zrc-usage`（旧名 `dsh-deepseek-usage`；提供 `GET /dsh-zrc-usage/api/overview`） | 先探测 `/dsh-zrc-usage/api/overview?range=today`，404 再试旧路径 `/dsh-deepseek-usage/api/overview?range=today` |

- 目标实例已装：无需动，插件会自动识别并显示 Tab。
- 目标实例没装：**不要强装**，直接跳过；手机端这两个 Tab 会自动隐藏（每 2.5s 与插件清单同步），其余功能完整。
- 若用户要求补装，用同样方式 `dsh plugin --profile web add link:/path/to/<plugin>`，然后重启。
- 装了但 Tab 里报错/空白：多半是第三方插件接口版本变了，按第 6 节查 network 响应，再决定适配字段。

## 4. 生效

1. **安装/升级 bundle 后需要重启 dsh web**（客户端模块图在启动时装配）。
   定位进程：`ps -eo pid,args | grep -E 'dsh.*web'`，用它的启动方（systemd / pm2 / 前台终端）重启。
   **注意**：若本 Agent 就跑在该实例里，重启会中断会话——先让用户确认或由用户执行。
2. 只改 `client/client.js` / `lib/index.js`（HMR 目录在 `cordis.patch.yml` 的 HMR root 里）时，
   通常热重载即可；**浏览器必须刷新页面**才会加载新 client bundle。
3. 手机端打开/刷新：`http://<host>:<port>/`，出现底部 5 个 Tab 即成功。
4. 如果实例启用插件开关：在「设置 → 插件」里确认 `dsh-mobile-wechat`（显示名可能被替换为「DSH 移动界面」）
   处于开启/active；关闭状态下外壳会在数秒内消失，属预期。

## 5. 验收清单（逐项打勾，缺一不可）

在手机尺寸（DevTools 390×844，或真机）检查：

- [ ] 底部 5 个 Tab：**会话 / 工作区 / 技能 / 用量 / 设置**（技能/用量缺失时见第 6 节，属依赖缺失）
- [ ] 「会话」列表能显示历史会话（有本地缓存时首屏 <2s）；点会话进入聊天页，能正常看到消息
- [ ] 聊天页能发消息（回车/发送按钮），发送后键盘收起；输入框不被键盘遮挡
- [ ] 聊天页 `⋯` 能打开原生会话菜单；`+` 能进入原生新会话页
- [ ] 聊天里的图片点开后可缩放（双指/双击，底部显示百分比）
- [ ] 消息里的文件/截图链接点开变成全屏预览页（不是“点了没反应”）
- [ ] 「工作区」分组列表正常；点组进入明细，**右滑**回到工作区列表，再右滑到「会话」
- [ ] 「技能」列表能加载；点技能进入原生编辑页；编辑页**右滑**回到技能列表（无该插件时跳过）
- [ ] 「用量」显示余额/今日消费/区间切换（今日/昨天/近7天/近30天）；无该插件时跳过
- [ ] 「设置」页可进「全部设置」；设置弹窗是**全屏手机版**（顶部横向分类胶囊），**不是** PC 两栏；右滑关闭
- [ ] 桌面窗口（>1024px 或鼠标）打开同一实例：界面与原生 DSH 完全一致（插件不生效、无 `data-dsh-wx`）
- [ ] 控制台无持续 `pageerror`；插件关闭开关后外壳数秒内隐藏、重开恢复

自动化截图（可选，需该实例的浏览器 cookie）：

```js
// /tmp/dsh-cookie.mjs —— 本机读取凭据生成临时 cookie；禁止打印 secret
import { createHash, createHmac } from 'node:crypto'
import fs from 'node:fs'
const home = process.env.DSH_HOME || `${process.env.HOME}/.dsh`
const secret = Buffer.from(
  fs.readFileSync(`${home}/.credentials.yaml`, 'utf8').match(/secret: (\S+)/u)[1]
    .replaceAll('-', '+').replaceAll('_', '/'), 'base64')
const b64u = (b) => Buffer.from(b).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '')
const authority = process.argv[2] ?? '127.0.0.1:3080'
const name = 'dsh-auth-' + b64u(createHash('sha256').update(authority).digest())
const body = b64u(Buffer.from(JSON.stringify({ version: 1, authority, issuedAt: Date.now() - 1000, expiresAt: Date.now() + 86400000 })))
console.log(`${name}=v1.${body}.${b64u(createHmac('sha256', secret).update(body).digest())}`)
```

```bash
COOKIE=$(node /tmp/dsh-cookie.mjs 127.0.0.1:3080)
node "$PLUGIN_SRC/tools/shots.mjs" "$COOKIE" /tmp/wx-shots   # 输出 01-chats…10-settings 等截图
ls /tmp/wx-shots && echo "截图已生成，逐张核对第 5 节清单"
```

> 若插件是以 registry 包安装（`node_modules/dsh-mobile-wechat` 里没有 `tools/`），跳过自动截图，
> 直接用上面的清单人工核对即可；截图脚本只用于回归，不影响安装结果。

## 6. 排查表（按现象定位）

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 手机端完全没有外壳（原生界面） | 页面未刷新 / 插件未 active / 客户端模块未装配 | 刷新页面 → 插件页确认 active → 重启 dsh web |
| 「插件」页有两个同名条目 | bundle 与绝对路径 insert 同时存在 | 删除其中之一（优先保留 bundle），重启 |
| 技能 / 用量 Tab 不出现 | 对应第三方插件未启用，或接口 404 | `curl` 探测两个 API；启用/安装对应插件；否则接受隐藏 |
| 技能/用量 Tab 出现但报“读取失败” | 第三方插件接口字段变了 | DevTools Network 看响应，适配 `loadSkills` / `loadUsage` 字段 |
| 设置弹窗是 PC 两栏 | 旧版本（<0.1.22）或 `data-dwx-settings` 未打上 | 升级到最新源码并刷新；确认 `html[data-dsh-wx]` 存在 |
| 明细页右滑无反应 | 页面未刷新、或滑得太短/太斜 | 更新到 ≥0.1.34；右滑 >20% 屏宽或快速轻扫 |
| 聊天页键盘遮挡输入框 | 浏览器不支持 `visualViewport` | 用现代 Safari/Chrome；检查 meta viewport 是否被改写 |
| 会话列表一直“同步中” | Host `session/list` 很慢（本机 10–25s） | 属正常；有本地缓存时二次进入是秒开，等首屏即可 |
| 桌面端样式被改 | 窗口触发手机断点（≤640px 或粗指针 ≤1024px） | 用桌面尺寸 >1024px 鼠标环境复核；插件只在断点内生效 |

## 7. 回滚

```bash
# A) 官方 CLI
$DSH plugin --profile "$PROFILE_NAME" remove dsh-mobile-wechat
# B) 或恢复备份的 package.json，再从 dsh.profile.bundles 删除 dsh-mobile-wechat
cp /tmp/profile-package.<ts>.json "$PROFILE/package.json"
cd "$PROFILE" && pnpm install --prefer-offline
# 最后重启 dsh web 并刷新页面
```

回滚验收：手机端回到原生 DSH 界面；`#root` 不再出现 `data-dsh-wx`；插件列表无该条目。

## 8. 把本 skill 分发到别的 DSH

本 skill 随 `dsh-mobile-wechat` 仓库发布（`skills/dsh-mobile-wechat-deploy/`）。
在目标 DSH 上二选一放好后，**新会话**的技能目录会自动发现它（或刷新技能管理页）：

```bash
# 用户级（推荐）：所有项目可用
mkdir -p "${DSH_HOME:-$HOME/.dsh}/skills"
cp -r "$PLUGIN_SRC/skills/dsh-mobile-wechat-deploy" "${DSH_HOME:-$HOME/.dsh}/skills/"
# 或项目级：<项目根>/.dsh/skills/ 下
```

放好后让目标 DSH 的 Agent 执行本 skill 即可；本 skill 不依赖本机私有脚本，所有验证步骤都可现场执行。

## 9. 汇报格式（给用户的交付说明）

1. 目标实例：DSH 版本 / `$DSH_HOME` / profile 名 / 插件版本（package.json version）；
2. 安装方式（CLI bundle / 手工 link）与是否重启；
3. 可选依赖状态（技能、用量两个 Tab 是否可用）；
4. 第 5 节验收清单结果（逐项 ✅/跳过+原因）；
5. 截图路径（如实跑过自动化）；
6. 遗留风险：DSH 大版本升级后需回归、第三方插件接口变更风险。
