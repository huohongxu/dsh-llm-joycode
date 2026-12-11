/**
 * dsh-llm-joycode — 把 JoyCode（本机 JoyCode CLI 的账号额度）注册成 DSH 模型供应商。
 *
 * 链路：DSH → 本插件 → 本地 joycode-shim（OpenAI 兼容，默认 127.0.0.1:8319）→ api-ai.jd.com
 * 插件启动时会自动拉起 shim（端口已有健康实例则复用），退出时关闭自己拉起的进程。
 */
import { appendFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import z from '@deepseek-ai/schemastery';
import { createProvider } from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { PiAiAdapter } from '@deepseek-ai/dsh-llm-pi-ai';
import { resolveRetryPolicy } from '@deepseek-ai/dsh-llm';

export const name = 'dsh-llm-joycode';
export const inject = ['llm'];

const STREAM_IDLE_TIMEOUT_MS = 300_000;
const NO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const REQUEST_IMAGE_BUDGETS = {
  maxRequestImageBytes: 20_971_520,
  requestImagePixelBudget: 4_194_304,
  requestImageMaxBytes: 1_048_576,
};
const INERT_AUTH = {
  credentials: {
    async read() {},
    async list() {
      return [];
    },
    async modify() {
      throw new Error('dsh-llm-joycode: the joycode route has no pi-ai credential lifecycle');
    },
    async delete() {},
  },
  authContext: {
    async env() {},
    async fileExists() {
      return false;
    },
  },
};

/** 与本机账号实际可用的模型保持一致（可用 /v1/models 复核）。 */
const JOYCODE_MODELS = [
  { id: 'DeepSeek-V4.1-Flash-1017-agent', name: 'DeepSeek-V4.1-Flash-1017', reasoning: true, vision: true },
  { id: 'GLM-5.3-agent', name: 'GLM-5.3', reasoning: true, vision: false },
  { id: 'Kimi-K3.1-agent', name: 'Kimi-K3.1-Pro-Highspeed', reasoning: true, vision: true },
  { id: 'Qwen-3.8-Max-agent', name: 'Qwen 3.8-Max', reasoning: true, vision: true },
  { id: 'MiniMax-M3-agent', name: 'MiniMax-M3', reasoning: true, vision: true },
];

export const Config = z.object({
  baseUrl: z.string().description('joycode-shim 的 OpenAI 兼容地址').default('http://127.0.0.1:8319/v1'),
  providerId: z.string().description('Provider id shown to DSH').default('joycode'),
  displayName: z.string().description('Provider display name').default('JoyCode'),
  autoStartShim: z.boolean().description('插件启动时自动拉起 joycode-shim').default(true),
  shimPath: z.string().description('shim 脚本路径，留空用包内 server.mjs').default(''),
  enabled: z.boolean().description('Register the provider').default(true),
});

function originOf(baseUrl) {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return 'http://127.0.0.1:8319';
  }
}

async function shimHealthy(baseUrl) {
  try {
    const r = await fetch(`${originOf(baseUrl)}/health`, { signal: AbortSignal.timeout(1500) });
    if (!r.ok) return false;
    const j = await r.json();
    return j?.service === 'joycode-shim';
  } catch {
    return false;
  }
}

function startShim(baseUrl, shimPath) {
  const script = shimPath || fileURLToPath(new URL('./server.mjs', import.meta.url));
  const port = String(new URL(baseUrl).port || '8319');
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JOYCODE_SHIM_PORT: port },
    stdio: 'ignore',
    detached: false,
  });
  child.on('error', () => {});
  return child;
}

/** 排查用日志：只有设置了 JOYCODE_DEBUG 才写 /tmp/dsh-joycode.log。 */
function diag(line) {
  if (!process.env.JOYCODE_DEBUG) return;
  try {
    appendFileSync('/tmp/dsh-joycode.log', `${new Date().toISOString()} ${line}\n`);
  } catch { /* ignore */ }
}

export function apply(ctx, config) {
  diag(`apply start pid=${process.pid}`);
  const settings = {
    baseUrl: (config.baseUrl ?? 'http://127.0.0.1:8319/v1').replace(/\/+$/, ''),
    providerId: config.providerId ?? 'joycode',
    displayName: config.displayName ?? 'JoyCode',
    autoStartShim: config.autoStartShim !== false,
    shimPath: config.shimPath ?? '',
    enabled: config.enabled !== false,
  };

  if (!settings.enabled) return;

  let child = null;
  if (settings.autoStartShim) {
    shimHealthy(settings.baseUrl).then((ok) => {
      if (!ok) {
        child = startShim(settings.baseUrl, settings.shimPath);
        ctx.logger?.info?.(`dsh-llm-joycode: started joycode-shim (pid ${child.pid})`);
      }
    });
    try {
      ctx.effect(() => () => {
        if (child && !child.killed) child.kill();
      });
    } catch { /* no effect scope */ }
  }

  const buildModels = () =>
    JOYCODE_MODELS.map((m) => ({
      id: m.id,
      name: m.name,
      api: 'openai-completions',
      provider: settings.providerId,
      baseUrl: settings.baseUrl,
      input: m.vision ? ['text', 'image'] : ['text'],
      reasoning: m.reasoning,
      cost: NO_COST,
      contextWindow: 200_000,
      maxTokens: 64_000,
      compat: { maxTokensField: 'max_tokens' },
    }));

  const provider = {
    ...createProvider({
      id: settings.providerId,
      name: settings.displayName,
      auth: {
        apiKey: {
          name: 'JoyCode shim key',
          async resolve() {
            return { auth: { apiKey: 'joycode-shim' }, source: 'joycode-shim' };
          },
        },
      },
      models: buildModels(),
      api: openAICompletionsApi(),
    }),
    getModels: () => buildModels(),
  };

  const profile = {
    provider: settings.providerId,
    displayName: settings.displayName,
    streamIdleTimeoutMs: STREAM_IDLE_TIMEOUT_MS,
    retryPolicy: resolveRetryPolicy(undefined, 'dsh-llm-joycode retryPolicy'),
    configuredMaxTokens: new Map(),
    modelErrors: new Map(),
    ...REQUEST_IMAGE_BUDGETS,
    piProvider: provider,
  };

  const profiles = new Map([[settings.providerId, profile]]);
  const adapter = new PiAiAdapter({
    profiles: () => profiles,
    auth: INERT_AUTH,
    resolveApiKey: async () => 'joycode-shim',
  });

  let release;
  try {
    release = ctx.llm.registerAdapter([settings.providerId], adapter);
    diag(`registered ${settings.providerId}; providers=${JSON.stringify(ctx.llm.listProviders?.() ?? null)}`);
  } catch (error) {
    diag(`registerAdapter FAILED: ${error?.code ?? ''} ${error?.message ?? error}`);
    throw error;
  }
  Promise.resolve()
    .then(() => adapter.listModels(settings.providerId))
    .then((models) => diag(`listModels ok count=${models.length}`))
    .catch((error) => diag(`listModels FAILED: ${error?.message ?? error}`));
  try {
    ctx.effect(() => () => release());
  } catch {
    release();
  }

  ctx.logger?.info?.(
    `dsh-llm-joycode: registered provider "${settings.providerId}" (${JOYCODE_MODELS.length} models) -> ${settings.baseUrl}`,
  );

  // 侧栏面板的数据源。webServer 是可选能力：没有 Web 载体的组合只是少了界面。
  ctx.inject(['webServer'], (webCtx) => {
    const origin = originOf(settings.baseUrl);
    const sendJson = (response, status, payload) => {
      const body = JSON.stringify(payload);
      response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(body),
      });
      response.end(body);
    };

    const probe = async () => {
      let health = { healthy: false };
      try {
        const r = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) {
          const j = await r.json();
          health = { healthy: j?.service === 'joycode-shim', service: j?.service ?? null };
        }
      } catch { /* shim 未启动 */ }

      let shimModels = [];
      try {
        const r = await fetch(`${origin}/v1/models`, { signal: AbortSignal.timeout(3000) });
        if (r.ok) {
          const j = await r.json();
          shimModels = (j?.data ?? []).map((m) => m?.id).filter((id) => typeof id === 'string');
        }
      } catch { /* 忽略：面板会显示 drift */ }

      const providers = ctx.llm.listProviders?.() ?? [];
      const registered = providers.some((p) => p.id === settings.providerId);
      let hostModelCount = 0;
      let hostModelsError;
      try {
        hostModelCount = (await ctx.llm.listModels(settings.providerId)).length;
      } catch (error) {
        hostModelsError = error instanceof Error ? error.message : String(error);
      }

      return {
        provider: settings.providerId,
        displayName: settings.displayName,
        baseUrl: settings.baseUrl,
        registered,
        providers: providers.map((p) => p.id),
        hostModelCount,
        ...(hostModelsError === undefined ? {} : { hostModelsError }),
        shim: { ...health, pid: child?.pid ?? null },
        shimModels,
        models: JOYCODE_MODELS.map((m) => ({ id: m.id, name: m.name, vision: m.vision, reasoning: m.reasoning })),
      };
    };

    const handler = async (request, response) => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      const path = url.pathname.replace('/api/joycode-console', '').replace(/\/+$/, '') || '/';
      const method = request.method ?? 'GET';
      try {
        if (method === 'GET' && path === '/state') {
          sendJson(response, 200, { ok: true, data: await probe() });
          return;
        }
        if (method === 'POST' && path === '/refresh') {
          sendJson(response, 200, { ok: true, data: await probe() });
          return;
        }
        sendJson(response, 404, { ok: false, error: `未知接口：${method} ${path}` });
      } catch (error) {
        sendJson(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    };

    webCtx.effect(
      () => webCtx.webServer.register({ kind: 'prefix', path: '/api/joycode-console', handler }),
      'dsh-llm-joycode: console api',
    );
  });
}
