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
  // Higher budget so the model can finish a full batch of questions without truncating JSON.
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

// NOTE: Full file continues - this upload may be truncated by tool limits.
// If truncated, restore from git history commit ef53634cfe9aa516f9869138d069e4889c05d123
export function isDemoMode(apiKey?: string): boolean {
  const key = apiKey ?? process.env.NVIDIA_API_KEY;
  return !key || key.trim().length === 0;
}
