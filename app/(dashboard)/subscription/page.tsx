import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { UpgradeButton } from '@/components/dashboard/upgrade-button';
import { Check } from 'lucide-react';
import { PLAN_LIMITS, normalizeTier } from '@/lib/subscription';

const PLANS = [
  {
    name: 'Free',
    price: '₦0',
    tier: 'FREE' as const,
    desc: 'Try LIPRO with your own AI key',
    features: [
      `${PLAN_LIMITS.FREE.aiGenerationsPerDay} AI practice runs / day`,
      `Up to ${PLAN_LIMITS.FREE.maxQuestionsPerRun} questions per run`,
      `${PLAN_LIMITS.FREE.uploadsPerDay} document uploads / day`,
      `${PLAN_LIMITS.FREE.flashcardRunsPerDay} flashcard runs / day`,
      'You add your own free Gemini (or other) API key in Settings',
    ],
  },
  {
    name: 'Premium',
    price: '₦1,700/mo',
    tier: 'PREMIUM' as const,
    desc: 'For serious exam prep',
    highlight: true,
    features: [
      `${PLAN_LIMITS.PREMIUM.aiGenerationsPerDay} AI practice runs / day`,
      `Up to ${PLAN_LIMITS.PREMIUM.maxQuestionsPerRun} questions per run`,
      `${PLAN_LIMITS.PREMIUM.uploadsPerDay} uploads / day`,
      'Full CBT + all question formats',
      'Still uses your own API key (we do not bill AI usage)',
    ],
  },
  {
    name: 'Ultimate',
    price: '₦3,000/mo',
    tier: 'ULTIMATE' as const,
    desc: 'Maximum study volume',
    features: [
      `${PLAN_LIMITS.ULTIMATE.aiGenerationsPerDay} AI runs / day`,
      `Up to ${PLAN_LIMITS.ULTIMATE.maxQuestionsPerRun} questions per run`,
      'Highest upload & flashcard limits',
      'Best for heavy weekly revision',
      'Your API key — our platform limits',
    ],
  },
];

export default async function SubscriptionPage() {
  const session = await getSession();
  if (!session) redirect('/login');
  const me = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { subscriptionTier: true, subscriptionExpiry: true },
  });
  const tier = normalizeTier(me?.subscriptionTier);
  const expired =
    tier !== 'FREE' && me?.subscriptionExpiry && me.subscriptionExpiry.getTime() < Date.now();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Subscriptions</h1>
        <p className="mt-1 text-sm text-studio-subtle">
          Current plan:{' '}
          <Badge tone="purple">{expired ? 'FREE (expired)' : tier}</Badge>
        </p>
        <p className="mt-2 max-w-2xl text-sm text-studio-muted">
          You pay LIPRO for higher daily limits on the study app. AI costs stay on your own key
          (Gemini free tier is enough for many students).
        </p>
      </div>
      <div className="grid gap-6 md:grid-cols-3">
        {PLANS.map((plan) => (
          <Card key={plan.tier} className={plan.highlight ? 'ring-2 ring-studio-border' : ''}>
            <CardHeader>
              <CardTitle>{plan.name}</CardTitle>
              <CardDescription>{plan.desc}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold">{plan.price}</div>
              <ul className="mt-4 space-y-2">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-sm">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-studio-primary" />
                    {f}
                  </li>
                ))}
              </ul>
              {tier === plan.tier && !expired ? (
                <Badge tone="green" className="mt-6">
                  Current plan
                </Badge>
              ) : plan.tier === 'FREE' ? null : (
                <UpgradeButton plan={plan.tier.toLowerCase() as 'premium' | 'ultimate'} />
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
