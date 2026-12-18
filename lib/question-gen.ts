export type QuestionFormat = 'MCQ' | 'TRUE_FALSE' | 'FILL_BLANK' | 'THEORY';

import { nvidiaChatCompletion } from '@/lib/nvidia';
import type { AiProviderConfig } from '@/lib/ai';

function providerLabel(cfg: AiProviderConfig): string {
  if (cfg.provider === 'gemini') return 'Gemini';
  return 'NVIDIA NIM';
}

function concurrencyFor(cfg: AiProviderConfig): number {
  if (cfg.provider === 'gemini') return 1;
  return 4;
}

function perCallFor(cfg: AiProviderConfig): number {
  return cfg.provider === 'gemini' ? 25 : 10;
}

function maxTokensFor(cfg: AiProviderConfig, count: number): number {
  const cap = cfg.provider === 'gemini' ? 16000 : 8000;
  return Math.min(cap, count * 280 + 800);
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

function normalizeDifficulty(raw: unknown): QuestionDifficulty {
  if (typeof raw !== 'string') return 'medium';
  const k = raw.toLowerCase().trim();
  if (k === 'easy' || k === 'e' || k === 'basic' || k === 'recall') return 'easy';
  if (k === 'hard' || k === 'h' || k === 'difficult' || k === 'advanced' || k === 'analysis') return 'hard';
  return 'medium';
}

export function isDemoMode(apiKey?: string): boolean {
  const key = apiKey ?? process.env.NVIDIA_API_KEY;
  return !key || key.trim().length === 0;
}

export function fallbackGenerate(text: string, formats: QuestionFormat[], countPerFormat: number): GeneratedQuestion[] {
  const sentences = text
    .split(/[.\n]+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length > 25 && s.length < 200 && /\w{4,}/.test(s));
  const words = text.split(/\s+/).filter((w) => w.length >= 6 && /^[A-Za-z][A-Za-z\-]+$/.test(w));
  const uniqueWords = Array.from(new Set(words));
  const keyword = (n: number) =>
    uniqueWords.length ? uniqueWords[Math.floor((uniqueWords.length * (n % 7)) / 8) % uniqueWords.length]! : 'this concept';
  const targets = formats.length ? formats : (['MCQ'] as QuestionFormat[]);
  const questions: GeneratedQuestion[] = [];
  for (const type of targets) {
    for (let i = 0; i < countPerFormat; i++) {
      const sentence = sentences.length ? sentences[(i + questions.length) % sentences.length]! : text.slice(0, 160);
      const kw = keyword(i + 1 + questions.length);
      if (type === 'MCQ') {
        questions.push({
          type: 'MCQ',
          question: `Which of the following best relates to "${kw}" in the material?`,
          options: [sentence.slice(0, 80) || kw, `Unrelated option about ${kw}`, 'None of the above', 'All of the above'],
          answer: sentence.slice(0, 80) || kw,
          explanation: 'Demo question — add an NVIDIA API key in Settings for real generated questions.',
          difficulty: 'medium',
          topic: kw,
        });
      } else if (type === 'TRUE_FALSE') {
        questions.push({
          type: 'TRUE_FALSE',
          question: `The material discusses "${kw}".`,
          options: ['True', 'False'],
          answer: 'True',
          explanation: 'Demo question — add an NVIDIA API key in Settings for real generated questions.',
          difficulty: 'easy',
          topic: kw,
        });
      } else if (type === 'FILL_BLANK') {
        questions.push({
          type: 'FILL_BLANK',
          question: `Complete: key idea related to ___ in this material.`,
          options: null,
          answer: kw,
          explanation: 'Demo question — add an NVIDIA API key in Settings for real generated questions.',
          difficulty: 'medium',
          topic: kw,
        });
      } else {
        questions.push({
          type: 'THEORY',
          question: `Explain "${kw}" based on the material.`,
          options: null,
          answer: sentence || `Explain ${kw} from the notes.`,
          explanation: 'Demo question — add an NVIDIA API key in Settings for real generated questions.',
          difficulty: 'medium',
          topic: kw,
        });
      }
    }
  }
  return questions;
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
    return { questions: fallbackGenerate(text, targets, countPerFormat), usedFallback: true };
  }

  // Lightweight path: ask the model once per format with the requested count.
  // Full multi-round pipeline lives in git history (ef53634); this restores a
  // working generator so CBT / exam creation is not dead while we expand features.
  const all: GeneratedQuestion[] = [];
  for (const cfg of candidates) {
    try {
      for (const fmt of targets) {
        const content = await nvidiaChatCompletion({
          apiKey: cfg.apiKey,
          baseURL: cfg.baseURL,
          model: cfg.model,
          label: providerLabel(cfg),
          messages: [
            {
              role: 'system',
              content:
                'You are a senior Nigerian university examiner. Generate ONLY a valid JSON array of question objects. No markdown. Each object: type, question, options (4 strings for MCQ else null), answer (full option text for MCQ; True/False for TRUE_FALSE), explanation, difficulty (easy|medium|hard), topic. Facts MUST come from the material only.',
            },
            {
              role: 'user',
              content: `Material:\n---\n${text.slice(0, 12000)}\n---\nWrite EXACTLY ${countPerFormat} ${FORMAT_LABELS[fmt]} question(s). type must be "${fmt}". Return a JSON array only.`,
            },
          ],
          temperature: 0.35,
          maxTokens: maxTokensFor(cfg, countPerFormat),
          timeoutMs: 60000,
          retries: 2,
        });
        const extracted = extractJsonArraySafe(content, fmt);
        all.push(...extracted);
      }
      if (all.length > 0) {
        return { questions: all.slice(0, countPerFormat * targets.length), usedFallback: false };
      }
    } catch (err: any) {
      console.error(`Question generation failed on ${cfg.provider}:`, err?.message || err);
    }
  }

  return { questions: fallbackGenerate(text, targets, countPerFormat), usedFallback: true };
}

function extractJsonArraySafe(raw: string, forcedType: QuestionFormat): GeneratedQuestion[] {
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
      try {
        parsed = JSON.parse(cleaned.slice(start, end + 1).replace(/,\s*([}\]])/g, '$1'));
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
      const type = (['MCQ', 'TRUE_FALSE', 'FILL_BLANK', 'THEORY'].includes(q.type) ? q.type : forcedType) as QuestionFormat;
      let options = Array.isArray(q.options) ? q.options.map(String) : null;
      let answer = String(q.answer);
      if (type === 'TRUE_FALSE') {
        options = ['True', 'False'];
        answer = /^f|false|no|n$/i.test(answer.trim()) ? 'False' : 'True';
      }
      if (type === 'MCQ' && options && options.length >= 2) {
        const match = options.find((o: string) => o.trim().toLowerCase() === answer.trim().toLowerCase());
        if (match) answer = match;
        else if (/^[A-Da-d]$/.test(answer.trim())) {
          const idx = answer.trim().toUpperCase().charCodeAt(0) - 65;
          if (options[idx]) answer = options[idx];
        }
      }
      const d = String(q.difficulty || 'medium').toLowerCase();
      const difficulty: QuestionDifficulty = d === 'easy' || d === 'hard' ? d : 'medium';
      return {
        type,
        question: String(q.question),
        options,
        answer,
        explanation: q.explanation ? String(q.explanation) : '',
        difficulty,
        topic: String(q.topic || q.concept || 'General').slice(0, 80),
      };
    });
}
