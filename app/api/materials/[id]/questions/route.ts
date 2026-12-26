import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { guard } from '@/lib/api-guard';
import { generateQuestionsFromText, packQuestionMeta, type QuestionFormat, type GeneratedQuestion } from '@/lib/question-gen';
import { resolveAiProviders, AI_FEATURES_ENABLED } from '@/lib/ai';
import { pointsFor } from '@/lib/cbt/constants';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { assertAiGenerationAllowed, clampQuestionCount } from '@/lib/subscription';

export const maxDuration = 300;

const ALLOWED: QuestionFormat[] = ['MCQ', 'TRUE_FALSE', 'FILL_BLANK', 'THEORY'];

function toRow(q: GeneratedQuestion, materialId: string, authorId: string) {
  const explanation = packQuestionMeta(q.explanation || '', q.difficulty || 'medium', q.topic || 'General');
  return {
    type: q.type,
    question: q.question,
    options: q.options ? JSON.stringify(q.options) : null,
    answer: q.answer,
    explanation,
    points: pointsFor(q.type),
    sourceId: materialId,
    authorId,
  };
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { ok, user, response } = await guard();
  if (!ok || !user) return response!;

  if (!AI_FEATURES_ENABLED) {
    return NextResponse.json(
      {
        error:
          'AI question generation is temporarily disabled on the server (AI_FEATURES_ENABLED is not true). Ask the admin to enable it in Vercel env, or add questions manually.',
      },
      { status: 503 }
    );
  }

  // Plan limits (Free vs Premium) — this is how the app monetizes.
  const planGate = await assertAiGenerationAllowed(user.userId);
  if (planGate.ok === false) return planGate.response;

  // Extra safety against abuse (paid tiers still capped per hour).
  const genLimit = await checkRateLimit(`question-gen:${user.userId}`, 60 * 60 * 1000, planGate.tier === 'FREE' ? 8 : 40);
  if (!genLimit.ok) return rateLimitResponse(genLimit);

  const { id } = await params;

  const material = await prisma.material.findUnique({ where: { id } });
  if (!material) return NextResponse.json({ error: 'Material not found' }, { status: 404 });
  if (material.userId !== user.userId) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = await req.json().catch(() => null);
  const rawFormats: string[] = body?.formats && Array.isArray(body.formats) ? body.formats : [];
  const formats: QuestionFormat[] = rawFormats.filter((f): f is QuestionFormat => (ALLOWED as string[]).includes(f));
  if (rawFormats.length > 0 && formats.length === 0) {
    return NextResponse.json(
      { error: 'Invalid formats. Use MCQ, TRUE_FALSE, FILL_BLANK or THEORY.' },
      { status: 422 }
    );
  }
  const requested = Math.max(Number(body?.count) || 2, 1);
  const perFormatTarget = clampQuestionCount(requested, planGate.maxQuestionsPerRun);
  const save = body?.save === true;

  if (!material.text || material.text.trim().length < 40) {
    return NextResponse.json(
      {
        error:
          'This document has little or no readable text. If it is a scanned PDF, OCR may have failed — try a text PDF or paste notes as .txt.',
      },
      { status: 422 }
    );
  }

  const providers = await resolveAiProviders(user.userId);
  if (providers.length === 0) {
    return NextResponse.json(
      {
        error:
          'No AI API key configured. Add your Gemini (or other) API key in Settings, then try again.',
        code: 'NO_API_KEY',
      },
      { status: 422 }
    );
  }

  const result = await Promise.race([
    generateQuestionsFromText(material.text, formats.length ? formats : ['MCQ'], perFormatTarget, providers),
    new Promise<{ questions: GeneratedQuestion[]; usedFallback: boolean }>((resolve) =>
      setTimeout(() => resolve({ questions: [], usedFallback: true }), 280000)
    ),
  ]);

  if (result.usedFallback || result.questions.length === 0) {
    return NextResponse.json(
      {
        error:
          'AI could not generate real exam questions from this document. Check that your API key in Settings is valid and has quota, then try again.',
        code: 'GENERATION_FAILED',
        usedFallback: true,
        providerTried: providers.map((p) => `${p.provider}:${p.model}`).slice(0, 4),
      },
      { status: 422 }
    );
  }

  const generated = result.questions;

  let savedIds: string[] = [];
  if (save) {
    const created = await prisma.question.createManyAndReturn({
      data: generated.map((q) => toRow(q, material.id, user.userId)),
      select: { id: true },
    });
    savedIds = created.map((c) => c.id);
  }

  return NextResponse.json({
    questions: generated.map((q, i) => ({
      id: savedIds[i],
      type: q.type,
      question: q.question,
      options: q.options,
      answer: q.answer,
      explanation: q.explanation,
      difficulty: q.difficulty,
      topic: q.topic,
      points: pointsFor(q.type),
    })),
    count: generated.length,
    saved: save && savedIds.length === generated.length,
    usedFallback: false,
    plan: planGate.tier,
  });
}
