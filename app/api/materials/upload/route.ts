import { NextResponse } from 'next/server';
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { guard } from '@/lib/api-guard';
import { MAX_UPLOAD_BYTES, DOCX_MIME } from '@/lib/pdf';

export const maxDuration = 120;

export async function POST(request: Request) {
  console.info('[LIPRO_BLOB_UPLOAD] request received');
  try {
    const { ok, response } = await guard();
    if (!ok) {
      console.warn('[LIPRO_BLOB_UPLOAD] authentication rejected');
      return response!;
    }

    console.info('[LIPRO_BLOB_UPLOAD] authenticated; parsing request');
    const body = (await request.json()) as HandleUploadBody;
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (_pathname, clientPayload) => {
        console.info('[LIPRO_BLOB_UPLOAD] generating client token');
        const payload = clientPayload ? JSON.parse(clientPayload) : {};
        if (payload.sizeBytes && payload.sizeBytes > MAX_UPLOAD_BYTES) {
          throw new Error('File is too large. Max size is 100MB.');
        }
        return {
          allowedContentTypes: [
            'application/pdf',
            DOCX_MIME,
            'text/plain',
            'text/markdown',
            'text/csv',
            'image/jpeg',
            'image/png',
            'image/gif',
            'image/webp',
            'image/bmp',
            'image/tiff',
            'image/svg+xml',
          ],
          maximumSizeInBytes: MAX_UPLOAD_BYTES,
          addRandomSuffix: true,
        };
      },
    });
    console.info('[LIPRO_BLOB_UPLOAD] handler completed', { type: jsonResponse.type });
    return NextResponse.json(jsonResponse);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown upload error';
    console.error('[LIPRO_BLOB_UPLOAD] failed', message);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
