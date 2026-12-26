import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { guard } from '@/lib/api-guard';
import { canAccess } from '@/lib/auth';
import { MAX_UPLOAD_BYTES } from '@/lib/pdf';
import { ingestMaterial, type IngestedMaterial } from '@/lib/materials/ingest';
import { isTrustedBlobUrl } from '@/lib/blob-url';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { assertUploadAllowed } from '@/lib/subscription';

export const maxDuration = 300;

function shapeResponse(material: IngestedMaterial) {
  return { ...material, createdAt: material.createdAt.toISOString(), _count: { questions: 0 } };
}

export async function GET(req: Request) {
  const { ok, user, response } = await guard();
  if (!ok || !user) return response!;

  const url = new URL(req.url);
  const courseId = url.searchParams.get('courseId');

  const materials = await prisma.material.findMany({
    where: {
      userId: user.userId,
      ...(courseId ? { courseId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: { _count: { select: { questions: true } } },
  });

  return NextResponse.json({
    materials: materials.map((m) => ({
      id: m.id,
      originalName: m.originalName,
      mimeType: m.mimeType,
      sizeBytes: m.sizeBytes,
      status: m.status,
      courseId: m.courseId,
      createdAt: m.createdAt.toISOString(),
      _count: m._count,
    })),
  });
}

export async function POST(req: Request) {
  const { ok, user, response } = await guard();
  if (!ok || !user) return response!;

  // Plan limits: Free gets a few uploads/day; Premium/Ultimate get more.
  const uploadGate = await assertUploadAllowed(user.userId);
  if (!uploadGate.ok) return uploadGate.response;

  const contentType = req.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const body = await req.json().catch(() => null);
    if (!body?.blobUrl) return NextResponse.json({ error: 'Missing blobUrl' }, { status: 400 });

    const { blobUrl, originalName, mimeType, sizeBytes, courseId } = body;
    if (!isTrustedBlobUrl(blobUrl)) {
      return NextResponse.json({ error: 'Invalid blob URL' }, { status: 400 });
    }
    if (sizeBytes && sizeBytes > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: 'File is too large' }, { status: 400 });
    }

    try {
      const blobResponse = await fetch(blobUrl);
      if (!blobResponse.ok) {
        return NextResponse.json({ error: 'Could not retrieve the uploaded file' }, { status: 502 });
      }
      const fileBuffer = Buffer.from(await blobResponse.arrayBuffer());
      if (fileBuffer.length > MAX_UPLOAD_BYTES) {
        return NextResponse.json({ error: 'File is too large' }, { status: 413 });
      }

      const result = await ingestMaterial({
        userId: user.userId,
        buffer: fileBuffer,
        originalName: originalName || 'document',
        declaredMimeType: mimeType || 'application/octet-stream',
        courseId: courseId || null,
      });
      if (result.ok === false) {
        return NextResponse.json({ error: result.error }, { status: result.status });
      }

      return NextResponse.json({
        material: shapeResponse(result.material),
        chunkCount: result.chunkCount,
        embeddedChunkCount: result.embeddedChunkCount,
      });
    } catch (err: any) {
      console.error('Material ingest failed:', err?.message || err);
      return NextResponse.json({ error: err?.message || 'Upload failed' }, { status: 500 });
    }
  }

  return NextResponse.json({ error: 'Unsupported content type' }, { status: 415 });
}
