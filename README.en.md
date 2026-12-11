# dsh-llm-joycode

> 中文文档：[README.md](./README.md)

Wire the credits of your locally signed-in **JoyCode CLI** into [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness).
After installing, the model picker gains a **JoyCode** group, Settings gains a **Settings → JoyCode** diagnostics page, and the sidebar gains a JoyCode panel.
Agents then run on JoyCode models, billed to **your own JoyCode account**.

```
DSH agent
  └─ ctx.llm.registerAdapter(["joycode"])        ← Host half of this plugin (index.js)
       └─ PiAiAdapter → OpenAI compatible
            └─ POST http://127.0.0.1:8319/v1/chat/completions
                 └─ joycode-shim (server.mjs in this package, auto-started by the plugin)
                      └─ https://api-ai.jd.com/api?...&sign=...   (HMAC signature + ptKey header)
                           └─ JoyCode backend (billed to your account)
```

## Features

- **JoyCode group in the model picker**: `DeepSeek-V4.1-Flash-1017`, `GLM-5.3`, `Kimi-K3.1-Pro-Highspeed`, `Qwen 3.8-Max`, `MiniMax-M3` (listed in `JOYCODE_MODELS` in `index.js`).
- **Shim auto-start**: probes `/health` first, reuses a healthy instance, only spawns its own otherwise, and kills only the process it spawned on shutdown.
- **Diagnostics page** (Settings → JoyCode, and the sidebar panel): provider registration, shim health (port / PID), host model count, and drift between the models the plugin declares and the models the shim returns. The **Probe again** button refreshes; success shows "Saved", failure shows "Refresh failed: <reason>" while keeping the previous data.
- **Credentials are read per request**: the shim re-reads `~/.joycode/config.toml` every request, so re-logging into the JoyCode CLI needs no DSH restart.
- **Does not change your default model**: the plugin only registers a provider.

## Requirements

1. DSH installed (desktop app or CLI with `dsh web`).
2. JoyCode CLI installed and **signed in**, producing a credentials file:

   | OS | File |
   |----|------|
   | macOS / Linux | `~/.joycode/config.toml` |
   | Windows | `%USERPROFILE%\.joycode\config.toml` |

   It must contain a `[model_providers.jdcloud.http_headers]` section with a `ptKey`.
3. Node.js ≥ 18 (DSH's bundled runtime is fine).

## Install

### A. Plugin manager (recommended)

1. DSH → **Settings → Plugins**;
2. Click Install and enter `github:huohongxu/dsh-llm-joycode`;
3. **Quit DSH completely and reopen it** (both halves load at startup);
4. A JoyCode section appears in Settings and a JoyCode group appears in the model picker.

### B. Command line

```bash
dsh plugin --profile desktop add github:huohongxu/dsh-llm-joycode
```

Replace `desktop` with your profile name (`desktop` for the desktop app, often `web` for `dsh web`). Restart afterwards.

### C. From a local checkout

```bash
git clone https://github.com/huohongxu/dsh-llm-joycode.git
```

Then edit `$DSH_HOME/profiles/<profile>/package.json` (`$DSH_HOME` defaults to `~/.dsh`):

```json
{
  "dependencies": {
    "dsh-llm-joycode": "file:/absolute/path/to/dsh-llm-joycode"
  },
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-llm-joycode"]
    }
  }
}
```

Run `pnpm install` in the profile directory, then restart DSH.

## Usage

1. Open a session and pick any model under the **JoyCode** group in the composer's model picker.
2. If the shim is not running yet, the plugin starts it (about a second) and requests go to `127.0.0.1:8319`.
3. **Settings → JoyCode** (or the sidebar icon) shows the current state:

   | What you see | Meaning |
   |--------------|---------|
   | Registered / Healthy | Provider mounted and shim reachable — ready to use |
   | Not registered | Provider did not register; usually `enabled: false` or a Harness version mismatch |
   | Unhealthy | Shim is down (port taken, wrong script path, missing credentials) |
   | "Declared models differ from what the shim returns" | Your account's model list changed — update `JOYCODE_MODELS` or ignore it |

## Configuration

Override defaults in the profile's `cordis.patch.yml`:

```yaml
- id: llm-joycode
  name: dsh-llm-joycode
  config:
    baseUrl: http://127.0.0.1:8319/v1   # OpenAI-compatible shim endpoint
    providerId: joycode                 # provider id shown in the picker
    displayName: JoyCode                # display name
    autoStartShim: true                 # spawn the shim on startup
    shimPath: ''                        # empty = bundled server.mjs
    enabled: true                       # false = do not register the provider
```

### Shim environment variables

`server.mjs` can also run standalone (`node server.mjs` or `npx joycode-shim`):

| Variable | Default | Purpose |
|----------|---------|---------|
| `JOYCODE_SHIM_PORT` | `8319` | Listen port |
| `JOYCODE_SHIM_HOST` | `127.0.0.1` | Listen address |
| `JOYCODE_COLOR_BASE_URL` | `https://api-ai.jd.com` | Gateway origin |
| `JOYCODE_SIGN_KEY` | built-in constant | Override when upstream rotates the key |

### Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/health` | Liveness + credential self-check |
| GET | `/v1/models` | Account model list (5-minute cache, built-in fallback) |
| POST | `/v1/chat/completions` | OpenAI-compatible; `stream` and `tools` pass through |
| GET | `/api/joycode-console/state` | Plugin diagnostics snapshot (same-origin, read-only) |
| POST | `/api/joycode-console/refresh` | Re-probe and return a snapshot |

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| Settings says Unhealthy and `/health` fails | Shim is not up. Run `node node_modules/dsh-llm-joycode/server.mjs` to see the error; if the port is taken, change the port in `baseUrl` and `JOYCODE_SHIM_PORT` |
| `JoyCode 凭据不可用：config.toml 里没有 ptKey` | Sign in to the JoyCode CLI again — credentials are re-read per request, so no restart needed |
| No JoyCode group in the picker | Not in `dsh.profile.bundles`, not restarted, or `enabled: false` |
| 502 after picking a model | Gateway unreachable: check access to `api-ai.jd.com`, or read the shim's stderr |
| Verify traffic is local | `curl http://127.0.0.1:8319/health` → `"service": "joycode-shim"` |

Set `JOYCODE_DEBUG=1` for the DSH process to log provider registration to `/tmp/dsh-joycode.log`.

## Security and privacy

- The real credential is **`ptKey`**. It is read from your local `~/.joycode/config.toml`, never stored, uploaded, or logged in full (only the first 6 characters appear).
- `JOYCODE_SIGN_KEY` is a **public protocol constant** shipped inside the JoyCode IDE client to every user; it is useless on its own. Override it with `JOYCODE_SIGN_KEY` if upstream rotates it.
- Everything stays on your machine: `DSH → local shim → api-ai.jd.com`. No third-party relay.
- Disabling the plugin removes the provider, the shim usage, the settings section, and the sidebar panel.

## Uninstall

Remove `dsh-llm-joycode` in the plugin manager, or delete it from the profile's `dependencies` and `dsh.profile.bundles`, then `pnpm install`.
Also drop the `llm-joycode` entry from `cordis.patch.yml` and `node_modules/dsh-llm-joycode` if you installed it manually.

## Development

| File | Role |
|------|------|
| `index.js` | Host half: registers the provider, spawns the shim, serves `/api/joycode-console` |
| `client.js` | Web half: `settings.section` page, `sidebar.panellist` row and `main` panel |
| `server.mjs` | joycode-shim: OpenAI-compatible relay with request signing |
| `cordis.patch.yml` | Inserts the plugin as `llm-joycode` into the profile loader tree |
| `locale/*.json` | Marketplace title and description |

## License

[MIT](./LICENSE)
