import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { guard } from '@/lib/api-guard';
import { maskApiKey } from '@/lib/ai';

type Provider = 'nvidia' | 'gemini';

function parseProvider(raw: unknown): Provider {
  return raw === 'gemini' ? 'gemini' : 'nvidia';
}

export async function GET(req: Request) {
  const { ok, user, response } = await guard();
  if (!ok || !user) return response!;

  const url = new URL(req.url);
  const provider = parseProvider(url.searchParams.get('provider'));

  const u = await prisma.user.findUnique({
    where: { id: user.userId },
    select: { nvidiaApiKey: true, geminiApiKey: true },
  });

  const key = (provider === 'gemini' ? u?.geminiApiKey : u?.nvidiaApiKey)?.trim();
  return NextResponse.json({ provider, hasKey: !!key, masked: key ? maskApiKey(key) : null });
}

export async function POST(req: Request) {
  const { ok, user, response } = await guard();
  if (!ok || !user) return response!;

  const body = await req.json().catch(() => null);
  const provider = parseProvider(body?.provider);
  const action = body?.action;
  const apiKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';

  const field = provider === 'gemini' ? 'geminiApiKey' : 'nvidiaApiKey';

  if (action === 'clear' || apiKey === '') {
    await prisma.user.update({ where: { id: user.userId }, data: { [field]: null } });
    return NextResponse.json({ provider, hasKey: false });
  }

  if (apiKey.length < 8) {
    return NextResponse.json({ error: 'API key looks too short.' }, { status: 422 });
  }
  // Gemini keys often look like AIza... ; NVIDIA keys vary — keep validation loose.
  if (!/^[A-Za-z0-9\-_.]+$/.test(apiKey)) {
    return NextResponse.json({ error: 'Invalid characters in API key.' }, { status: 422 });
  }

  await prisma.user.update({ where: { id: user.userId }, data: { [field]: apiKey } });
  return NextResponse.json({ provider, hasKey: true, masked: maskApiKey(apiKey) });
}
