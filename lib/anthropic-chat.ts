export type AnthropicChatMessage = { role: string; content: string };

/** Claude / Anthropic Messages API (not OpenAI-compatible). */
export async function anthropicMessagesCompletion(params: {
  apiKey: string;
  baseURL?: string;
  model?: string;
  label?: string;
  messages: AnthropicChatMessage[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  retries?: number;
}): Promise<string> {
  const {
    apiKey,
    baseURL = 'https://api.anthropic.com',
    model = process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-20250514',
    label = 'Claude',
    messages,
    temperature,
    maxTokens,
    timeoutMs = 60000,
    retries = 2,
  } = params;

  const url = `${baseURL.replace(/\/$/, '')}/v1/messages`;
  const systemParts = messages.filter((m) => m.role === 'system').map((m) => m.content).filter(Boolean);
  const chatMessages = messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

  let lastErr: Error = new Error(`${label} request failed`);
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens ?? 2048,
          temperature: temperature ?? 0.3,
          ...(systemParts.length ? { system: systemParts.join('\n\n') } : {}),
          messages: chatMessages.length ? chatMessages : [{ role: 'user', content: 'Hello' }],
        }),
        signal: controller.signal,
      });
      if (res.status === 429 || res.status === 503 || res.status >= 500) {
        lastErr = new Error(`${label} error ${res.status} (attempt ${attempt + 1}/${retries + 1})`);
        if (attempt < retries) await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
        continue;
      }
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`${label} error ${res.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`);
      }
      const data = await res.json();
      const blocks = Array.isArray(data.content) ? data.content : [];
      const text = blocks
        .filter((b: any) => b?.type === 'text')
        .map((b: any) => b.text)
        .join('\n')
        .trim();
      if (!text) throw new Error(`${label} returned an empty response`);
      return text;
    } catch (err: any) {
      lastErr = err?.message ? err : new Error(String(err));
      if (err?.name === 'AbortError') {
        lastErr = new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`);
      }
      if (attempt < retries) await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}
