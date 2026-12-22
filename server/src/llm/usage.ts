import type { TraceUsage } from '../contracts';

export function createUnavailableUsage(): TraceUsage {
  return {
    source: 'unavailable',
    inputTokens: null,
    outputTokens: null,
    costUsd: null,
  };
}

function addNullable(
  left: number | null,
  right: number | null,
): number | null {
  if (left === null && right === null) {
    return null;
  }
  return (left ?? 0) + (right ?? 0);
}

export function mergeTraceUsage(
  current: TraceUsage,
  next: TraceUsage,
): TraceUsage {
  return {
    source: next.source === 'unavailable' ? current.source : next.source,
    inputTokens: addNullable(current.inputTokens, next.inputTokens),
    outputTokens: addNullable(current.outputTokens, next.outputTokens),
    costUsd: addNullable(current.costUsd, next.costUsd),
  };
}
