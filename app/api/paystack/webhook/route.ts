import { NextResponse, NextRequest } from 'next/server';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { prisma } from '@/lib/prisma';

const SUBSCRIPTION_PLANS = {
  premium: { amount: 1700, tier: 'PREMIUM' },
  ultimate: { amount: 3000, tier: 'ULTIMATE' },
} as const;

export async function POST(req: NextRequest) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret || secret.startsWith('sk_test_xxxx')) {
    return NextResponse.json({ error: 'Webhook is not configured' }, { status: 503 });
  }

  const raw = await req.text();
  let body: any;
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    return NextResponse.json({ error: 'Invalid webhook payload' }, { status: 400 });
  }

  const signature = req.headers.get('x-paystack-signature');
  if (!signature) return NextResponse.json({ error: 'Missing signature' }, { status: 401 });
  const expected = createHmac('sha512', secret).update(raw).digest('hex');
  const a = Buffer.from(signature, 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  if (body?.event !== 'charge.success') return NextResponse.json({ ok: true });

  const data = body?.data;
  if (data?.status !== 'success' || data?.currency !== 'NGN') {
    return NextResponse.json({ ok: true });
  }

  const metadata = data?.metadata;
  const userId = typeof metadata?.userId === 'string' ? metadata.userId : '';
  const ref = typeof data?.reference === 'string' ? data.reference : '';
  const amount = Number(data?.amount || 0) / 100;
  if (!userId || !ref || !Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ ok: true });
  }

  // Paystack retries webhooks. The unique transaction reference is the
  // idempotency guarantee, including when deliveries race one another.
  const already = await prisma.walletTxn.findUnique({ where: { reference: ref } });
  if (already) return NextResponse.json({ ok: true });

  try {
    if (metadata.type === 'WALLET_FUND') {
      await prisma.$transaction([
        prisma.user.update({ where: { id: userId }, data: { walletBalance: { increment: amount } } }),
        prisma.walletTxn.create({
          data: { userId, type: 'CREDIT', amount, reference: ref, status: 'completed' },
        }),
        prisma.notification.create({
          data: { userId, type: 'PAYMENT', title: 'Wallet funded', message: `₦${amount.toLocaleString()} was added to your wallet.` },
        }),
      ]);
      return NextResponse.json({ ok: true });
    }

    const plan = typeof metadata.plan === 'string'
      ? SUBSCRIPTION_PLANS[metadata.plan as keyof typeof SUBSCRIPTION_PLANS]
      : undefined;
    if (!plan || metadata.tier !== plan.tier || amount !== plan.amount) {
      console.warn('[PAYSTACK_WEBHOOK] ignored subscription event with mismatched plan/amount', {
        reference: ref,
        amount,
        plan: metadata.plan,
        tier: metadata.tier,
      });
      return NextResponse.json({ ok: true });
    }

    const current = await prisma.user.findUnique({
      where: { id: userId },
      select: { subscriptionExpiry: true },
    });
    if (!current) return NextResponse.json({ ok: true });

    const now = new Date();
    const expiry = new Date(
      current.subscriptionExpiry && current.subscriptionExpiry > now
        ? current.subscriptionExpiry
        : now
    );
    expiry.setMonth(expiry.getMonth() + 1);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: {
          subscriptionTier: plan.tier,
          subscriptionExpiry: expiry,
          paystackCustomerId: data?.customer?.customer_code || null,
        },
      }),
      prisma.walletTxn.create({
        data: { userId, type: 'DEBIT', amount, reference: ref, status: 'completed' },
      }),
      prisma.notification.create({
        data: {
          userId,
          type: 'PAYMENT',
          title: 'Subscription activated',
          message: `Your ${plan.tier} subscription is now active.`,
        },
      }),
    ]);
  } catch (err: any) {
    // P2002 means a duplicate webhook won the unique-reference race.
    if (err?.code !== 'P2002') {
      console.error('Paystack webhook processing failed:', err?.message || err);
      return NextResponse.json({ error: 'Processing failed' }, { status: 500 });
    }
  }

  return NextResponse.json({ ok: true });
}
