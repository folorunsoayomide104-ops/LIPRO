import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';

export type PlanTier = 'FREE' | 'PREMIUM' | 'ULTIMATE';

export interface PlanLimits {
  /** Max AI question-generation runs per day */
  aiGenerationsPerDay: number;
  /** Max questions requested in one run */
  maxQuestionsPerRun: number;
  /** Max flashcard generation runs per day */
  flashcardRunsPerDay: number;
  /** Max new materials (uploads) per day */
  uploadsPerDay: number;
}

/** Product limits — Free is tryable; paid unlocks volume. */
export const PLAN_LIMITS: Record<PlanTier, PlanLimits> = {
  FREE: {
    aiGenerationsPerDay: 5,
    maxQuestionsPerRun: 10,
    flashcardRunsPerDay: 3,
    uploadsPerDay: 3,
  },
  PREMIUM: {
    aiGenerationsPerDay: 80,
    maxQuestionsPerRun: 50,
    flashcardRunsPerDay: 40,
    uploadsPerDay: 40,
  },
  ULTIMATE: {
    aiGenerationsPerDay: 200,
    maxQuestionsPerRun: 100,
    flashcardRunsPerDay: 100,
    uploadsPerDay: 100,
  },
};

export function normalizeTier(raw: string | null | undefined): PlanTier {
  const t = (raw || 'FREE').toUpperCase();
  if (t === 'PREMIUM' || t === 'ULTIMATE') return t;
  return 'FREE';
}

/**
 * Paid tier only if not expired. Expired → treated as FREE.
 */
export async function getEffectiveTier(userId: string): Promise<{
  tier: PlanTier;
  limits: PlanLimits;
  expired: boolean;
  expiry: Date | null;
}> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { subscriptionTier: true, subscriptionExpiry: true },
  });
  let tier = normalizeTier(u?.subscriptionTier);
  let expired = false;
  const expiry = u?.subscriptionExpiry ?? null;
  if (tier !== 'FREE' && expiry && expiry.getTime() < Date.now()) {
    tier = 'FREE';
    expired = true;
  }
  return { tier, limits: PLAN_LIMITS[tier], expired, expiry };
}

export function upgradeRequiredResponse(message: string) {
  return NextResponse.json(
    {
      error: message,
      code: 'UPGRADE_REQUIRED',
      upgradeUrl: '/subscription',
    },
    { status: 402 }
  );
}

/** Daily AI question generation quota. */
export async function assertAiGenerationAllowed(userId: string): Promise<
  | { ok: true; tier: PlanTier; limits: PlanLimits; maxQuestionsPerRun: number }
  | { ok: false; response: NextResponse }
> {
  const { tier, limits } = await getEffectiveTier(userId);
  const windowMs = 24 * 60 * 60 * 1000;
  const rl = await checkRateLimit(`plan:ai-gen:${userId}`, windowMs, limits.aiGenerationsPerDay);
  if (!rl.ok) {
    if (tier === 'FREE') {
      return {
        ok: false,
        response: upgradeRequiredResponse(
          `Free plan allows ${limits.aiGenerationsPerDay} AI practice runs per day. Upgrade to Premium for more.`
        ),
      };
    }
    return { ok: false, response: rateLimitResponse(rl) };
  }
  return { ok: true, tier, limits, maxQuestionsPerRun: limits.maxQuestionsPerRun };
}

/** Cap requested question count by plan. */
export function clampQuestionCount(requested: number, maxPerRun: number): number {
  const n = Math.max(1, Math.floor(Number(requested) || 1));
  return Math.min(n, maxPerRun);
}

export async function assertFlashcardGenerationAllowed(userId: string): Promise<
  | { ok: true }
  | { ok: false; response: NextResponse }
> {
  const { tier, limits } = await getEffectiveTier(userId);
  const windowMs = 24 * 60 * 60 * 1000;
  const rl = await checkRateLimit(`plan:flash:${userId}`, windowMs, limits.flashcardRunsPerDay);
  if (!rl.ok) {
    if (tier === 'FREE') {
      return {
        ok: false,
        response: upgradeRequiredResponse(
          `Free plan allows ${limits.flashcardRunsPerDay} flashcard runs per day. Upgrade for more.`
        ),
      };
    }
    return { ok: false, response: rateLimitResponse(rl) };
  }
  return { ok: true };
}

export async function assertUploadAllowed(userId: string): Promise<
  | { ok: true }
  | { ok: false; response: NextResponse }
> {
  const { tier, limits } = await getEffectiveTier(userId);
  const windowMs = 24 * 60 * 60 * 1000;
  const rl = await checkRateLimit(`plan:upload:${userId}`, windowMs, limits.uploadsPerDay);
  if (!rl.ok) {
    if (tier === 'FREE') {
      return {
        ok: false,
        response: upgradeRequiredResponse(
          `Free plan allows ${limits.uploadsPerDay} document uploads per day. Upgrade to Premium for more.`
        ),
      };
    }
    return { ok: false, response: rateLimitResponse(rl) };
  }
  return { ok: true };
}
