import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { guard } from '@/lib/api-guard';
import { maskApiKey, ensureAiKeyColumns } from '@/lib/ai';

type Provider = 'nvidia' | 'gemini' | 'openai' | 'anthropic' | 'xai';

const FIELD: Record<Provider, 'nvidiaApiKey' | 'geminiApiKey' | 'openaiApiKey' | 'anthropicApiKey' | 'xaiApiKey'> = {
  nvidia: 'nvidiaApiKey',
  gemini: 'geminiApiKey',
  openai: 'openaiApiKey',
  anthropic: 'anthropicApiKey',
  xai: 'xaiApiKey',
};

function parseProvider(raw: unknown): Provider {
  if (raw === 'gemini' || raw === 'openai' || raw === 'anthropic' || raw === 'xai' || raw === 'nvidia') return raw;
  return 'nvidia';
}

export async function GET(req: Request) {
  const { ok, user, response } = await guard();
  if (!ok || !user) return response!;

  await ensureAiKeyColumns();
  const url = new URL(req.url);
  const provider = parseProvider(url.searchParams.get('provider'));
  const field = FIELD[provider];

  const u = await prisma.user.findUnique({
    where: { id: user.userId },
    select: {
      nvidiaApiKey: true,
      geminiApiKey: true,
      openaiApiKey: true,
      anthropicApiKey: true,
      xaiApiKey: true,
    },
  });

  const key = (u as any)?.[field]?.trim?.() as string | undefined;
  return NextResponse.json({ provider, hasKey: !!key, masked: key ? maskApiKey(key) : null });
}

export async function POST(req: Request) {
  const { ok, user, response } = await guard();
  if (!ok || !user) return response!;

  await ensureAiKeyColumns();
  const body = await req.json().catch(() => null);
  const provider = parseProvider(body?.provider);
  const field = FIELD[provider];
  const action = body?.action;
  const apiKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';

  if (action === 'clear' || apiKey === '') {
    await prisma.user.update({ where: { id: user.userId }, data: { [field]: null } });
    return NextResponse.json({ provider, hasKey: false });
  }

  if (apiKey.length < 8) {
    return NextResponse.json({ error: 'API key looks too short.' }, { status: 422 });
  }
  if (!/^[A-Za-z0-9\-_.]+$/.test(apiKey)) {
    return NextResponse.json({ error: 'Invalid characters in API key.' }, { status: 422 });
  }

  await prisma.user.update({ where: { id: user.userId }, data: { [field]: apiKey } });
  return NextResponse.json({ provider, hasKey: true, masked: maskApiKey(apiKey) });
}
