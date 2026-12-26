import { prisma } from '@/lib/prisma';
import { extractText, isDocxName, DOCX_MIME, MAX_UPLOAD_BYTES } from '@/lib/pdf';
import { extractTextFromImage } from '@/lib/ocr';
import { chunkText } from '@/lib/chunkText';
import { generateEmbeddings } from '@/lib/embeddings';
import { resolveNvidiaApiKey, AI_FEATURES_ENABLED } from '@/lib/ai';

const EMBEDDING_DIMENSIONS = 1536;
const TEXT_EXTENSIONS = /\\.(txt|md|markdown|csv)$/i;
const IMAGE_EXTENSIONS = /\\.(jpe?g|png|gif|webp|bmp|tiff?|svg)$/i;

export interface MimeInfo {
  mimeType: string;
  isImage: boolean;
  isPdf: boolean;
  isDocx: boolean;
  isTextLike: boolean;
}

export function resolveMimeType(originalName: string, declaredMimeType: string | undefined, buffer: Buffer): MimeInfo {
  const declared = (declaredMimeType || '').toLowerCase();
  const isPdf = /\\.pdf$/i.test(originalName) || declared === 'application/pdf' || buffer.subarray(0, 5).toString('latin1') === '%PDF-';
  const isImage = !isPdf && (/^image\\//.test(declared) || IMAGE_EXTENSIONS.test(originalName));
  const isDocx = !isPdf && !isImage && (isDocxName(originalName) || declared === DOCX_MIME);
  const isTextLike = !isPdf && !isImage && !isDocx && (declared.startsWith('text/') || TEXT_EXTENSIONS.test(originalName));
  const mimeType = isPdf ? 'application/pdf' : isDocx ? DOCX_MIME : isImage ? (declared.startsWith('image/') ? declared : 'image/jpeg') : declared || 'text/plain';
  return { mimeType, isImage, isPdf, isDocx, isTextLike };
}

export interface IngestMaterialParams {
  userId: string;
  buffer: Buffer;
  originalName: string;
  declaredMimeType?: string;
  courseId?: string | null;
}

export interface IngestedMaterial {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  status: string;
  text: string;
  createdAt: Date;
}

export type IngestMaterialResult =
  | { ok: true; material: IngestedMaterial; chunkCount: number; embeddedChunkCount: number }
  | { ok: false; status: 413 | 415 | 422; error: string };

export async function ingestMaterial(params: IngestMaterialParams): Promise<IngestMaterialResult> {
  const { userId, buffer, originalName, declaredMimeType, courseId } = params;
  if (buffer.length > MAX_UPLOAD_BYTES) return { ok: false, status: 413, error: 'File is too large. Max size is 100MB.' };
  if (buffer.length === 0) return { ok: false, status: 422, error: 'The file is empty.' };

  const info = resolveMimeType(originalName, declaredMimeType, buffer);
  if (!info.isPdf && !info.isDocx && !info.isImage && !info.isTextLike) {
    return { ok: false, status: 415, error: 'Unsupported file type. Upload a PDF, Word (.docx), image (JPG, PNG, etc.), TXT or MD file.' };
  }
  if (info.isImage && !AI_FEATURES_ENABLED) {
    return { ok: false, status: 415, error: 'Reading images/scanned documents needs AI, which is temporarily disabled. Upload a text-based PDF, DOCX, TXT, or MD file instead.' };
  }

  let text: string;
  let pageOffsets: number[] = [];
  try {
    if (info.isImage) {
      text = await extractTextFromImage(buffer, userId);
    } else {
      const extracted = await extractText(buffer, info.mimeType, userId);
      text = extracted.text;
      pageOffsets = extracted.pageOffsets ?? [];
    }
  } catch (err: any) {
    return { ok: false, status: 422, error: err?.message || 'Failed to read the file' };
  }
  if (!text) return { ok: false, status: 422, error: 'No readable text found in this file.' };

  const material = await prisma.material.create({
    data: { userId, courseId: courseId ?? null, originalName, mimeType: info.mimeType, sizeBytes: buffer.length, status: 'ready', text, pageOffsets },
  });

  const chunks = chunkText(text);
  let embeddings: Float32Array[] | null = null;
  if (chunks.length > 0 && AI_FEATURES_ENABLED && await resolveNvidiaApiKey(userId)) {
    try {
      embeddings = await generateEmbeddings(chunks.map((c) => c.content), userId, 'passage');
    } catch (err: any) {
      console.error('Embedding generation failed; saving chunks for lexical search:', err?.message || err);
    }
  }

  // Keep every text chunk searchable even when the embedding provider is down.
  // A zero vector is only a NOT NULL storage placeholder; rag.ts detects an
  // unavailable/zero query embedding and uses PostgreSQL full-text ranking.
  let embeddedChunkCount = 0;
  for (let i = 0; i < chunks.length; i++) {
    const vector = embeddings?.[i];
    const values = vector ? Array.from(vector) : new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
    const vectorLiteral = `[${values.join(',')}]`;
    await prisma.$executeRaw`
      INSERT INTO "DocumentChunk" (id, "materialId", "userId", "chunkIndex", content, embedding, "createdAt")
      VALUES (gen_random_uuid()::text, ${material.id}, ${userId}, ${i}, ${chunks[i].content}, ${vectorLiteral}::vector, NOW())
    `;
    if (vector) embeddedChunkCount++;
  }

  return {
    ok: true,
    material: {
      id: material.id, originalName: material.originalName, mimeType: material.mimeType,
      sizeBytes: material.sizeBytes, status: material.status, text: material.text ?? '', createdAt: material.createdAt,
    },
    chunkCount: chunks.length,
    embeddedChunkCount,
  };
}
