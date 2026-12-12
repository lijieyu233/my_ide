// ai-service.js —— AI 助手服务（主进程）：OpenAI 兼容 + Anthropic Messages 双协议流式对话
// 支持流式 SSE、推理思考片段、Prompt Caching 统计、429/5xx/提前 EOF 指数退避重试与模型列表拉取
// API Key 只在主进程内存中经过，错误信息严格脱敏

const requests = new Map();

// fetcher 注入 Electron net.fetch（走系统代理；llm:chat 同款）
let fetcher = null;
function init(net) { fetcher = (u, opts) => net.fetch(u, opts); }

const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);
const THINKING_BUDGETS = Object.freeze({ low: 2048, medium: 8192, high: 16384 });
const VALID_REASONING_EFFORTS = new Set(['low', 'medium', 'high']);

// 常见模型上下文窗口匹配表（有序：越具体越靠前）
const MODEL_CONTEXT_RULES = [
  [/gpt-4\.1|gemini-3|gemini-2|gemini-1\.5/i, 1000000],
  [/claude-sonnet-4|claude-opus-4|claude-haiku-4|claude-3[.-]7|claude-3[.-]5|claude/i, 200000],
  [/gpt-4o|gpt-4-turbo|(?:^|\/)o[134](?:$|[-._])|deepseek|qwen|glm-4|moonshot|kimi/i, 128000],
];

function getModelContextWindow(model, customWindow) {
  if (Number.isSafeInteger(customWindow) && customWindow > 0) return customWindow;
  const name = String(model || '').trim().toLowerCase();
  if (!name) return 64000;
  for (const [pattern, size] of MODEL_CONTEXT_RULES) {
    if (pattern.test(name)) return size;
  }
  return 64000;
}

function supportsReasoning(model, protocol) {
  const name = String(model || '').trim().toLowerCase();
  if (!name) return false;
  if (/deepseek.*(?:r1|reasoner)|(?:^|[\/_-])r1(?:$|[-._])|reasoner/i.test(name)) return true;
  if (/(?:^|\/)o[134](?:$|[-._])|gpt-5/i.test(name)) return true;
  if (/claude-(?:3[.-]7|sonnet-4|opus-4|haiku-4|4)/i.test(name)) return true;
  if (/gemini-(?:2\.5|3)|thinking/i.test(name)) return true;
  if (/qwen-?3|qwq/i.test(name)) return true;
  if (protocol === 'anthropic' && /claude-.*-4/i.test(name)) return true;
  return false;
}

function normalizeBaseUrl(cfg) {
  return String((cfg && (cfg.baseUrl || cfg.apiUrl)) || '').trim().replace(/\/+$/, '');
}

function resolveProtocol(cfg) {
  const explicit = String((cfg && cfg.protocol) || '').trim().toLowerCase();
  if (explicit === 'anthropic' || explicit === 'anthropic-messages') return 'anthropic';
  if (explicit === 'openai' || explicit === 'chat-completions') return 'openai';
  // auto 或未指定时按 URL / 模型特征自动判定
  const base = normalizeBaseUrl(cfg).toLowerCase();
  const model = String((cfg && cfg.model) || '').trim().toLowerCase();
  if (base.includes('anthropic.com') || /\/v1\/messages$/i.test(base) || model.startsWith('claude-')) {
    return 'anthropic';
  }
  return 'openai';
}

function resolveEndpoint(cfg, protocol, kind = 'chat') {
  const base = normalizeBaseUrl(cfg);
  if (!base) return '';
  if (protocol === 'anthropic') {
    if (kind === 'models') {
      if (/\/v1\/messages$/i.test(base)) return base.replace(/\/messages$/i, '/models');
      if (/\/v1\/models$/i.test(base)) return base;
      if (/\/v1$/i.test(base)) return base + '/models';
      return base + '/v1/models';
    }
    if (/\/v1\/messages$/i.test(base)) return base;
    if (/\/v1$/i.test(base)) return base + '/messages';
    return base + '/v1/messages';
  }
  if (kind === 'models') {
    if (/\/chat\/completions$/i.test(base)) return base.replace(/\/chat\/completions$/i, '/models');
    if (/\/models$/i.test(base)) return base;
    return base + '/models';
  }
  if (/\/chat\/completions$/i.test(base)) return base;
  return base + '/chat/completions';
}

function normalizeEffort(cfg) {
  const raw = String((cfg && cfg.reasoningEffort) || '').trim().toLowerCase();
  return VALID_REASONING_EFFORTS.has(raw) ? raw : '';
}

function parseDataUrl(url) {
  const m = /^data:([^;,]+);base64,(.+)$/i.exec(String(url || '').trim());
  if (!m) return null;
  return { media_type: m[1], data: m[2] };
}

function convertContentBlockToAnthropic(block) {
  if (block == null) return null;
  if (typeof block === 'string') return { type: 'text', text: block };
  if (typeof block !== 'object') return { type: 'text', text: String(block) };
  if (block.type === 'text') return { type: 'text', text: String(block.text ?? '') };
  if (block.type === 'image') return block;
  if (block.type === 'image_url') {
    const rawUrl = typeof block.image_url === 'string' ? block.image_url : block.image_url?.url;
    const parsed = parseDataUrl(rawUrl);
    if (parsed) return { type: 'image', source: { type: 'base64', media_type: parsed.media_type, data: parsed.data } };
    if (rawUrl) return { type: 'image', source: { type: 'url', url: String(rawUrl) } };
    return null;
  }
  if (block.type === 'thinking' || block.type === 'redacted_thinking' || block.type === 'tool_use' || block.type === 'tool_result') {
    return { ...block };
  }
  return { type: 'text', text: JSON.stringify(block) };
}

function parseToolInput(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return {};
}

// 将 OpenAI 风格消息数组转换为 Anthropic Messages API 所需的 { system, messages }
function convertMessagesToAnthropic(messages) {
  const systemBlocks = [];
  const rawTurns = [];

  for (const m of (Array.isArray(messages) ? messages : [])) {
    if (!m || typeof m !== 'object') continue;
    const role = String(m.role || '').toLowerCase();

    if (role === 'system') {
      if (typeof m.content === 'string') {
        if (m.content) systemBlocks.push({ type: 'text', text: m.content });
      } else if (Array.isArray(m.content)) {
        for (const item of m.content) {
          const text = typeof item === 'string' ? item : (item && typeof item.text === 'string' ? item.text : '');
          if (text) systemBlocks.push({ type: 'text', text });
        }
      }
      continue;
    }

    if (role === 'tool') {
      const content = typeof m.content === 'string'
        ? m.content
        : Array.isArray(m.content)
          ? m.content.map(convertContentBlockToAnthropic).filter(Boolean)
          : JSON.stringify(m.content ?? '');
      const block = {
        type: 'tool_result',
        tool_use_id: String(m.tool_call_id || m.tool_use_id || ''),
        content,
      };
      if (m.is_error) block.is_error = true;
      rawTurns.push({ role: 'user', content: [block] });
      continue;
    }

    if (role === 'assistant') {
      const blocks = [];
      if (Array.isArray(m.reasoningBlocks)) {
        for (const rb of m.reasoningBlocks) {
          if (!rb || typeof rb !== 'object') continue;
          if (rb.type === 'redacted_thinking') {
            blocks.push({ type: 'redacted_thinking', data: rb.data || '' });
          } else {
            const tb = { type: 'thinking', thinking: String(rb.thinking ?? '') };
            if (rb.signature) tb.signature = String(rb.signature);
            blocks.push(tb);
          }
        }
      }
      if (typeof m.content === 'string') {
        if (m.content) blocks.push({ type: 'text', text: m.content });
      } else if (Array.isArray(m.content)) {
        for (const b of m.content) {
          const converted = convertContentBlockToAnthropic(b);
          if (converted) blocks.push(converted);
        }
      }
      if (Array.isArray(m.tool_calls)) {
        for (const call of m.tool_calls) {
          if (!call || typeof call !== 'object') continue;
          const name = call.function?.name || call.name || '';
          const rawArgs = call.function?.arguments ?? call.args ?? call.input;
          blocks.push({
            type: 'tool_use',
            id: String(call.id || ''),
            name: String(name),
            input: parseToolInput(rawArgs),
          });
        }
      }
      if (!blocks.length) blocks.push({ type: 'text', text: '' });
      rawTurns.push({ role: 'assistant', content: blocks });
      continue;
    }

    // 默认按 user 处理
    const blocks = [];
    if (typeof m.content === 'string') {
      blocks.push({ type: 'text', text: m.content });
    } else if (Array.isArray(m.content)) {
      for (const b of m.content) {
        const converted = convertContentBlockToAnthropic(b);
        if (converted) blocks.push(converted);
      }
    } else if (m.content != null) {
      blocks.push({ type: 'text', text: String(m.content) });
    }
    if (!blocks.length) blocks.push({ type: 'text', text: '' });
    rawTurns.push({ role: 'user', content: blocks });
  }

  // 合并相邻同角色消息，保证 user/assistant 严格交替（多条 tool_result 自动合入同一 user turn）
  const merged = [];
  for (const turn of rawTurns) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === turn.role) {
      prev.content.push(...turn.content);
    } else {
      merged.push({ role: turn.role, content: [...turn.content] });
    }
  }

  if (systemBlocks.length) {
    systemBlocks[systemBlocks.length - 1] = {
      ...systemBlocks[systemBlocks.length - 1],
      cache_control: { type: 'ephemeral' },
    };
  }

  return { system: systemBlocks, messages: merged };
}

function convertToolsToAnthropic(tools) {
  if (!Array.isArray(tools) || !tools.length) return [];
  const out = [];
  for (const t of tools) {
    if (!t || typeof t !== 'object') continue;
    const fn = t.type === 'function' && t.function ? t.function : t;
    if (!fn || !fn.name) continue;
    out.push({
      name: String(fn.name),
      description: String(fn.description || ''),
      input_schema: fn.parameters || fn.input_schema || { type: 'object', properties: {} },
    });
  }
  if (out.length) {
    out[out.length - 1] = { ...out[out.length - 1], cache_control: { type: 'ephemeral' } };
  }
  return out;
}

function buildAnthropicRequestBody(cfg, messages, tools, options = {}) {
  const model = String((cfg && cfg.model) || '').trim();
  const { system, messages: anthropicMessages } = convertMessagesToAnthropic(messages);
  const anthropicTools = options.noTools ? [] : convertToolsToAnthropic(tools);
  const effort = options.disableThinking ? '' : normalizeEffort(cfg);
  const baseMaxTokens = Number.isSafeInteger(cfg?.maxTokens) && cfg.maxTokens > 0 ? cfg.maxTokens : 8192;

  const body = {
    model,
    messages: anthropicMessages,
    max_tokens: baseMaxTokens,
    stream: true,
  };
  if (system.length) body.system = system;
  if (anthropicTools.length) body.tools = anthropicTools;
  if (effort) {
    const budget = THINKING_BUDGETS[effort] || THINKING_BUDGETS.medium;
    body.thinking = { type: 'enabled', budget_tokens: budget };
    if (body.max_tokens <= budget) body.max_tokens = budget + 4096;
  }
  return body;
}

// 无 tools 回退：部分服务/模型不支持 function calling（如 deepseek-reasoner）→ 直接 400。
// 剥离 tools 与 role:tool 消息（转伪 user 文本），模型可走 ```tool_call``` 文本协议（前端已兼容解析）
function sanitizeForNoTools(messages) {
  const out = [];
  for (const m of (Array.isArray(messages) ? messages : [])) {
    if (m && m.role === 'tool') {
      out.push({ role: 'user', content: '<tool_results>\n<result tool="' + String(m.name || '') + '">\n' + String(m.content || '') + '\n</result>\n</tool_results>' });
    } else if (m && m.tool_calls) {
      out.push({ role: 'assistant', content: m.content || '' }); // assistant 的 tool_calls 锚点一并去掉（无 tools 时留着也会 400）
    } else {
      out.push(m);
    }
  }
  return out;
}

function normalizeOpenAiUsage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const promptTokens = Number(raw.prompt_tokens) || 0;
  const completionTokens = Number(raw.completion_tokens) || 0;
  const totalTokens = Number(raw.total_tokens) || (promptTokens + completionTokens);
  const cachedTokens = Number(raw.prompt_tokens_details?.cached_tokens ?? raw.prompt_cache_hit_tokens ?? 0) || 0;
  const cacheWriteTokens = Number(raw.cache_creation_input_tokens ?? 0) || 0;
  const cacheMiss = Number(raw.prompt_cache_miss_tokens ?? 0) || 0;
  return {
    // 兼容旧字段（ai-runs.test.js 及现有渲染层）
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    cache_hit: cachedTokens,
    cache_miss: cacheMiss,
    // 新标准字段
    promptTokens,
    completionTokens,
    totalTokens,
    cachedTokens,
    cacheWriteTokens,
  };
}

function buildAnthropicUsage(state) {
  const inputRaw = Number(state.inputTokens) || 0;
  const cachedTokens = Number(state.cachedTokens) || 0;
  const cacheWriteTokens = Number(state.cacheWriteTokens) || 0;
  const promptTokens = inputRaw + cachedTokens + cacheWriteTokens;
  const completionTokens = Number(state.outputTokens) || 0;
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    cache_hit: cachedTokens,
    cache_miss: inputRaw,
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
    cachedTokens,
    cacheWriteTokens,
  };
}

function getHeader(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return String(v ?? '');
  }
  return '';
}

function parseRetryAfterMs(res) {
  const raw = String(getHeader(res?.headers, 'retry-after') || '').trim();
  if (!raw) return null;
  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    return Math.min(60000, Math.max(0, Math.round(Number(raw) * 1000)));
  }
  const ts = Date.parse(raw);
  if (Number.isFinite(ts)) {
    return Math.min(60000, Math.max(0, ts - Date.now()));
  }
  return null;
}

function computeRetryDelay(attempt, res, policy) {
  const retryAfter = parseRetryAfterMs(res);
  if (retryAfter != null) return retryAfter;
  const base = Number.isFinite(policy?.retryBaseMs) && policy.retryBaseMs >= 0 ? policy.retryBaseMs : 800;
  const exp = base * Math.pow(2, Math.max(0, attempt - 1));
  const jitter = base > 0 ? Math.floor(Math.random() * Math.min(200, Math.max(1, Math.floor(base * 0.25)))) : 0;
  return Math.min(30000, Math.round(exp + jitter));
}

function sleepAbortable(ms, signal) {
  if (signal?.aborted) return Promise.reject(Object.assign(Error('请求已停止'), { name: 'AbortError' }));
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(id);
      reject(Object.assign(Error('请求已停止'), { name: 'AbortError' }));
    };
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function resolveMaxRetries(cfg, policy) {
  if (Number.isInteger(policy?.maxRetries)) return Math.max(0, Math.min(policy.maxRetries, 5));
  if (policy?.retry === false || cfg?.retry === false) return 0;
  // 保持旧无 policy 调用的 1 次尝试语义（兼容 tests/ai-runs.test.js）；
  // 新版调用（含 protocol / onEvent / retry / retryBaseMs）默认最多重试 3 次。
  if (
    policy?.retry === true
    || policy?.retryBaseMs != null
    || typeof policy?.onEvent === 'function'
    || cfg?.retry === true
    || cfg?.protocol != null
  ) {
    return 3;
  }
  return 0;
}

async function chatStream(cfg, messages, onDelta, tools, context = {}, policy = {}) {
  const controller = new AbortController(), token = Symbol();
  const extSignal = policy?.signal;
  const forwardAbort = () => controller.abort();
  if (extSignal) {
    if (extSignal.aborted) controller.abort();
    else extSignal.addEventListener('abort', forwardAbort, { once: true });
  }
  requests.set(token, { controller, context });
  try { return { ...await stream(cfg, messages, onDelta, tools, controller, policy), context }; }
  finally {
    requests.delete(token);
    if (extSignal) extSignal.removeEventListener('abort', forwardAbort);
  }
}

async function stream(cfg, messages, onDelta, tools, controller, policy) {
  let full = '', reasoning = '', reasoningBlocks = [], usageInfo = null, finishReason = null;
  const protocol = resolveProtocol(cfg);
  const effort = normalizeEffort(cfg);
  const hasTools = Array.isArray(tools) && tools.length > 0;
  const model = String((cfg && cfg.model) || '').trim();
  const capabilities = {
    protocol: protocol === 'anthropic' ? 'anthropic-messages' : 'chat-completions',
    usage: true,
    nativeTools: hasTools,
    reasoningEffort: protocol === 'openai' ? Boolean(effort && supportsReasoning(model, 'openai')) : Boolean(effort),
    downgrades: [],
    attempts: 0,
    retries: 0,
  };
  const result = (status, extra = {}) => ({
    ok: status === 'completed',
    status,
    complete: status === 'completed',
    finishReason,
    text: full,
    content: full,
    reasoning,
    reasoningBlocks,
    toolCalls: [],
    usage: usageInfo,
    capabilities,
    protocol,
    ...extra,
  });
  const emitEvent = ev => {
    try { policy?.onEvent?.(ev); } catch {}
  };
  const fail = (code, message) => { throw Object.assign(Error(message), { code }); };
  const scrub = value => {
    let s = String(value || '');
    const key = String(cfg?.apiKey || ''); if (key) s = s.split(key).join('[已隐藏]');
    return s
      .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [已隐藏]')
      .replace(/x-api-key['":\s]+[^\s"',}]+/gi, 'x-api-key: [已隐藏]')
      .slice(0, 600);
  };

  const base = normalizeBaseUrl(cfg);
  if (!base) return result('failed', { error: '未配置 AI 服务地址（设置 → AI 助手）' });
  if (!model) return result('failed', { error: '未配置模型名称（设置 → AI 助手）' });
  if (typeof fetcher !== 'function') return result('failed', { error: 'AI 网络通道未初始化', errorCode: 'AI_NOT_INITIALIZED' });

  const key = String((cfg && cfg.apiKey) || '').trim();
  const headers = protocol === 'anthropic'
    ? {
      'content-type': 'application/json',
      'anthropic-version': '2023-06-01',
      ...(key ? { 'x-api-key': key } : {}),
    }
    : {
      'Content-Type': 'application/json',
      ...(key ? { Authorization: 'Bearer ' + key } : {}),
    };
  const endpoint = resolveEndpoint(cfg, protocol, 'chat');

  const limit = (k, max) => Number.isSafeInteger(policy[k]) && policy[k] > 0 ? Math.min(policy[k], max) : max;
  const wireLimit = limit('wireBytes', 8 * 1024 * 1024), eventLimit = limit('eventBytes', 1024 * 1024);
  const maxRetries = resolveMaxRetries(cfg, policy);
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, limit('timeoutMs', 120000));

  // 部分兼容 fetch 忽略 signal；等待也绑定本请求，取消后不会永远等 reader 或降级响应。
  const wait = async promise => {
    if (controller.signal.aborted) throw Object.assign(Error('请求已停止'), { name: 'AbortError' });
    let cancel;
    const stopped = new Promise((_resolve, reject) => {
      cancel = () => reject(Object.assign(Error('请求已停止'), { name: 'AbortError' }));
      controller.signal.addEventListener('abort', cancel, { once: true });
    });
    try { return await Promise.race([promise, stopped]); } finally { controller.signal.removeEventListener('abort', cancel); }
  };

  const doFetch = async () => {
    if (controller.signal.aborted) throw Object.assign(Error('请求已停止'), { name: 'AbortError' });
    let body;
    if (protocol === 'anthropic') {
      body = buildAnthropicRequestBody(cfg, messages, tools, {
        noTools: !capabilities.nativeTools,
        disableThinking: !capabilities.reasoningEffort,
      });
    } else {
      const noTools = !capabilities.nativeTools;
      body = {
        model,
        messages: noTools ? sanitizeForNoTools(messages) : (Array.isArray(messages) ? messages : []),
        stream: true,
      };
      if (!noTools && hasTools) {
        body.tools = tools;
        body.tool_choice = 'auto';
      }
      if (capabilities.usage) body.stream_options = { include_usage: true };
      if (capabilities.reasoningEffort && effort) body.reasoning_effort = effort;
    }
    capabilities.attempts++;
    const fetched = Promise.resolve(fetcher(endpoint, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify(body),
    })).then(res => {
      if (controller.signal.aborted) {
        try { Promise.resolve(res.body?.cancel()).catch(() => {}); } catch {}
        throw Object.assign(Error('请求已停止'), { name: 'AbortError' });
      }
      return res;
    });
    return wait(fetched);
  };

  let reader = null;
  const releaseReader = () => {
    if (!reader) return;
    const current = reader;
    reader = null;
    try { Promise.resolve(current.cancel()).catch(() => {}); } catch {}
    try { current.releaseLock(); } catch {}
  };

  let retryCount = 0;
  try {
    outer: for (;;) {
      let res;
      try {
        res = await doFetch();
      } catch (err) {
        if (controller.signal.aborted || err?.name === 'AbortError') throw err;
        if (retryCount < maxRetries) {
          retryCount++;
          capabilities.retries = retryCount;
          const delayMs = computeRetryDelay(retryCount, null, policy);
          emitEvent({ type: 'retry', attempt: retryCount, maxRetries, delayMs, reason: scrub(err?.message || err) });
          await sleepAbortable(delayMs, controller.signal);
          continue outer;
        }
        throw err;
      }

      if (controller.signal.aborted) throw Object.assign(Error('请求已停止'), { name: 'AbortError' });

      if (!res.ok) {
        const raw = await readError(res, wait), structured = parseError(raw), e = structured || {};
        // 429 / 5xx 指数退避重试
        if (RETRYABLE_HTTP_STATUSES.has(res.status) && retryCount < maxRetries && !controller.signal.aborted) {
          retryCount++;
          capabilities.retries = retryCount;
          const delayMs = computeRetryDelay(retryCount, res, policy);
          const reason = 'HTTP ' + res.status + (e.message ? ': ' + scrub(e.message) : '');
          emitEvent({ type: 'retry', attempt: retryCount, maxRetries, delayMs, reason });
          await sleepAbortable(delayMs, controller.signal);
          continue outer;
        }
        // 400 / 422 能力降级重试（stream_options / tools / reasoning_effort / thinking）
        const feature = unsupportedFeature(e, protocol);
        if ((res.status === 400 || res.status === 422) && feature && capabilities[feature]
          && (feature !== 'nativeTools' || hasTools)) {
          capabilities[feature] = false;
          capabilities.downgrades.push({ feature, reason: scrub(e.message), code: scrub(e.code), param: scrub(e.param) });
          continue outer;
        }
        return result('failed', {
          error: 'HTTP ' + res.status + (e.message ? '：' + scrub(e.message) : '：服务返回错误，未自动降级'),
          errorCode: 'AI_HTTP_ERROR',
          httpStatus: res.status,
          serviceError: { code: scrub(e.code), type: scrub(e.type), param: scrub(e.param), message: scrub(e.message) },
          requestSummary: {
            model,
            protocol,
            hasAuthorization: !!key,
            nativeTools: capabilities.nativeTools,
            usage: capabilities.usage,
            reasoningEffort: capabilities.reasoningEffort,
            attempts: capabilities.attempts,
            retries: capabilities.retries,
          },
        });
      }

      // 读取 SSE 流
      reader = res.body.getReader();
      let hasEmittedOutput = false;
      const tc = new Map();

      if (protocol === 'anthropic') {
        const streamOutcome = await readAnthropicStream({
          reader,
          wait,
          controller,
          wireLimit,
          eventLimit,
          fail,
          tc,
          onText: delta => {
            hasEmittedOutput = true;
            full += delta;
            if (onDelta) onDelta(delta);
            emitEvent({ type: 'text_delta', delta });
          },
          onThinking: delta => {
            hasEmittedOutput = true;
            reasoning += delta;
            emitEvent({ type: 'thinking_delta', delta });
          },
          onToolDelta: info => {
            hasEmittedOutput = true;
            emitEvent({ type: 'tool_call_delta', ...info });
          },
          onReasoningBlock: block => {
            reasoningBlocks.push(block);
          },
          onUsage: u => {
            usageInfo = u;
            emitEvent({ type: 'usage', usage: usageInfo });
          },
          onFinishReason: reason => {
            finishReason = reason;
          },
        });
        releaseReader();
        if (streamOutcome.earlyEof) {
          if (!hasEmittedOutput && !controller.signal.aborted && retryCount < maxRetries) {
            retryCount++;
            capabilities.retries = retryCount;
            const delayMs = computeRetryDelay(retryCount, null, policy);
            emitEvent({ type: 'retry', attempt: retryCount, maxRetries, delayMs, reason: '提前断流（未收到输出）' });
            await sleepAbortable(delayMs, controller.signal);
            continue outer;
          }
          return result('incomplete', { errorCode: 'AI_UNEXPECTED_EOF', message: '回复连接提前结束，未执行工具' });
        }
        if (streamOutcome.error) throw streamOutcome.error;
        if (!['stop', 'tool_calls'].includes(finishReason)) {
          const reason = finishReason === 'length' ? '达到长度限制' : finishReason === 'content_filter' ? '被服务过滤' : '缺少有效完成原因';
          return result('incomplete', { errorCode: 'AI_INCOMPLETE_RESPONSE', message: '回复未完整完成（' + reason + '），未执行工具' });
        }
        const toolCalls = packToolCalls(tc, true);
        return result('completed', { toolCalls });
      }

      // OpenAI-compatible SSE 流
      const dec = new TextDecoder('utf-8', { fatal: true });
      let buf = '', data = [], eventBytes = 0, wireBytes = 0, ended = false;
      const collect = (j) => {
        if (!j || typeof j !== 'object' || Array.isArray(j) || j.error) fail('AI_INVALID_EVENT', 'AI流包含错误或无效事件');
        if (j && j.usage && typeof j.usage === 'object') {
          usageInfo = normalizeOpenAiUsage(j.usage);
          emitEvent({ type: 'usage', usage: usageInfo });
        }
        if (!Array.isArray(j.choices) || j.choices.length > 1) fail('AI_INVALID_EVENT', 'AI流的回复序号无效');
        if (!j.choices.length) { if (!j.usage) fail('AI_INVALID_EVENT', 'AI流缺少回复内容'); return; }
        const choice = j.choices[0], delta = choice.delta;
        if (choice.index != null && choice.index !== 0 || !delta || typeof delta !== 'object' || Array.isArray(delta)) fail('AI_INVALID_EVENT', 'AI流的回复片段无效');
        if (finishReason !== null && (choice.finish_reason != null || delta.content || delta.tool_calls?.length)) fail('AI_TERMINAL_CONFLICT', 'AI完成后仍返回回复片段');
        if (delta.refusal) fail('AI_CONTENT_FILTER', 'AI服务拒绝了本次回复');
        if (choice.finish_reason != null) {
          if (typeof choice.finish_reason !== 'string') fail('AI_INVALID_EVENT', 'AI完成原因无效');
          finishReason = choice.finish_reason;
        }
        const rawReasoning = delta.reasoning_content !== undefined ? delta.reasoning_content : delta.reasoning;
        if (rawReasoning != null && typeof rawReasoning !== 'string') fail('AI_INVALID_EVENT', 'AI推理片段类型无效');
        if (typeof rawReasoning === 'string' && rawReasoning) {
          hasEmittedOutput = true;
          reasoning += rawReasoning;
          emitEvent({ type: 'thinking_delta', delta: rawReasoning });
        }
        if (delta.content != null && typeof delta.content !== 'string') fail('AI_INVALID_EVENT', 'AI正文片段类型无效');
        if (typeof delta.content === 'string' && delta.content) {
          hasEmittedOutput = true;
          full += delta.content;
          if (onDelta) onDelta(delta.content);
          emitEvent({ type: 'text_delta', delta: delta.content });
        }
        if (delta.tool_calls != null && !Array.isArray(delta.tool_calls)) fail('AI_INVALID_TOOL_STREAM', 'AI工具片段类型无效');
        if (Array.isArray(delta.tool_calls)) {
          for (const c of delta.tool_calls) {
            if (!c || !Number.isSafeInteger(c.index) || c.index < 0 || c.index >= 64 || c.type != null && c.type !== 'function') fail('AI_INVALID_TOOL_STREAM', 'AI工具序号或类型无效');
            const i = c.index;
            if (!tc.has(i)) tc.set(i, { id: '', name: '', args: '' });
            const call = tc.get(i);
            if (c.id != null) {
              if (typeof c.id !== 'string' || !c.id || c.id.length > 200 || call.id && call.id !== c.id) fail('AI_INVALID_TOOL_STREAM', 'AI工具身份无效');
              call.id = c.id;
            }
            if (c.function != null && (typeof c.function !== 'object' || Array.isArray(c.function))) fail('AI_INVALID_TOOL_STREAM', 'AI工具函数无效');
            if (c.function?.name != null) {
              if (typeof c.function.name !== 'string') fail('AI_INVALID_TOOL_STREAM', 'AI工具名称无效');
              call.name += c.function.name;
            }
            if (c.function?.arguments != null) {
              if (typeof c.function.arguments !== 'string') fail('AI_INVALID_TOOL_STREAM', 'AI工具参数片段无效');
              call.args += c.function.arguments;
            }
            if (call.name.length > 200 || Buffer.byteLength(call.args) > 256 * 1024) fail('AI_RESPONSE_LIMIT', 'AI工具参数超过预算');
            hasEmittedOutput = true;
            emitEvent({
              type: 'tool_call_delta',
              index: i,
              id: call.id,
              name: c.function?.name || '',
              argsDelta: c.function?.arguments || '',
            });
          }
        }
      };
      const event = () => {
        if (!data.length) { eventBytes = 0; return; }
        const payload = data.join('\n'); data = []; eventBytes = 0;
        if (ended) fail('AI_TERMINAL_CONFLICT', 'AI流结束标记后仍返回数据');
        if (payload.trim() === '[DONE]') { ended = true; return; }
        let j; try { j = JSON.parse(payload); } catch { fail('AI_INVALID_EVENT', 'AI流事件JSON不完整或无效'); }
        collect(j);
      };

      for (;;) {
        let chunk;
        try {
          chunk = await wait(reader.read());
        } catch (readErr) {
          releaseReader();
          if (controller.signal.aborted || readErr?.name === 'AbortError') throw readErr;
          if (!hasEmittedOutput && retryCount < maxRetries) {
            retryCount++;
            capabilities.retries = retryCount;
            const delayMs = computeRetryDelay(retryCount, null, policy);
            emitEvent({ type: 'retry', attempt: retryCount, maxRetries, delayMs, reason: scrub(readErr?.message || readErr) });
            await sleepAbortable(delayMs, controller.signal);
            continue outer;
          }
          throw readErr;
        }
        const { done, value } = chunk;
        if (controller.signal.aborted) throw Object.assign(Error('请求已停止'), { name: 'AbortError' });
        if (done) {
          dec.decode();
          releaseReader();
          if (!hasEmittedOutput && retryCount < maxRetries) {
            retryCount++;
            capabilities.retries = retryCount;
            const delayMs = computeRetryDelay(retryCount, null, policy);
            emitEvent({ type: 'retry', attempt: retryCount, maxRetries, delayMs, reason: '提前断流（未收到输出）' });
            await sleepAbortable(delayMs, controller.signal);
            continue outer;
          }
          return result('incomplete', { errorCode: 'AI_UNEXPECTED_EOF', message: '回复连接提前结束，未执行工具' });
        }
        wireBytes += value.byteLength;
        if (wireBytes > wireLimit) fail('AI_RESPONSE_LIMIT', 'AI回复超过8MiB预算');
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).replace(/\r$/, '');
          buf = buf.slice(idx + 1);
          eventBytes += Buffer.byteLength(line);
          if (eventBytes > eventLimit) fail('AI_RESPONSE_LIMIT', 'AI流事件超过1MiB预算');
          if (!line) event();
          else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        }
        if (eventBytes + Buffer.byteLength(buf) > eventLimit) fail('AI_RESPONSE_LIMIT', 'AI流事件超过1MiB预算');
        if (ended) {
          if (buf.trim() || data.length) fail('AI_TERMINAL_CONFLICT', 'AI流结束标记后仍返回数据');
          if (!['stop', 'tool_calls'].includes(finishReason)) {
            const reason = finishReason === 'length' ? '达到长度限制' : finishReason === 'content_filter' ? '被服务过滤' : '缺少有效完成原因';
            return result('incomplete', { errorCode: 'AI_INCOMPLETE_RESPONSE', message: '回复未完整完成（' + reason + '），未执行工具' });
          }
          if (tc.size && finishReason !== 'tool_calls' || !tc.size && finishReason === 'tool_calls') fail('AI_TERMINAL_CONFLICT', 'AI完成原因与工具调用不一致');
          const toolCalls = packToolCalls(tc, false);
          if (reasoning && !reasoningBlocks.length) {
            reasoningBlocks = [{ type: 'thinking', thinking: reasoning }];
          }
          return result('completed', { toolCalls });
        }
      }
    }
  } catch (e) {
    if (controller.signal.aborted || e?.name === 'AbortError') return timedOut
      ? result('incomplete', { errorCode: 'AI_RESPONSE_TIMEOUT', message: '回复超过120秒预算，未执行工具' })
      : result('aborted', { aborted: true, message: '已停止生成' });
    return result('failed', { error: scrub(e.message || e), errorCode: e.code || 'AI_STREAM_ERROR' });
  } finally {
    clearTimeout(timer);
    releaseReader();
  }
}

async function readAnthropicStream({
  reader,
  wait,
  controller,
  wireLimit,
  eventLimit,
  fail,
  tc,
  onText,
  onThinking,
  onToolDelta,
  onReasoningBlock,
  onUsage,
  onFinishReason,
}) {
  const dec = new TextDecoder('utf-8', { fatal: true });
  let buf = '', eventName = '', data = [], eventBytes = 0, wireBytes = 0, ended = false;
  const blocks = new Map();
  const usageState = { inputTokens: 0, outputTokens: 0, cachedTokens: 0, cacheWriteTokens: 0 };

  const mapStopReason = reason => {
    if (reason === 'end_turn' || reason === 'stop_sequence') return 'stop';
    if (reason === 'tool_use') return 'tool_calls';
    if (reason === 'max_tokens') return 'length';
    if (reason === 'refusal') return 'content_filter';
    return reason || null;
  };

  const handleEvent = (evType, j) => {
    const type = evType || j?.type || '';
    if (type === 'ping') return;
    if (type === 'error' || j?.error) {
      const msg = j?.error?.message || j?.message || 'Anthropic 流返回错误';
      fail('AI_INVALID_EVENT', msg);
    }
    if (type === 'message_start') {
      const u = j?.message?.usage;
      if (u && typeof u === 'object') {
        usageState.inputTokens = Number(u.input_tokens) || 0;
        usageState.cachedTokens = Number(u.cache_read_input_tokens) || 0;
        usageState.cacheWriteTokens = Number(u.cache_creation_input_tokens) || 0;
        if (u.output_tokens != null) usageState.outputTokens = Number(u.output_tokens) || 0;
        onUsage(buildAnthropicUsage(usageState));
      }
      return;
    }
    if (type === 'content_block_start') {
      const idx = j.index;
      const cb = j.content_block;
      if (!Number.isSafeInteger(idx) || idx < 0 || !cb || typeof cb !== 'object') {
        fail('AI_INVALID_EVENT', 'Anthropic 内容块起始事件无效');
      }
      if (cb.type === 'thinking') {
        const block = { type: 'thinking', thinking: String(cb.thinking || ''), signature: String(cb.signature || '') };
        blocks.set(idx, block);
        if (block.thinking) onThinking(block.thinking);
      } else if (cb.type === 'redacted_thinking') {
        blocks.set(idx, { type: 'redacted_thinking', data: String(cb.data || '') });
      } else if (cb.type === 'text') {
        blocks.set(idx, { type: 'text' });
        if (typeof cb.text === 'string' && cb.text) onText(cb.text);
      } else if (cb.type === 'tool_use') {
        const initialInput = cb.input && typeof cb.input === 'object' && Object.keys(cb.input).length
          ? JSON.stringify(cb.input)
          : '';
        const call = { id: String(cb.id || ''), name: String(cb.name || ''), args: initialInput };
        blocks.set(idx, { type: 'tool_use', call });
        tc.set(idx, call);
        onToolDelta({ index: idx, id: call.id, name: call.name, argsDelta: '' });
      } else {
        blocks.set(idx, { type: cb.type || 'unknown' });
      }
      return;
    }
    if (type === 'content_block_delta') {
      const idx = j.index;
      const delta = j.delta;
      if (!Number.isSafeInteger(idx) || !delta || typeof delta !== 'object') {
        fail('AI_INVALID_EVENT', 'Anthropic 内容块增量事件无效');
      }
      const active = blocks.get(idx);
      if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
        onText(delta.text);
      } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
        if (active && active.type === 'thinking') active.thinking += delta.thinking;
        onThinking(delta.thinking);
      } else if (delta.type === 'signature_delta' && typeof delta.signature === 'string') {
        if (active && active.type === 'thinking') active.signature += delta.signature;
      } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
        const call = active?.call || tc.get(idx);
        if (!call) fail('AI_INVALID_TOOL_STREAM', 'Anthropic 工具参数增量缺少对应块');
        call.args += delta.partial_json;
        if (Buffer.byteLength(call.args) > 256 * 1024) fail('AI_RESPONSE_LIMIT', 'AI工具参数超过预算');
        onToolDelta({ index: idx, id: call.id, name: call.name, argsDelta: delta.partial_json });
      }
      return;
    }
    if (type === 'content_block_stop') {
      const active = blocks.get(j.index);
      if (active && (active.type === 'thinking' || active.type === 'redacted_thinking')) {
        const block = active.type === 'thinking'
          ? { type: 'thinking', thinking: active.thinking, ...(active.signature ? { signature: active.signature } : {}) }
          : { type: 'redacted_thinking', data: active.data };
        onReasoningBlock(block);
      }
      return;
    }
    if (type === 'message_delta') {
      if (j.delta && j.delta.stop_reason != null) {
        onFinishReason(mapStopReason(j.delta.stop_reason));
      }
      if (j.usage && typeof j.usage === 'object') {
        if (j.usage.output_tokens != null) usageState.outputTokens = Number(j.usage.output_tokens) || 0;
        if (j.usage.input_tokens != null) usageState.inputTokens = Number(j.usage.input_tokens) || 0;
        if (j.usage.cache_read_input_tokens != null) usageState.cachedTokens = Number(j.usage.cache_read_input_tokens) || 0;
        if (j.usage.cache_creation_input_tokens != null) usageState.cacheWriteTokens = Number(j.usage.cache_creation_input_tokens) || 0;
        onUsage(buildAnthropicUsage(usageState));
      }
      return;
    }
    if (type === 'message_stop') {
      ended = true;
    }
  };

  const flushEvent = () => {
    if (!data.length) { eventName = ''; eventBytes = 0; return; }
    const payload = data.join('\n');
    const ev = eventName;
    data = [];
    eventName = '';
    eventBytes = 0;
    if (!payload.trim()) return;
    let j;
    try { j = JSON.parse(payload); } catch { fail('AI_INVALID_EVENT', 'Anthropic 流事件 JSON 无效'); }
    handleEvent(ev, j);
  };

  for (;;) {
    let chunk;
    try {
      chunk = await wait(reader.read());
    } catch (err) {
      return { error: err };
    }
    const { done, value } = chunk;
    if (controller.signal.aborted) throw Object.assign(Error('请求已停止'), { name: 'AbortError' });
    if (done) {
      dec.decode();
      if (buf.trim() || data.length) {
        if (buf.startsWith('data:')) data.push(buf.slice(5).replace(/^ /, ''));
        buf = '';
        flushEvent();
      }
      if (ended) return { done: true };
      return { earlyEof: true };
    }
    wireBytes += value.byteLength;
    if (wireBytes > wireLimit) fail('AI_RESPONSE_LIMIT', 'AI回复超过8MiB预算');
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      eventBytes += Buffer.byteLength(line);
      if (eventBytes > eventLimit) fail('AI_RESPONSE_LIMIT', 'AI流事件超过1MiB预算');
      if (!line) flushEvent();
      else if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (eventBytes + Buffer.byteLength(buf) > eventLimit) fail('AI_RESPONSE_LIMIT', 'AI流事件超过1MiB预算');
    if (ended) return { done: true };
  }
}

// 拼装完成的工具调用：args 字符串安全解析为对象
function packToolCalls(tc, allowEmptyObject = false) {
  const out = [], ids = new Set();
  for (const [, c] of [...tc.entries()].sort((a, b) => a[0] - b[0])) {
    let args;
    const rawArgs = allowEmptyObject && !String(c.args || '').trim() ? '{}' : c.args;
    try { args = JSON.parse(rawArgs); } catch {}
    if (!c.id || !c.name || ids.has(c.id) || !args || typeof args !== 'object' || Array.isArray(args))
      throw Object.assign(Error('AI工具身份、名称或参数JSON无效，未执行工具'), { code: 'AI_INVALID_TOOL_RESPONSE' });
    ids.add(c.id); out.push({ id: c.id, name: c.name, args });
  }
  return out;
}

function parseError(text) {
  try {
    const parsed = JSON.parse(text);
    const e = parsed && typeof parsed === 'object' ? (parsed.error || (parsed.type === 'error' ? parsed : null)) : null;
    return e && typeof e === 'object' && !Array.isArray(e) ? e : null;
  } catch { return null; }
}

function unsupportedFeature(e, protocol = 'openai') {
  const message = String(e?.message || '');
  if (protocol === 'anthropic') {
    if (e?.param === 'thinking' || /\bthinking\b.*(?:not supported|unsupported|invalid)|(?:not supported|unsupported).*\bthinking\b/i.test(message)) {
      return 'reasoningEffort';
    }
    return null;
  }
  const param = String(e?.param || '');
  let feature = ['stream_options', 'stream_options.include_usage'].includes(param) ? 'usage'
    : ['tools', 'tool_choice'].includes(param) ? 'nativeTools'
    : param === 'reasoning_effort' ? 'reasoningEffort' : null;
  // 部分中转站对 reasoning_effort 不填 param，仅在 message 中指明未知/不支持
  if (!feature && /(?:unsupported|unknown|unrecognized|extra|invalid).{0,40}\breasoning_effort\b|\breasoning_effort\b.{0,40}(?:not supported|unsupported|unknown|unrecognized)/i.test(message)) {
    return 'reasoningEffort';
  }
  if (!feature) return null;
  // 不支持某个 schema 字段不是不支持 tools；误降级会掩盖参数错误并把用户意图换成文本执行。
  if (feature === 'nativeTools' && /\b(schema|arguments?|json|property|properties)\b/i.test(message)) return null;
  const code = /^(unsupported_parameter|unknown_parameter|unsupported_tools|unsupported_function_calling|invalid_request_error)$/.test(e.code || '')
    && (feature === 'reasoningEffort' || e.code !== 'invalid_request_error');
  const target = feature === 'usage' ? '(?:stream_options|include_usage)'
    : feature === 'reasoningEffort' ? 'reasoning_effort'
    : '(?:tools|tool_choice|function calling)';
  const named = new RegExp('(?:unsupported|unknown|unrecognized) (?:parameter|field)[:\\s"\']*' + target + '\\b', 'i').test(message)
    || new RegExp('\\b(?:does not support|not supported|unsupported)\\b.{0,80}\\b' + target + '\\b|\\b' + target + '\\b.{0,80}\\b(?:not supported|unsupported)\\b', 'i').test(message);
  return code || named ? feature : null;
}

async function readError(res, wait) {
  // HTTP 错误也有预算；不回显请求正文/密钥，只保留结构化服务错误字段。
  if (!res.body?.getReader) return String(await wait(res.text ? res.text() : Promise.resolve(''))).slice(0, 65536);
  const reader = res.body.getReader(); let bytes = 0, text = ''; const dec = new TextDecoder();
  try {
    for (;;) {
      const r = await wait(reader.read());
      if (r.done) return text + dec.decode();
      bytes += r.value.byteLength;
      if (bytes > 65536) return '';
      text += dec.decode(r.value, { stream: true });
    }
  } finally {
    try { Promise.resolve(reader.cancel()).catch(() => {}); } catch {}
    try { reader.releaseLock(); } catch {}
  }
}

async function fetchModels(cfg, policy = {}) {
  const protocol = resolveProtocol(cfg);
  const base = normalizeBaseUrl(cfg);
  if (!base) return { ok: false, protocol, models: [], error: '未配置 AI 服务地址' };
  if (typeof fetcher !== 'function') return { ok: false, protocol, models: [], error: 'AI 网络通道未初始化' };

  const key = String((cfg && cfg.apiKey) || '').trim();
  const scrub = value => {
    let s = String(value || '');
    if (key) s = s.split(key).join('[已隐藏]');
    return s.replace(/Bearer\s+[^\s"']+/gi, 'Bearer [已隐藏]').slice(0, 400);
  };
  const endpoint = resolveEndpoint(cfg, protocol, 'models');
  const headers = protocol === 'anthropic'
    ? {
      'anthropic-version': '2023-06-01',
      ...(key ? { 'x-api-key': key } : {}),
    }
    : {
      ...(key ? { Authorization: 'Bearer ' + key } : {}),
    };

  const controller = new AbortController();
  const timeoutMs = Number.isSafeInteger(policy.timeoutMs) && policy.timeoutMs > 0 ? Math.min(policy.timeoutMs, 60000) : 15000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetcher(endpoint, { method: 'GET', headers, signal: controller.signal });
    if (!res.ok) {
      const raw = res.text ? await res.text() : '';
      const e = parseError(raw);
      return {
        ok: false,
        protocol,
        models: [],
        httpStatus: res.status,
        error: 'HTTP ' + res.status + (e?.message ? '：' + scrub(e.message) : '：拉取模型列表失败'),
      };
    }
    const payload = res.json ? await res.json() : JSON.parse(await res.text());
    const list = Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.models)
        ? payload.models
        : Array.isArray(payload)
          ? payload
          : [];
    const seen = new Set();
    const models = [];
    for (const item of list) {
      const id = String((typeof item === 'string' ? item : (item?.id || item?.name)) || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const customCtx = Number(item?.context_window || item?.context_length || item?.input_token_limit || 0) || undefined;
      models.push({
        id,
        label: String((typeof item === 'object' && (item.display_name || item.label || item.name)) || id),
        contextWindow: getModelContextWindow(id, customCtx),
        supportsReasoning: supportsReasoning(id, protocol),
      });
    }
    return { ok: true, protocol, models };
  } catch (err) {
    return { ok: false, protocol, models: [], error: scrub(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

function abortChat(requestId) {
  for (const r of requests.values()) if (requestId == null || r.context.requestId === requestId) r.controller.abort();
}

module.exports = {
  init,
  chatStream,
  abortChat,
  fetchModels,
  getModelContextWindow,
  supportsReasoning,
  resolveProtocol,
  resolveEndpoint,
  convertMessagesToAnthropic,
  convertToolsToAnthropic,
  buildAnthropicRequestBody,
};
