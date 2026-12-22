import {
  loadSandboxDocs,
  parseSandboxDocument,
} from './sandbox-doc-loader';
import { getDefaultDocsDir } from './paths';

describe('sandbox document loader', () => {
  it('parses frontmatter and chunks sections deterministically', () => {
    const content = [
      '---',
      'id: RB-TEST-001',
      'title: 测试 Runbook',
      'docType: runbook',
      'version: 2',
      '---',
      '',
      '# 测试 Runbook',
      '',
      '简介内容。',
      '',
      '## 第一节',
      '',
      '第一节内容。',
      '',
      '## 第二节',
      '',
      '第二节内容。',
    ].join('\n');

    const parsed = parseSandboxDocument(content, 'test.md');
    expect(parsed.docId).toBe('RB-TEST-001');
    expect(parsed.chunks.map((chunk) => chunk.chunkId)).toEqual([
      'c1',
      'c2',
      'c3',
    ]);
    expect(parsed.chunks[0]).toMatchObject({
      docId: 'RB-TEST-001',
      title: '测试 Runbook',
      docType: 'runbook',
      version: 2,
    });
    expect(parsed.chunks[1].text).toContain('第一节内容');
    expect(parsed.chunks[2].text).toContain('第二节内容');
  });

  it('rejects documents missing frontmatter or required metadata', () => {
    expect(() => parseSandboxDocument('# no frontmatter')).toThrow(
      'missing frontmatter',
    );
    expect(() =>
      parseSandboxDocument('---\nid: X\ntitle: T\n---\nbody'),
    ).toThrow();
    expect(() =>
      parseSandboxDocument('---\nbad-line\n---\nbody'),
    ).toThrow('Invalid frontmatter line');
  });

  it('loads the 10 repository documents with unique ids', async () => {
    const chunks = await loadSandboxDocs(getDefaultDocsDir());
    const docIds = new Set(chunks.map((chunk) => chunk.docId));
    expect(docIds.size).toBe(10);
    expect(chunks.some((chunk) => chunk.docType === 'policy')).toBe(true);
    expect(chunks.some((chunk) => chunk.docType === 'history_ticket')).toBe(
      true,
    );
  });
});
