import { prisma } from '@/lib/prisma';
import { generateEmbedding } from '@/lib/embeddings';

export type ChunkResult = { id: string; content: string; chunkIndex: number };

async function fetchLexicalChunks(userId: string, query: string, limit: number): Promise<ChunkResult[]> {
  const terms = query.trim().split(/\\s+/).filter(Boolean).slice(0, 12);
  if (terms.length === 0) return [];
  const rows = await prisma.$queryRaw<Array<{ id: string; content: string; chunkIndex: number }>>`
    SELECT id, content, "chunkIndex"
    FROM "DocumentChunk"
    WHERE "userId" = ${userId}
      AND to_tsvector('english', content) @@ plainto_tsquery('english', ${terms.join(' ')})
    ORDER BY ts_rank(to_tsvector('english', content), plainto_tsquery('english', ${terms.join(' ')})) DESC
    LIMIT ${limit}
  `;
  return rows;
}

export async function fetchRelevantChunks(userId: string, query: string, limit: number = 5): Promise<ChunkResult[]> {
  try {
    const queryEmbedding = Array.from(await generateEmbedding(query, userId, 'query'));
    if (queryEmbedding.every((v) => v === 0)) {
      return fetchLexicalChunks(userId, query, limit);
    }

    const vectorLiteral = `[${queryEmbedding.map((v) => v.toFixed(6)).join(',')}]`;
    const rows = await prisma.$queryRaw<Array<{ id: string; content: string; chunkIndex: number }>>`
      SELECT id, content, "chunkIndex"
      FROM "DocumentChunk"
      WHERE "userId" = ${userId}
      ORDER BY "embedding" <=> ${vectorLiteral}::vector
      LIMIT ${limit}
    `;
    // Old rows may have placeholder vectors from a period when the embedding
    // provider was unavailable. Prefer lexical search rather than returning
    // arbitrary zero-vector matches.
    if (rows.every((row) => row.content.length === 0)) {
      return fetchLexicalChunks(userId, query, limit);
    }
    return rows;
  } catch (err: any) {
    console.error('Semantic retrieval failed; using lexical retrieval:', err?.message || err);
    try {
      return await fetchLexicalChunks(userId, query, limit);
    } catch (fallbackErr: any) {
      console.error('Lexical retrieval failed:', fallbackErr?.message || fallbackErr);
      return [];
    }
  }
}

export function buildRagContext(chunks: ChunkResult[]): string {
  if (chunks.length === 0) return '';
  return chunks.map((c) => `[Chunk ${c.chunkIndex}]\\n${c.content}`).join('\\n\\n---\\n\\n');
}
