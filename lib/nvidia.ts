import { anthropicMessagesCompletion } from '@/lib/anthropic-chat';

export interface NvidiaChatMessage {
  role: string;
  content: string;
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface CompletionResult {
  content: string;
  toolCalls: ToolCall[];
}

export async function chatCompletionWithTools(params: {
  apiKey: string;
  baseURL?: string;
  model?: string;
  label?: string;
  messages: Array<{ role: string; content: string | null; tool_calls?: ToolCall[]; tool_call_id?: string }>;
  tools?: ToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<CompletionResult> {
  const { apiKey, baseURL, model, label = 'AI provider', messages, tools, temperature, maxTokens, timeoutMs = 60000 } = params;
  const url = `${baseURL || process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1'}/chat/completions`;
  const mdl = model || process.env.NVIDIA_MODEL || 'meta/llama-3.1-8b-instruct';

  const body: Record<string, unknown> = {
    model: mdl,
    messages,
    temperature: temperature ?? 0.7,
    max_tokens: maxTokens ?? 800,
  };
  if (tools && tools.length > 0) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err: any) {
    const timeoutErr = new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`);
    (timeoutErr as any).isTimeout = true;
    throw timeoutErr;
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`${label} error ${res.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`);
  }

  const data = await res.json();
  const message = data.choices?.[0]?.message;
  if (!message) throw new Error(`${label} returned an empty response`);

  const content: string = typeof message.content === 'string' ? message.content : '';
  const toolCalls: ToolCall[] = Array.isArray(message.tool_calls)
    ? message.tool_calls.filter((tc: any) => tc?.function?.name)
    : [];

  return { content, toolCalls };
}

export async function nvidiaChatCompletion(params: {
  apiKey: string;
  baseURL?: string;
  model?: string;
  label?: string;
  messages: NvidiaChatMessage[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  retries?: number;
  responseFormat?: { type: 'json_object' | 'text' };
  reasoningEffort?: 'none';
}): Promise<string> {
  const { apiKey, baseURL, model, label = 'AI provider', messages, temperature, maxTokens, timeoutMs = 60000, retries = 2, responseFormat, reasoningEffort } = params;
  const base = (baseURL || process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1').replace(/\/$/, '');
  if (/anthropic\.com/i.test(base) || /claude|anthropic/i.test(label)) {
    return anthropicMessagesCompletion({
      apiKey,
      baseURL: base.includes('http') ? base : 'https://api.anthropic.com',
      model: model || process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-20250514',
      label,
      messages,
      temperature,
      maxTokens,
      timeoutMs,
      retries,
    });
  }
  const url = `${base}/chat/completions`;
  const mdl = model || process.env.NVIDIA_MODEL || 'meta/llama-3.1-8b-instruct';

  let lastErr: Error = new Error(`${label} request failed`);
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: mdl,
          messages,
          temperature: temperature ?? 0.7,
          max_tokens: maxTokens ?? 800,
          ...(responseFormat ? { response_format: responseFormat } : {}),
          ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
        }),
        signal: controller.signal,
      });

      if (res.status === 429 || res.status === 503 || res.status >= 500) {
        const bodyText = await res.text().catch(() => '');
        lastErr = new Error(`${label} error ${res.status} (attempt ${attempt + 1}/${retries + 1})`);
        if (attempt < retries) await sleep(backoffMs(res, attempt, bodyText));
        continue;
      }
      if (!res.ok) throw new Error(`${label} error ${res.status}`);

      const data = await res.json();
      const content: string = data.choices?.[0]?.message?.content || '';
      if (!content) throw new Error(`${label} returned an empty response`);
      return content;
    } catch (err: any) {
      lastErr = err?.message ? err : new Error(err?.message || `${label} request failed`);
      if (err?.name === 'AbortError') {
        lastErr = new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`);
      }
      if (attempt < retries) await sleep(1000 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseRetryDuration(raw: string | null): number | null {
  if (!raw) return null;
  const minutes = raw.match(/([\d.]+)m(?!s)/);
  const seconds = raw.match(/([\d.]+)s/);
  const ms = raw.match(/^([\d.]+)ms$/);
  if (ms) return parseFloat(ms[1]);
  if (minutes || seconds) {
    return (minutes ? parseFloat(minutes[1]) * 60000 : 0) + (seconds ? parseFloat(seconds[1]) * 1000 : 0);
  }
  const asNumber = Number(raw);
  return Number.isFinite(asNumber) ? asNumber * 1000 : null;
}

function backoffMs(res: Response, attempt: number, bodyText?: string): number {
  const retryAfter = res.headers.get('retry-after');
  if (retryAfter) {
    const asSeconds = Number(retryAfter);
    if (Number.isFinite(asSeconds)) return Math.min(40000, asSeconds * 1000 + 200);
  }
  const resetTokens = parseRetryDuration(res.headers.get('x-ratelimit-reset-tokens'));
  const resetRequests = parseRetryDuration(res.headers.get('x-ratelimit-reset-requests'));
  const fromHeaders = [resetTokens, resetRequests].filter((v): v is number => v !== null);
  if (fromHeaders.length > 0) return Math.min(40000, Math.max(...fromHeaders) + 200);
  if (bodyText) {
    const match = bodyText.match(/"retryDelay"\s*:\s*"([\d.]+)s"/);
    if (match) return Math.min(40000, parseFloat(match[1]) * 1000 + 200);
  }
  return 2000 * (attempt + 1);
}
