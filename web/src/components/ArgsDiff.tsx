import { useMemo, useState } from 'react';
import { formatJson, stableStringify } from '../lib/format';
import type { JsonObject } from '../lib/types';
import { Badge, type BadgeTone } from './ui';

interface DiffEntry {
  key: string;
  kind: 'added' | 'removed' | 'changed' | 'unchanged';
  before: string;
  after: string;
}

function computeDiff(base: JsonObject, target: JsonObject): DiffEntry[] {
  const keys = Array.from(new Set([...Object.keys(base), ...Object.keys(target)])).sort();
  return keys.map((key) => {
    const hasBase = Object.prototype.hasOwnProperty.call(base, key);
    const hasTarget = Object.prototype.hasOwnProperty.call(target, key);
    const before = hasBase ? formatJson(base[key]) : '（无此字段）';
    const after = hasTarget ? formatJson(target[key]) : '（已删除）';
    let kind: DiffEntry['kind'] = 'unchanged';
    if (!hasBase && hasTarget) {
      kind = 'added';
    } else if (hasBase && !hasTarget) {
      kind = 'removed';
    } else if (stableStringify(base[key]) !== stableStringify(target[key])) {
      kind = 'changed';
    }
    return { key, kind, before, after };
  });
}

const KIND_META: Record<DiffEntry['kind'], { label: string; tone: BadgeTone }> = {
  added: { label: '新增', tone: 'info' },
  removed: { label: '删除', tone: 'danger' },
  changed: { label: '修改', tone: 'warning' },
  unchanged: { label: '未变', tone: 'neutral' },
};

interface ArgsDiffProps {
  base: JsonObject;
  target: JsonObject;
  baseLabel?: string;
  targetLabel?: string;
  showSideBySide?: boolean;
}

export function ArgsDiff({
  base,
  target,
  baseLabel = '原始参数 originalArgs',
  targetLabel = '当前参数 args',
  showSideBySide = true,
}: ArgsDiffProps) {
  const [showUnchanged, setShowUnchanged] = useState(false);
  const entries = useMemo(() => computeDiff(base, target), [base, target]);

  const changedEntries = entries.filter((entry) => entry.kind !== 'unchanged');
  const unchangedEntries = entries.filter((entry) => entry.kind === 'unchanged');
  const added = entries.filter((entry) => entry.kind === 'added').length;
  const removed = entries.filter((entry) => entry.kind === 'removed').length;
  const modified = entries.filter((entry) => entry.kind === 'changed').length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {changedEntries.length === 0 ? (
          <Badge tone="neutral">参数无变更</Badge>
        ) : (
          <>
            <Badge tone="warning">变更 {changedEntries.length} 项</Badge>
            {added > 0 ? <span className="text-slate-600">新增 {added}</span> : null}
            {modified > 0 ? <span className="text-slate-600">修改 {modified}</span> : null}
            {removed > 0 ? <span className="text-slate-600">删除 {removed}</span> : null}
          </>
        )}
      </div>

      {changedEntries.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-gray-200">
          <table className="min-w-full border-collapse text-left text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr className="border-b border-gray-200">
                <th scope="col" className="px-3 py-2 font-medium">字段</th>
                <th scope="col" className="px-3 py-2 font-medium">变更</th>
                <th scope="col" className="px-3 py-2 font-medium">原值</th>
                <th scope="col" className="px-3 py-2 font-medium">新值</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 bg-white">
              {changedEntries.map((entry) => (
                <tr key={entry.key} className="bg-amber-50/20 hover:bg-gray-50">
                  <td className="px-3 py-2 align-top font-mono font-medium text-gray-900">{entry.key}</td>
                  <td className="px-3 py-2 align-top whitespace-nowrap">
                    <Badge tone={KIND_META[entry.kind].tone}>{KIND_META[entry.kind].label}</Badge>
                  </td>
                  <td className="max-w-xs px-3 py-2 align-top">
                    <code className="block whitespace-pre-wrap break-all rounded bg-rose-50/70 px-1.5 py-0.5 font-mono text-[11px] text-rose-800">
                      {entry.before}
                    </code>
                  </td>
                  <td className="max-w-xs px-3 py-2 align-top">
                    <code className="block whitespace-pre-wrap break-all rounded bg-emerald-50/80 px-1.5 py-0.5 font-mono text-[11px] text-emerald-800">
                      {entry.after}
                    </code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {unchangedEntries.length > 0 && changedEntries.length > 0 ? (
        <div className="text-xs">
          <button
            type="button"
            onClick={() => setShowUnchanged((value) => !value)}
            aria-expanded={showUnchanged}
            className="rounded-lg font-medium text-blue-700 transition-all duration-200 hover:text-blue-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
          >
            {showUnchanged ? '收起未变更字段' : `查看未变更的 ${unchangedEntries.length} 个字段`}
          </button>
          {showUnchanged ? (
            <div className="mt-2 overflow-x-auto rounded-lg border border-gray-200">
              <table className="min-w-full text-left text-xs">
                <tbody className="divide-y divide-gray-100 bg-white text-slate-600">
                  {unchangedEntries.map((entry) => (
                    <tr key={entry.key}>
                      <td className="px-3 py-1.5 font-mono text-gray-700">{entry.key}</td>
                      <td className="px-3 py-1.5 font-mono break-all">{entry.after}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}

      {showSideBySide ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <p className="mb-1 text-xs font-medium text-slate-600">{baseLabel}</p>
            <pre className="max-h-64 overflow-auto rounded-lg border border-gray-200 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-700">
              {formatJson(base)}
            </pre>
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-slate-600">{targetLabel}</p>
            <pre className="max-h-64 overflow-auto rounded-lg border border-gray-200 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-700">
              {formatJson(target)}
            </pre>
          </div>
        </div>
      ) : null}
    </div>
  );
}
