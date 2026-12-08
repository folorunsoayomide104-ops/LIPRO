import { resolveNvidiaApiKey, NVIDIA_BASE_URL } from './ai';

/**
 * Vision model chain. The previous default (meta/llama-3.2-11b-vision-instruct)
 * started returning HTTP 410 Gone on NVIDIA NIM. Keep a short ordered list so
 * we can fall through if any single model is retired or rate-limited.
 *
 * Override the whole chain with NVIDIA_VISION_MODEL (single model) or
 * NVIDIA_VISION_MODEL_CHAIN (comma-separated) in env.
 */
const DEFAULT_VISION_MODELS = [
  'nvidia/llama-3.1-nemotron-nano-vl-8b-v1', // document intelligence / OCR focused
  'nvidia/nemotron-nano-12b-v2-vl',
  'meta/llama-3.2-90b-vision-instruct',
];

function resolveVisionModels(): string[] {
  const single = process.env.NVIDIA_VISION_MODEL?.trim();
  if (single) return [single];

  const chain = process.env.NVIDIA_VISION_MODEL_CHAIN?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (chain && chain.length > 0) return chain;

  return DEFAULT_VISION_MODELS;
}

/**
 * Vision/OCR is resolved independently of the chat provider — same
 * reasoning as embeddings (lib/embeddings.ts). Confirmed directly against
 * Groq's live model catalog: it currently offers no vision-capable model
 * at all (the previous default, llama-3.2-11b-vision-preview, no longer
 * exists there), so routing through whichever provider is configured for
 * chat silently broke every image/scanned-PDF read for a Groq-configured
 * account — including this app's own server-level key. NVIDIA NIM is the
 * only provider integrated here that actually hosts a working vision
 * model, so this always uses an NVIDIA key regardless of what's set for
 * chat, and fails with a clear message when no NVIDIA key exists.
 */
export async function extractTextFromImage(buffer: Buffer, userId: string): Promise<string> {
  const apiKey = await resolveNvidiaApiKey(userId);
  if (!apiKey) {
    throw new Error('Reading images/scanned documents needs an NVIDIA API key. Add one in Settings.');
  }

  const mimeType = sniffMimeType(buffer);
  const base64 = buffer.toString('base64');
  const models = resolveVisionModels();

  let lastStatus = 0;
  let lastDetail = '';

  for (const model of models) {
    try {
      const res = await fetch(`${NVIDIA_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 4000,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: 'Extract ALL text from this image verbatim. Preserve the original wording exactly. Output only the extracted text, with no commentary or preamble.',
                },
                {
                  type: 'image_url',
                  image_url: { url: `data:${mimeType};base64,${base64}` },
                },
              ],
            },
          ],
        }),
      });

      if (res.ok) {
        const data = await res.json();
        const content: string = data.choices?.[0]?.message?.content || '';
        const text = content.trim();
        if (text) return text;
        // Empty content → try next model rather than hard-failing
        lastStatus = res.status;
        lastDetail = 'empty response';
        continue;
      }

      // 410 Gone / 404 Not Found → model retired, try next
      if (res.status === 410 || res.status === 404) {
        lastStatus = res.status;
        lastDetail = await res.text().catch(() => '');
        continue;
      }

      // Other errors (401, 429, 5xx) — surface immediately
      const detail = await res.text().catch(() => '');
      throw new Error(`Vision model request failed: ${res.status}${detail ? ` — ${detail.slice(0, 200)}` : ''}`);
    } catch (err: any) {
      // Network / timeout style errors — try next model if we still have options
      if (models.indexOf(model) < models.length - 1) {
        lastStatus = 0;
        lastDetail = err?.message || 'request failed';
        continue;
      }
      throw err;
    }
  }

  throw new Error(
    `Vision model request failed: ${lastStatus || 'all models unavailable'}` +
      (lastDetail ? ` — ${lastDetail.slice(0, 200)}` : '')
  );
}

function sniffMimeType(buffer: Buffer): string {
  if (buffer.length < 4) return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer[0] === 0x89 && buffer.toString('ascii', 1, 4) === 'PNG') return 'image/png';
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) return 'image/gif';
  if (buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46) return 'image/webp';
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return 'image/bmp';
  return 'image/png';
}
