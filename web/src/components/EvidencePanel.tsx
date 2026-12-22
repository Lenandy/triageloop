import { useMemo } from 'react';
import { docTypeLabel } from '../lib/format';
import { collectEvidence } from '../lib/trace';
import type { TraceEvent } from '../lib/types';

interface EvidencePanelProps {
  events: TraceEvent[];
}

export function EvidencePanel({ events }: EvidencePanelProps) {
  const view = useMemo(() => collectEvidence(events), [events]);

  if (view.items.length === 0 && view.orphanRefs.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
        暂无证据引用。运行工单后，这里显示检索到的证据以及诊断引用的片段。
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500">
        检索证据 {view.items.length} 条 · 诊断引用 {view.citedCount} 条
      </p>

      <ul className="space-y-2">
        {view.items.map((item) => (
          <li
            key={item.ref}
            className={`rounded-lg border px-3 py-2 ${
              item.cited
                ? 'border-amber-300 bg-amber-50/70'
                : 'border-slate-200 bg-white'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-medium text-slate-700">
                  {item.ref}
                </span>
                {item.cited ? (
                  <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                    被诊断引用
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-2 text-[11px] text-slate-500">
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">
                  {docTypeLabel(item.docType)}
                </span>
                <span>score {item.score.toFixed(3)}</span>
              </div>
            </div>
            <p className="mt-1 text-sm font-medium text-slate-900">
              {item.title}
            </p>
            {item.snippet ? (
              <p className="mt-1 whitespace-pre-wrap text-xs text-slate-600">
                {item.snippet}
              </p>
            ) : null}
          </li>
        ))}
      </ul>

      {view.orphanRefs.length > 0 ? (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2">
          <p className="text-xs font-medium text-rose-700">
            以下引用未出现在当前检索结果中：
          </p>
          <ul className="mt-1 space-y-0.5">
            {view.orphanRefs.map((ref) => (
              <li key={ref} className="font-mono text-xs text-rose-700">
                {ref}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
