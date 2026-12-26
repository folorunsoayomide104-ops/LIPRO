import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { guard } from '@/lib/api-guard';
import { generateFlashcardsFromText, fallbackGenerate, type GeneratedFlashcard } from '@/lib/flashcard-gen';
import { resolveAiProviders, AI_FEATURES_ENABLED } from '@/lib/ai';
import { assertFlashcardGenerationAllowed } from '@/lib/subscription';

export const maxDuration = 300;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { ok, user, response } = await guard();
  if (!ok || !user) return response!;

  const flashGate = await assertFlashcardGenerationAllowed(user.userId);
  if (flashGate.ok === false) return flashGate.response;

  if (!AI_FEATURES_ENABLED) {
    return NextResponse.json(
      { error: 'AI features are temporarily disabled on the server.' },
      { status: 503 }
    );
  }

  const { id } = await params;
  const material = await prisma.material.findUnique({ where: { id } });
  if (!material) return NextResponse.json({ error: 'Material not found' }, { status: 404 });
  if (material.userId !== user.userId) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  if (!material.text || material.text.trim().length < 40) {
    return NextResponse.json(
      { error: 'This document has little or no readable text for flashcards.' },
      { status: 422 }
    );
  }

  const body = await req.json().catch(() => null);
  const count = Math.min(Math.max(Number(body?.count) || 10, 1), 40);
  const save = body?.save !== false;

  const providers = await resolveAiProviders(user.userId);
  if (providers.length === 0) {
    return NextResponse.json(
      {
        error: 'No AI API key configured. Add a key in Settings, then try again.',
        code: 'NO_API_KEY',
      },
      { status: 422 }
    );
  }

  let cards: GeneratedFlashcard[] = [];
  try {
    const result = await generateFlashcardsFromText(material.text, count, providers);
    cards = result.cards || [];
  } catch (err: any) {
    console.error('Flashcard generation failed:', err?.message || err);
  }

  if (!cards.length) {
    return NextResponse.json(
      {
        error: 'Could not generate flashcards. Check your API key in Settings and try again.',
        code: 'GENERATION_FAILED',
      },
      { status: 422 }
    );
  }

  let saved = 0;
  if (save) {
    await prisma.flashcard.createMany({
      data: cards.map((c) => ({
        userId: user.userId,
        materialId: material.id,
        courseId: material.courseId,
        front: c.front,
        back: c.back,
      })),
    });
    saved = cards.length;
  }

  return NextResponse.json({ cards, count: cards.length, saved });
}
