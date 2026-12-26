import { anthropicMessagesCompletion } from '@/lib/anthropic-chat';
export type { NvidiaChatMessage } from '@/lib/nvidia-chat';
export { nvidiaChatCompletion } from '@/lib/nvidia-chat';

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
  } catch {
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

export type ToolExecutor = (name: string, args: any) => Promise<string>;

/** Minimal agentic loop used by LIPRO AI tools. */
export async function runAgenticLoop(params: {
  apiKey: string;
  baseURL?: string;
  model?: string;
  label?: string;
  messages: Array<{ role: string; content: string | null; tool_calls?: ToolCall[]; tool_call_id?: string }>;
  tools: ToolDefinition[];
  execute: ToolExecutor;
  maxTurns?: number;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<{ content: string; messages: typeof params.messages }> {
  const {
    apiKey,
    baseURL,
    model,
    label = 'AI provider',
    tools,
    execute,
    maxTurns = 6,
    temperature,
    maxTokens,
    timeoutMs,
  } = params;
  const messages = [...params.messages];
  let content = '';

  for (let turn = 0; turn < maxTurns; turn++) {
    const result = await chatCompletionWithTools({
      apiKey,
      baseURL,
      model,
      label,
      messages,
      tools,
      temperature,
      maxTokens,
      timeoutMs,
    });
    content = result.content;
    if (!result.toolCalls.length) break;

    messages.push({
      role: 'assistant',
      content: result.content || null,
      tool_calls: result.toolCalls,
    });

    for (const tc of result.toolCalls) {
      let args: any = {};
      try {
        args = JSON.parse(tc.function.arguments || '{}');
      } catch {
        args = {};
      }
      const out = await execute(tc.function.name, args);
      messages.push({ role: 'tool', content: out, tool_call_id: tc.id });
    }
  }

  return { content, messages };
}
