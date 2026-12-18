export type QuestionFormat = 'MCQ' | 'TRUE_FALSE' | 'FILL_BLANK' | 'THEORY';

import { nvidiaChatCompletion } from '@/lib/nvidia';
import type { AiProviderConfig } from '@/lib/ai';

function providerLabel(cfg: AiProviderConfig): string {
  if (cfg.provider === 'gemini') return 'Gemini';
  return 'NVIDIA NIM';
}

function maxTokensFor(cfg: AiProviderConfig, count: number): number {
  const cap = cfg.provider === 'gemini' ? 16000 : 8000;
  return Math.min(cap, count * 300 + 800);
}

export const FORMAT_LABELS: Record<QuestionFormat, string> = {
  MCQ: 'Multiple Choice',
  TRUE_FALSE: 'True / False',
  FILL_BLANK: 'Fill in the Blank',
  THEORY: 'Theory / Essay',
};

export type QuestionDifficulty = 'easy' | 'medium' | 'hard';

export interface GeneratedQuestion {
  type: QuestionFormat;
  question: string;
  options: string[] | null;
  answer: string;
  explanation: string;
  difficulty: QuestionDifficulty;
  topic: string;
}

export function packQuestionMeta(explanation: string, difficulty: QuestionDifficulty, topic: string): string {
  const meta = JSON.stringify({ d: difficulty, t: topic.slice(0, 80) });
  const body = explanation.replace(/^\u00a7META\u00a7.*?\u00a7\u00a7\s*/s, '').trim();
  return `§META§${meta}§§ ${body}`.trim();
}

export function unpackQuestionMeta(explanation: string | null | undefined): {
  explanation: string;
  difficulty: QuestionDifficulty | null;
  topic: string | null;
} {
  if (!explanation) return { explanation: '', difficulty: null, topic: null };
  const m = explanation.match(/^\u00a7META\u00a7(.+?)\u00a7\u00a7\s*([\s\S]*)$/);
  if (!m) return { explanation, difficulty: null, topic: null };
  try {
    const parsed = JSON.parse(m[1]);
    const d = parsed?.d;
    const difficulty: QuestionDifficulty | null =
      d === 'easy' || d === 'medium' || d === 'hard' ? d : null;
    const topic = typeof parsed?.t === 'string' && parsed.t.trim() ? parsed.t.trim() : null;
    return { explanation: (m[2] || '').trim(), difficulty, topic };
  } catch {
    return { explanation, difficulty: null, topic: null };
  }
}

export function isDemoMode(apiKey?: string): boolean {
  const key = apiKey ?? process.env.NVIDIA_API_KEY;
  return !key || key.trim().length === 0;
}

const SYSTEM_PROMPT = `You are a senior Nigerian university examiner writing a real CA / semester exam paper from lecture notes.
Generate ONLY a valid JSON array — no markdown, no code fences, no commentary.

Hard rules:
- Every fact in question, options, answer and explanation MUST come from the material. Never invent.
- Write REAL exam questions a lecturer would set — definitions, principles, steps, comparisons, clinical application. NOT "which best relates to word X".
- MCQ: exactly 4 options, one correct. "answer" is the FULL text of the correct option (never A/B/C/D).
- TRUE_FALSE: answer is exactly "True" or "False".
- FILL_BLANK: use "___" in the question; answer is the missing term from the material.
- THEORY: 2–4 sentence model answer grounded in the material.
- Include one-sentence explanation citing the material.
- "type" is exactly MCQ, TRUE_FALSE, FILL_BLANK, or THEORY.
- "difficulty" is exactly easy, medium, or hard.
- "topic" is a short 2–6 word label from the material.
- Mix ~30% easy, ~50% medium, ~20% hard.
- Distractors must be plausible related ideas from the material, not "None of the above" / "All of the above" / "Unrelated option".`;

function buildUserPrompt(text: string, format: QuestionFormat, count: number): string {
  return `Lecture material:\n---\n${text}\n---\n\nWrite EXACTLY ${count} ${FORMAT_LABELS[format]} question(s) a Nigerian university lecturer would put on a real exam from this material.\nEach question must test a DIFFERENT important concept.\nReturn a JSON array of objects with keys: type, question, options, answer, explanation, difficulty, topic.\nSet type to "${format}" on every object.`;
}

function normalizeDifficulty(raw: unknown): QuestionDifficulty {
  if (typeof raw !== 'string') return 'medium';
  const k = raw.toLowerCase().trim();
  if (k === 'easy' || k === 'e' || k === 'basic' || k === 'recall') return 'easy';
  if (k === 'hard' || k === 'h' || k === 'difficult' || k === 'advanced' || k === 'analysis') return 'hard';
  return 'medium';
}

function looksLikeDemoQuestion(q: GeneratedQuestion): boolean {
  const s = `${q.question} ${(q.options || []).join(' ')}`.toLowerCase();
  return (
    /which of the following best relates to/.test(s) ||
    /unrelated option about/.test(s) ||
    /add an nvidia api key/.test(s)
  );
}

export function extractJsonArray(raw: string, forcedType?: QuestionFormat): GeneratedQuestion[] {
  let cleaned = raw.trim();
  const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) cleaned = fence[1].trim();

  let parsed: any = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('[');
    const end = cleaned.lastIndexOf(']');
    if (start >= 0 && end > start) {
      const slice = cleaned.slice(start, end + 1).replace(/,\s*([}\]])/g, '$1').replace(/[\u201C\u201D]/g, '"');
      try {
        parsed = JSON.parse(slice);
      } catch {
        parsed = null;
      }
    }
  }

  const arr = Array.isArray(parsed) ? parsed : parsed?.questions;
  if (!Array.isArray(arr)) return [];

  return arr
    .filter((q: any) => q && typeof q.question === 'string' && typeof q.answer === 'string')
    .map((q: any) => {
      const type = (
        ['MCQ', 'TRUE_FALSE', 'FILL_BLANK', 'THEORY'].includes(q.type) ? q.type : forcedType || 'MCQ'
      ) as QuestionFormat;
      let options = Array.isArray(q.options) ? q.options.map(String) : null;
      let answer = String(q.answer);

      if (type === 'TRUE_FALSE') {
        options = ['True', 'False'];
        answer = /^(f|false|no|n)$/i.test(answer.trim()) ? 'False' : 'True';
      }

      if (type === 'MCQ' && options && options.length >= 2) {
        const exact = options.find((o) => o.trim().toLowerCase() === answer.trim().toLowerCase());
        if (exact) answer = exact;
        else {
          const letter = answer.trim().match(/^\(?([A-Da-d])\)?[).]?$/);
          if (letter) {
            const idx = letter[1]!.toUpperCase().charCodeAt(0) - 65;
            if (options[idx]) answer = options[idx]!;
          }
        }
        // Pad / trim to 4 options
        while (options.length < 4) options.push(`Option ${options.length + 1}`);
        options = options.slice(0, 4);
      }

      return {
        type,
        question: String(q.question).trim(),
        options,
        answer,
        explanation: q.explanation ? String(q.explanation) : '',
        difficulty: normalizeDifficulty(q.difficulty),
        topic: String(q.topic || q.concept || 'General').trim().slice(0, 80) || 'General',
      } as GeneratedQuestion;
    })
    .filter((q) => !looksLikeDemoQuestion(q));
}

export function fallbackGenerate(text: string, formats: QuestionFormat[], countPerFormat: number): GeneratedQuestion[] {
  // Last-resort only. Prefer empty over convincing junk when the UI can show an error.
  const sentences = text
    .split(/[.\n]+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length > 40 && s.length < 220);
  const targets = formats.length ? formats : (['MCQ'] as QuestionFormat[]);
  const out: GeneratedQuestion[] = [];
  for (const type of targets) {
    for (let i = 0; i < countPerFormat; i++) {
      const sentence = sentences[i % Math.max(1, sentences.length)] || text.slice(0, 160);
      const topic = sentence.split(/\s+/).slice(0, 4).join(' ') || 'General';
      if (type === 'MCQ') {
        out.push({
          type: 'MCQ',
          question: `According to the material, which statement is correct?`,
          options: [
            sentence.slice(0, 100),
            'This statement is not supported by the material',
            'The material does not address this topic',
            'Insufficient information in the notes',
          ],
          answer: sentence.slice(0, 100),
          explanation: '[demo] AI generation unavailable — add a working NVIDIA API key in Settings.',
          difficulty: 'medium',
          topic,
        });
      } else if (type === 'TRUE_FALSE') {
        out.push({
          type: 'TRUE_FALSE',
          question: sentence.endsWith('.') ? sentence : `${sentence}.`,
          options: ['True', 'False'],
          answer: 'True',
          explanation: '[demo] AI generation unavailable — add a working NVIDIA API key in Settings.',
          difficulty: 'easy',
          topic,
        });
      } else if (type === 'FILL_BLANK') {
        const words = sentence.split(/\s+/);
        const blank = words[Math.min(3, words.length - 1)] || 'concept';
        out.push({
          type: 'FILL_BLANK',
          question: sentence.replace(blank, '___'),
          options: null,
          answer: blank,
          explanation: '[demo] AI generation unavailable — add a working NVIDIA API key in Settings.',
          difficulty: 'medium',
          topic,
        });
      } else {
        out.push({
          type: 'THEORY',
          question: `Summarise the key point from this part of the material.`,
          options: null,
          answer: sentence,
          explanation: '[demo] AI generation unavailable — add a working NVIDIA API key in Settings.',
          difficulty: 'medium',
          topic,
        });
      }
    }
  }
  return out;
}

async function generateBatch(
  text: string,
  format: QuestionFormat,
  count: number,
  cfg: AiProviderConfig,
  retries: number
): Promise<GeneratedQuestion[]> {
  const content = await nvidiaChatCompletion({
    apiKey: cfg.apiKey,
    baseURL: cfg.baseURL,
    model: cfg.model,
    label: providerLabel(cfg),
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: buildUserPrompt(text.slice(0, 14000), format, count) },
    ],
    temperature: 0.35,
    maxTokens: maxTokensFor(cfg, count),
    timeoutMs: 60000,
    retries,
  });
  return extractJsonArray(content, format);
}

export async function generateQuestionsFromText(
  text: string,
  formats: QuestionFormat[],
  countPerFormat = 2,
  provider?: AiProviderConfig | AiProviderConfig[]
): Promise<{ questions: GeneratedQuestion[]; usedFallback: boolean }> {
  const targets = formats.length ? formats : (['MCQ'] as QuestionFormat[]);
  const defaultCfg: AiProviderConfig = {
    provider: 'nvidia',
    apiKey: (process.env.NVIDIA_API_KEY ?? '').trim(),
    baseURL: 'https://integrate.api.nvidia.com/v1',
    model: 'meta/llama-3.1-8b-instruct',
  };
  const candidates = (Array.isArray(provider) ? provider : provider ? [provider] : [defaultCfg]).filter(
    (c) => c.apiKey.trim().length > 0
  );

  if (candidates.length === 0) {
    console.error('Question generation: no API keys configured');
    return { questions: fallbackGenerate(text, targets, countPerFormat), usedFallback: true };
  }

  const targetTotal = countPerFormat * targets.length;
  let all: GeneratedQuestion[] = [];

  for (let i = 0; i < candidates.length && all.length < targetTotal; i++) {
    const cfg = candidates[i]!;
    const retries = i === candidates.length - 1 ? 2 : 1;
    try {
      // Ask a bit more than needed; models often under-deliver
      const ask = Math.min(countPerFormat + 2, Math.max(countPerFormat, 6));
      for (const fmt of targets) {
        if (all.filter((q) => q.type === fmt).length >= countPerFormat) continue;
        const need = countPerFormat - all.filter((q) => q.type === fmt).length;
        const batch = await generateBatch(text, fmt, Math.max(need, ask), cfg, retries);
        all.push(...batch);
        // Dedupe by question text
        const seen = new Set<string>();
        all = all.filter((q) => {
          const k = q.question.toLowerCase().replace(/\s+/g, ' ').trim();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      }
      if (all.length >= Math.ceil(targetTotal * 0.6)) {
        // Good enough — pad per format if slightly short by another smaller ask
        for (const fmt of targets) {
          const have = all.filter((q) => q.type === fmt).length;
          if (have < countPerFormat) {
            try {
              const extra = await generateBatch(text, fmt, countPerFormat - have + 1, cfg, 1);
              all.push(...extra);
            } catch {
              /* ignore top-up failure */
            }
          }
        }
        const seen = new Set<string>();
        all = all.filter((q) => {
          const k = q.question.toLowerCase().replace(/\s+/g, ' ').trim();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        if (all.length > 0) {
          return {
            questions: all.slice(0, targetTotal),
            usedFallback: false,
          };
        }
      }
    } catch (err: any) {
      console.error(`Question generation failed on ${cfg.provider}/${cfg.model}:`, err?.message || err);
    }
  }

  if (all.length > 0) {
    return { questions: all.slice(0, targetTotal), usedFallback: false };
  }

  console.error('Question generation exhausted all providers; using demo fallback');
  return { questions: fallbackGenerate(text, targets, countPerFormat), usedFallback: true };
}
