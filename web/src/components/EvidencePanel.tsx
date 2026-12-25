import { useMemo } from 'react';
import { docTypeLabel } from '../lib/format';
import { buildHash } from '../lib/router';
import { collectEvidence } from '../lib/trace';
import type { TraceEvent } from '../lib/types';
import { Badge, EmptyState } from './ui';
import { Icon } from './Icons';

interface EvidencePanelProps {
  events: TraceEvent[];
}

export function EvidencePanel({ events }: EvidencePanelProps) {
  const view = useMemo(() => collectEvidence(events), [events]);

  if (view.items.length === 0 && view.orphanRefs.length === 0) {
    return (
      <EmptyState
        compact
        icon="knowledge"
        title="暂无证据引用"
        description="运行工单后，这里展示知识库检索命中的片段，以及诊断结论实际引用的 docId#chunkId 证据。"
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <p>
          检索证据 <strong className="font-semibold text-gray-800">{view.items.length}</strong> 条 · 诊断引用{' '}
          <strong className="font-semibold text-blue-700">{view.citedCount}</strong> 条
          （被引用片段优先展示并高亮）
        </p>
        <a
          href={buildHash('/knowledge')}
          className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
        >
          打开知识库检索
          <Icon name="arrowRight" size={14} />
        </a>
      </div>

      <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {view.items.map((item) => (
          <li
            key={item.ref}
            className={`rounded-xl border p-4 transition-all duration-200 ${
              item.cited
                ? 'border-blue-300 bg-blue-50/40'
                : 'border-gray-200 bg-white hover:border-gray-300'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <code className={`rounded-md border px-2 py-0.5 font-mono text-xs font-semibold ${
                  item.cited
                    ? 'border-blue-200 bg-blue-100/80 text-blue-800'
                    : 'border-gray-200 bg-slate-50 text-slate-700'
                }`}>
                  {item.ref}
                </code>
                {item.cited ? <Badge tone="info" dot>被诊断引用</Badge> : null}
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Badge tone="neutral">{docTypeLabel(item.docType)}</Badge>
                <span className="font-mono">score {item.score.toFixed(3)}</span>
              </div>
            </div>
            <h3 className="mt-2.5 text-sm font-semibold text-gray-900">{item.title}</h3>
            {item.snippet ? (
              <p className="mt-1.5 line-clamp-5 whitespace-pre-wrap text-xs leading-relaxed text-slate-600">
                {item.snippet}
              </p>
            ) : null}
            <div className="mt-3 flex justify-end">
              <a
                href={buildHash('/knowledge', { doc: item.docId, chunk: item.chunkId })}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-blue-700 transition-all duration-200 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
              >
                在知识库中查看原文分块
                <Icon name="external" size={13} />
              </a>
            </div>
          </li>
        ))}
      </ul>

      {view.orphanRefs.length > 0 ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
          <p className="text-xs font-semibold text-rose-800">
            引用校验提示：以下 docId#chunkId 被诊断引用，但未出现在本次检索结果中（可能是无效引用或跨轮检索）：
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {view.orphanRefs.map((ref) => (
              <li key={ref}>
                <a
                  href={buildHash('/knowledge', { doc: ref.split('#')[0] })}
                  className="inline-flex rounded-md border border-rose-200 bg-white px-2 py-0.5 font-mono text-xs text-rose-700 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                  title="在知识库中核对对应文档"
                >
                  {ref}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
