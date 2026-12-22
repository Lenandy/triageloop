import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { DocumentTypeSchema } from '../contracts';
import type { KnowledgeChunk } from '../rag';

const FrontmatterSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  docType: DocumentTypeSchema,
  version: z.coerce.number().int().positive().default(1),
});

export async function loadSandboxDocs(
  docsDir: string,
): Promise<KnowledgeChunk[]> {
  const entries = (await readdir(docsDir))
    .filter((entry) => entry.endsWith('.md'))
    .sort();

  const chunks: KnowledgeChunk[] = [];
  const seenDocIds = new Set<string>();
  for (const entry of entries) {
    const content = await readFile(join(docsDir, entry), 'utf8');
    const parsed = parseSandboxDocument(content, entry);
    if (seenDocIds.has(parsed.docId)) {
      throw new Error(`Duplicate sandbox document id: ${parsed.docId}`);
    }
    seenDocIds.add(parsed.docId);
    chunks.push(...parsed.chunks);
  }
  return chunks;
}

export function parseSandboxDocument(
  content: string,
  sourceName = '<inline>',
): { docId: string; chunks: KnowledgeChunk[] } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(
    content,
  );
  if (!match) {
    throw new Error(
      `Sandbox document is missing frontmatter: ${sourceName}`,
    );
  }

  const metadata: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const separator = trimmed.indexOf(':');
    if (separator <= 0) {
      throw new Error(
        `Invalid frontmatter line in ${sourceName}: ${trimmed}`,
      );
    }
    metadata[trimmed.slice(0, separator).trim()] = trimmed
      .slice(separator + 1)
      .trim();
  }

  const frontmatter = FrontmatterSchema.parse(metadata);
  const body = match[2].trim();
  if (body.length === 0) {
    throw new Error(`Sandbox document body is empty: ${sourceName}`);
  }
  const blocks = body
    .split(/\r?\n(?=##\s)/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);
  const chunkBodies = blocks.length > 0 ? blocks : [body];

  return {
    docId: frontmatter.id,
    chunks: chunkBodies.map((text, index) => ({
      docId: frontmatter.id,
      chunkId: `c${index + 1}`,
      title: frontmatter.title,
      docType: frontmatter.docType,
      version: frontmatter.version,
      text,
    })),
  };
}
