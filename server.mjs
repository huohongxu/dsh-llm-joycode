#!/usr/bin/env node
/**
 * joycode-shim — 把本机 JoyCode CLI 的账号额度暴露成 OpenAI 兼容接口。
 *
 * 凭据来源（每次请求现读，重登后免重启）：
 *   ~/.joycode/config.toml  [model_providers.jdcloud.http_headers] ptKey / loginType / tenant
 *
 * 上游：https://api-ai.jd.com/api?appid=joycode_ide&functionId=chat_completions&t=..&sign=..
 * 签名：把 {appid, functionId, t} 排序后取非空值用 & 连接，HMAC-SHA256（IDE 内置协议常量）。
 *
 * 端点：GET /health、GET /v1/models、POST /v1/chat/completions（stream/non-stream，tools 原样透传）
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const PORT = Number(process.env.JOYCODE_SHIM_PORT || 8319);
const HOST = process.env.JOYCODE_SHIM_HOST || '127.0.0.1';
const CONFIG_PATH = join(homedir(), '.joycode', 'config.toml');

const APPID = 'joycode_ide';
const SIGN_KEY = process.env.JOYCODE_SIGN_KEY || '0691a3f0b37b4a85aeb63ad0fc7db3ed';
const GATEWAY = process.env.JOYCODE_COLOR_BASE_URL || 'https://api-ai.jd.com';

const log = (...a) => process.stderr.write(`[joycode-shim ${new Date().toISOString()}] ${a.join(' ')}\n`);

// ---------------------------------------------------------------- credentials
function readCreds() {
  const raw = readFileSync(CONFIG_PATH, 'utf8');
  const section = raw.slice(raw.indexOf('[model_providers.jdcloud'));
  const pick = (k) => {
    const m = section.match(new RegExp(`${k}\\s*=\\s*"([^"]*)"`));
    return m ? m[1] : '';
  };
  const ptKey = pick('ptKey');
  if (!ptKey) throw new Error('config.toml 里没有 ptKey（先登录 JoyCode CLI）');
  return {
    ptKey,
    loginType: pick('loginType') || 'PIN_JD_CLOUD',
    tenant: pick('tenant'),
  };
}

function signQuery(functionId, extra = {}) {
  const merged = { ...extra, appid: APPID, functionId, t: Date.now() };
  const h = Object.keys(merged)
    .sort()
    .map((k) => merged[k])
    .filter((v) => v !== '' && v !== undefined && v !== null)
    .join('&');
  return { ...merged, sign: crypto.createHmac('sha256', SIGN_KEY).update(h).digest('hex') };
}

function gatewayUrl(functionId, extra = {}) {
  const u = new URL('/api', GATEWAY);
  for (const [k, v] of Object.entries(signQuery(functionId, extra))) {
    u.searchParams.append(k, String(v));
  }
  return u.toString();
}

function upstreamHeaders(c) {
  return {
    'content-type': 'application/json; charset=UTF-8',
    ptKey: c.ptKey,
    loginType: c.loginType,
    ...(c.tenant ? { tenant: encodeURIComponent(c.tenant) } : {}),
  };
}

// ---------------------------------------------------------------- models
let modelCache = { at: 0, models: [] };
const FALLBACK_MODELS = [
  { id: 'GLM-5.3-agent', name: 'GLM-5.3', vision: false },
  { id: 'Kimi-K3.1-agent', name: 'Kimi-K3.1-Pro-Highspeed', vision: true },
  { id: 'DeepSeek-V4.1-Flash-1017-agent', name: 'DeepSeek-V4.1-Flash-1017', vision: true },
  { id: 'Qwen-3.8-Max-agent', name: 'Qwen 3.8-Max', vision: true },
  { id: 'MiniMax-M3-agent', name: 'MiniMax-M3', vision: true },
];

async function listModels() {
  if (Date.now() - modelCache.at < 5 * 60_000 && modelCache.models.length) return modelCache.models;
  try {
    const c = readCreds();
    const r = await fetch(gatewayUrl('joycode_modelList'), {
      method: 'POST',
      headers: upstreamHeaders(c),
      body: '{}',
      signal: AbortSignal.timeout(10_000),
    });
    const j = await r.json();
    const rows = Array.isArray(j?.data) ? j.data : [];
    const models = rows
      .filter((m) => m.chatApiModel && !m.hidden)
      .map((m) => ({
        id: m.chatApiModel,
        name: m.label || m.chatApiModel,
        vision: Array.isArray(m.features) && m.features.includes('vision'),
        contextWindow: m.maxTotalTokens || 200_000,
        maxTokens: m.respMaxTokens || 64_000,
      }));
    if (models.length) modelCache = { at: Date.now(), models };
    return models.length ? models : FALLBACK_MODELS;
  } catch (e) {
    log('model list failed:', e?.message);
    return FALLBACK_MODELS;
  }
}

// ---------------------------------------------------------------- http helpers
function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function sendError(res, status, message, type = 'upstream_error', code = null) {
  sendJson(res, status, { error: { message: String(message), type, code, param: null } });
}

async function readBody(req, limit = 32 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) throw new Error('request body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function resolveModel(models, requested) {
  if (!requested) return models[0]?.id;
  const hit = models.find((m) => m.id === requested);
  if (hit) return hit.id;
  const lower = String(requested).toLowerCase();
  const alias = models.find((m) => m.name.toLowerCase() === lower || m.id.toLowerCase() === lower);
  return alias ? alias.id : requested;
}

// ---------------------------------------------------------------- chat
async function chat(req, res) {
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch (e) {
    return sendError(res, 400, `invalid JSON body: ${e.message}`, 'invalid_request_error');
  }
  if (!Array.isArray(payload.messages) || !payload.messages.length) {
    return sendError(res, 400, "missing 'messages'", 'invalid_request_error');
  }

  let creds;
  try {
    creds = readCreds();
  } catch (e) {
    return sendError(res, 503, `JoyCode 凭据不可用：${e.message}`);
  }

  const models = await listModels();
  const model = resolveModel(models, payload.model);

  // 原样透传 messages / tools / tool_choice / reasoning 等，只统一 model 与上限字段。
  const upstreamBody = {
    ...payload,
    model,
    stream: payload.stream === true,
    ...(payload.max_tokens || payload.max_completion_tokens
      ? {}
      : { max_tokens: model === 'DeepSeek-V4.1-Flash-1017-agent' ? 64000 : 8192 }),
  };
  delete upstreamBody.max_completion_tokens;

  let upstream;
  try {
    upstream = await fetch(gatewayUrl('chat_completions'), {
      method: 'POST',
      headers: upstreamHeaders(creds),
      body: JSON.stringify(upstreamBody),
      signal: AbortSignal.any([AbortSignal.timeout(600_000), reqAbort(req)]),
    });
  } catch (e) {
    return sendError(res, 502, `JoyCode 网关请求失败：${e.message}`);
  }

  const ctype = upstream.headers.get('content-type') || '';

  // 非流式：网关即使出错也返回 200 + JSON error，这里转成 HTTP 错误码。
  if (!upstreamBody.stream) {
    const text = await upstream.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    if (json?.error) return sendError(res, 502, json.error.message || JSON.stringify(json.error));
    if (!upstream.ok) return sendError(res, upstream.status, text.slice(0, 500));
    res.writeHead(200, { 'content-type': ctype || 'application/json; charset=utf-8' });
    return res.end(text);
  }

  // 流式：先看一眼首块。JoyCode 网关在「账号没有模型权限」这类业务错误上
  // 会返回 HTTP 200 + text/event-stream，但 body 其实是一整段 JSON
  // （{"error":{"code":"AI_GRAY_ACCESS_DENIED",...}}），不是 SSE。
  // 直接透传会让客户端收到一个永远等不到 finish_reason 的空流，
  // 上层只会报「Stream ended without finish_reason」，真正的原因被吞掉。
  if (!upstream.ok || !upstream.body) {
    const text = await upstream.text().catch(() => '');
    return sendError(res, upstream.status || 502, text.slice(0, 500));
  }
  const reader = upstream.body.getReader();
  const onClose = () => reader.cancel().catch(() => {});
  res.on('close', onClose);

  let first;
  try {
    first = await reader.read();
  } catch (e) {
    res.off('close', onClose);
    return sendError(res, 502, `JoyCode 网关流读取失败：${e?.message ?? e}`);
  }

  // 首块不是 SSE（不以 data:/event:/id:/: 开头）且能解析出 error，按上游错误处理。
  const head = first.done ? '' : Buffer.from(first.value).toString('utf8').trimStart();
  if (head !== '' && !/^(data|event|id|retry|:)/.test(head)) {
    // 剩下的字节仍要从同一个 reader 取：`upstream.body` 已被它锁定。
    const tail = [];
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        tail.push(Buffer.from(value));
      }
    } catch { /* 读不全也不影响报错 */ }
    res.off('close', onClose);
    const text = `${head}${Buffer.concat(tail).toString('utf8')}`;
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    const error = json?.error;
    if (error !== undefined && error !== null) {
      const code = typeof error.code === 'string' ? error.code : null;
      return sendError(res, 502, error.message || JSON.stringify(error), 'upstream_error', code);
    }
    return sendError(res, 502, text.slice(0, 500));
  }

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  try {
    if (!first.done) res.write(first.value);
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(value)) await new Promise((r) => res.once('drain', r));
    }
  } catch (e) {
    log('stream relay error:', e?.message);
  } finally {
    res.off('close', onClose);
    res.end();
  }
}

function reqAbort(req) {
  const ac = new AbortController();
  req.on('aborted', () => ac.abort());
  return ac.signal;
}

// ---------------------------------------------------------------- server
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'authorization,content-type',
    });
    return res.end();
  }

  if (url.pathname === '/health' || url.pathname === '/') {
    let ok = true, note = '';
    let models = [];
    try {
      const c = readCreds();
      ok = Boolean(c.ptKey);
      models = await listModels();
      note = `ptKey ${c.ptKey.slice(0, 6)}… tenant=${c.tenant}`;
    } catch (e) {
      ok = false;
      note = e.message;
    }
    return sendJson(res, 200, { status: ok ? 'ok' : 'degraded', service: 'joycode-shim', configured: ok, models: models.length, note });
  }

  if (req.method === 'GET' && url.pathname === '/v1/models') {
    const models = await listModels();
    return sendJson(res, 200, {
      object: 'list',
      data: models.map((m) => ({ id: m.id, object: 'model', created: 0, owned_by: 'joycode' })),
    });
  }

  if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
    return chat(req, res);
  }

  return sendError(res, 404, `unknown route ${req.method} ${url.pathname}`, 'not_found_error');
});

server.listen(PORT, HOST, () => {
  log(`listening on http://${HOST}:${PORT} | gateway ${GATEWAY}`);
  try {
    const c = readCreds();
    log(`credentials ok: tenant=${c.tenant} ptKey=${c.ptKey.slice(0, 6)}…`);
  } catch (e) {
    log(`WARN credentials: ${e.message}`);
  }
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => server.close(() => process.exit(0)));
}
