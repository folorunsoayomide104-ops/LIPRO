import { NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import { guard } from '@/lib/api-guard';
import { DOCX_MIME } from '@/lib/pdf';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_PROXY_UPLOAD_BYTES = 4 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set([
  'pdf', 'docx', 'txt', 'md', 'markdown',
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tiff', 'svg',
]);

function contentTypeFor(file: File): string {
  if (file.type) return file.type;
  const extension = file.name.toLowerCase().split('.').pop() || '';
  if (extension === 'pdf') return 'application/pdf';
  if (extension === 'docx') return DOCX_MIME;
  if (extension === 'txt') return 'text/plain';
  if (extension === 'md' || extension === 'markdown') return 'text/markdown';
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
  if (extension === 'png') return 'image/png';
  if (extension === 'gif') return 'image/gif';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'bmp') return 'image/bmp';
  if (extension === 'tiff') return 'image/tiff';
  if (extension === 'svg') return 'image/svg+xml';
  return 'application/octet-stream';
}

export async function POST(request: Request) {
  try {
    const { ok, response } = await guard();
    if (!ok) return response!;

    const formData = await request.formData();
    const candidate = formData.get('file');
    if (!(candidate instanceof File)) {
      return NextResponse.json({ error: 'Choose a file to upload.' }, { status: 400 });
    }

    const file = candidate;
    const extension = file.name.toLowerCase().split('.').pop() || '';
    if (!ALLOWED_EXTENSIONS.has(extension)) {
      return NextResponse.json({ error: 'This file type is not supported.' }, { status: 415 });
    }
    if (file.size === 0) {
      return NextResponse.json({ error: 'The selected file is empty.' }, { status: 400 });
    }
    if (file.size > MAX_PROXY_UPLOAD_BYTES) {
      return NextResponse.json({ error: 'Files over 4MB use the direct upload route.' }, { status: 413 });
    }

    const contentType = contentTypeFor(file);
    const blob = await put(file.name, file, {
      access: 'public',
      addRandomSuffix: true,
      contentType,
    });

    console.info('[LIPRO_BLOB_PROXY] upload completed', {
      sizeBytes: file.size,
      extension,
    });
    return NextResponse.json({ url: blob.url, pathname: blob.pathname });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown upload error';
    console.error('[LIPRO_BLOB_PROXY] upload failed', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
