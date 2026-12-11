# dsh-llm-joycode

> English documentation: [README.en.md](./README.en.md)

把本机已登录的 **JoyCode CLI** 的账号额度接进 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness)：模型选择器里多出一个 **JoyCode** 分组，
设置里有 **设置 → JoyCode** 诊断页，左侧栏也有一个面板。装好之后，DSH 里的 agent 就能用 JoyCode 的模型跑，**消耗的是你 JoyCode 账号里的额度**。

```
DSH agent
  └─ ctx.llm.registerAdapter(["joycode"])        ← 本插件的 Host 半身（index.js）
       └─ PiAiAdapter → OpenAI 兼容
            └─ POST http://127.0.0.1:8319/v1/chat/completions
                 └─ joycode-shim（本包内的 server.mjs，插件启动时自动拉起）
                      └─ https://api-ai.jd.com/api?...&sign=...   （HMAC 签名 + ptKey 头）
                           └─ JoyCode 后端（按你账号的额度计费）
```

## 功能

- **模型选择器里的 JoyCode 分组**：`DeepSeek-V4.1-Flash-1017`、`GLM-5.3`、`Kimi-K3.1-Pro-Highspeed`、`Qwen 3.8-Max`、`MiniMax-M3`（在 `index.js` 的 `JOYCODE_MODELS` 里维护）。
- **自动拉起 shim**：插件启动时先探 `/health`，端口上已有健康实例就复用，没有才拉起，退出时只关自己拉起的那个进程。
- **诊断页（设置 → JoyCode / 左侧栏面板）**：一眼看到 provider 是否注册、shim 是否健康（端口 / PID）、host 侧模型数量，以及「插件声明的模型 ↔ shim 实际返回的模型」是否漂移；「重新探测」按钮手动刷新，成功显示「已保存」，失败显示「刷新失败：原因」并保留上一次的数据。
- **凭据每次请求现读**：shim 每次请求都重新读 `~/.joycode/config.toml`，重新登录 JoyCode CLI 后不用重启 DSH。
- **不改变默认模型**：插件只注册 provider，不会动你 profile 里的默认模型选择。

## 前提

1. 已安装 **DSH**（桌面版或 CLI 均可，`dsh web` 有界面）。
2. 已安装并**登录过 JoyCode CLI**，且存在凭据文件：

   | 系统 | 凭据文件 |
   |------|----------|
   | macOS / Linux | `~/.joycode/config.toml` |
   | Windows | `%USERPROFILE%\.joycode\config.toml` |

   文件里需要有 `[model_providers.jdcloud.http_headers]` 这一段，且含 `ptKey`。没有的话先跑一次 JoyCode CLI 登录。
3. Node.js ≥ 18（DSH 自带的运行时即可，插件会用 DSH 的 Node 拉起 shim）。

## 安装

### 方式 A：插件管理器（推荐）

1. 打开 DSH → **设置 → 插件**；
2. 点「安装」，填 `github:huohongxu/dsh-llm-joycode`；
3. 装完**完全退出 DSH 再打开**（Host 与客户端两半都在启动时装载）；
4. 设置里出现 **JoyCode** 一页，输入框的模型选择器里出现 **JoyCode** 分组，即安装成功。

### 方式 B：命令行

```bash
dsh plugin --profile desktop add github:huohongxu/dsh-llm-joycode
```

把 `desktop` 换成你的 profile 名（桌面版默认 `desktop`，`dsh web` 常见 `web`）。装完同样要重启。

### 方式 C：本地目录（改代码 / 离线安装）

```bash
git clone https://github.com/huohongxu/dsh-llm-joycode.git
```

然后编辑 `$DSH_HOME/profiles/<profile>/package.json`（`$DSH_HOME` 默认 `~/.dsh`）：

```json
{
  "dependencies": {
    "dsh-llm-joycode": "file:/绝对路径/dsh-llm-joycode"
  },
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-llm-joycode"]
    }
  }
}
```

在 profile 目录执行一次 `pnpm install`，重启 DSH。

## 使用

1. 打开任意会话，在输入框的**模型选择器**里选 **JoyCode** 分组下的任意模型；
2. 第一次选中时若 shim 还没起，插件会自动拉起（约 1 秒），之后请求直接走本地 `8319`；
3. 想知道当前链路是否正常，看 **设置 → JoyCode**（或左侧栏的 JoyCode 图标）：

   | 看到什么 | 含义 |
   |----------|------|
   | 已注册 / 正常 | provider 已挂上、shim 健康，可以直接用 |
   | 未注册 | provider 没注册成功，通常是因为配置里 `enabled: false`，或 Harness 版本不兼容 |
   | 异常 | shim 没起来（端口被占 / 脚本路径不对 / 凭据缺失），看下一节排查 |
   | 「插件声明的模型与 shim 实际返回不一致」 | 账号可用模型变了，按提示改 `index.js` 里的 `JOYCODE_MODELS`，或忽略（不影响已列出的模型） |

## 配置

插件配置写在 profile 的 `cordis.patch.yml`（同名 id 会覆盖默认值）：

```yaml
- id: llm-joycode
  name: dsh-llm-joycode
  config:
    baseUrl: http://127.0.0.1:8319/v1   # shim 的 OpenAI 兼容地址
    providerId: joycode                 # 模型选择器里的 provider id
    displayName: JoyCode                # 显示名
    autoStartShim: true                 # 启动时自动拉起 shim
    shimPath: ''                        # 留空用包内 server.mjs，也可指向自己的脚本
    enabled: true                       # 关掉后不注册 provider
```

### shim 的环境变量

`server.mjs` 也支持单独运行（`node server.mjs` 或 `npx joycode-shim`），它读这些环境变量：

| 变量 | 默认 | 说明 |
|------|------|------|
| `JOYCODE_SHIM_PORT` | `8319` | 监听端口 |
| `JOYCODE_SHIM_HOST` | `127.0.0.1` | 监听地址 |
| `JOYCODE_COLOR_BASE_URL` | `https://api-ai.jd.com` | 网关 origin |
| `JOYCODE_SIGN_KEY` | 内置常量 | 上游轮换签名密钥时覆盖 |

### 端点

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/health` | 探活 + 凭据自检，返回 `service: joycode-shim` |
| GET | `/v1/models` | 账号可见模型列表（5 分钟缓存，失败回落内置列表） |
| POST | `/v1/chat/completions` | OpenAI 兼容，支持 `stream`、`tools` 原样透传 |

插件另外注册了两个同源诊断接口（给设置页用，无鉴权、只读）：

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/joycode-console/state` | 当前状态快照 |
| POST | `/api/joycode-console/refresh` | 重新探测并返回快照 |

## 故障排查

| 现象 | 原因 / 处理 |
|------|-------------|
| 设置页显示「异常」，`/health` 打不开 | shim 没起来。手动跑 `node node_modules/dsh-llm-joycode/server.mjs` 看报错；端口被占就改 `baseUrl` 里的端口并同步 `JOYCODE_SHIM_PORT` |
| `JoyCode 凭据不可用：config.toml 里没有 ptKey` | JoyCode CLI 没登录或登录态失效，重新登录一次即可（shim 每次请求现读，**不用重启 DSH**） |
| 模型选择器里没有 JoyCode | 插件没装进 profile 的 `bundles`，或装完没重启；也可能是 `enabled: false` |
| 选模型后报 502 | 网关请求失败：确认本机网络能访问 `api-ai.jd.com`，或看 shim 的 stderr |
| 想确认是否真的走本地 | `curl http://127.0.0.1:8319/health`，返回 `"service": "joycode-shim"` 即是 |

排查日志：给 DSH 进程设置 `JOYCODE_DEBUG=1` 后，插件会把注册过程写到 `/tmp/dsh-joycode.log`。

## 安全与隐私

- 真正的凭据是 **`ptKey`**，只从你本机的 `~/.joycode/config.toml` 读取，**不落库、不上传、不写日志**（日志里只出现前 6 位）。
- 内置的 `JOYCODE_SIGN_KEY` 是 JoyCode IDE 客户端里的**公开协议常量**，随客户端分发给每个用户，单独拿到它发不出有效请求；上游轮换时用 `JOYCODE_SIGN_KEY` 覆盖。
- 请求链路全部在本机：`DSH → 本机 shim → api-ai.jd.com`，插件不经过任何第三方中转。
- 关闭插件（`enabled: false` 或在插件管理器里禁用）后，provider、shim、设置页与侧栏面板一起消失。

## 卸载

- 插件管理器里移除 `dsh-llm-joycode`；或从 profile 的 `dependencies` 与 `dsh.profile.bundles` 里删掉它，再 `pnpm install`。
- 手动清理时注意：`node_modules/dsh-llm-joycode` 与 `cordis.patch.yml` 里的 `llm-joycode` 条目一起删。

## 开发

```bash
git clone https://github.com/huohongxu/dsh-llm-joycode.git
# 改完用「方式 C」把 profile 指向本地目录，重启 DSH 验证
```

| 文件 | 作用 |
|------|------|
| `index.js` | Host 半身：注册 provider、拉起 shim、`/api/joycode-console` 诊断接口 |
| `client.js` | Web 半身：`settings.section` 设置页、`sidebar.panellist` + `main` 侧栏面板 |
| `server.mjs` | joycode-shim：OpenAI 兼容中转 + 签名 |
| `cordis.patch.yml` | 把插件以 `llm-joycode` 这个 id 插进 profile 的 loader 树 |
| `locale/*.json` | 插件市场里的标题与描述 |

## License

[MIT](./LICENSE)
