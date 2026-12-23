import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  setTraceProcessors,
  setTracingDisabled,
  type Span,
  type Trace,
  type TracingProcessor,
} from '@openai/agents';

export interface LocalTraceRecord {
  event: 'trace_start' | 'trace_end' | 'span_start' | 'span_end';
  at: string;
  traceId?: string;
  spanId?: string;
  parentId?: string | null;
  data?: unknown;
}

/**
 * Local-only tracing processor. Writes JSONL to a local file (optional)
 * and never exports to OpenAI or any remote endpoint.
 */
export class LocalTraceProcessor implements TracingProcessor {
  readonly records: LocalTraceRecord[] = [];

  constructor(private readonly filePath?: string) {}

  private emit(record: LocalTraceRecord): void {
    this.records.push(record);
    if (!this.filePath) {
      return;
    }
    mkdirSync(dirname(this.filePath), { recursive: true });
    appendFileSync(this.filePath, `${JSON.stringify(record)}\n`, 'utf8');
  }

  async onTraceStart(trace: Trace): Promise<void> {
    this.emit({
      event: 'trace_start',
      at: new Date().toISOString(),
      traceId: trace.traceId,
      data: { name: trace.name, groupId: trace.groupId },
    });
  }

  async onTraceEnd(trace: Trace): Promise<void> {
    this.emit({
      event: 'trace_end',
      at: new Date().toISOString(),
      traceId: trace.traceId,
      data: { name: trace.name, groupId: trace.groupId },
    });
  }

  async onSpanStart(span: Span<never>): Promise<void> {
    this.emit({
      event: 'span_start',
      at: new Date().toISOString(),
      traceId: span.traceId,
      spanId: span.spanId,
      parentId: span.parentId,
      data: span.spanData,
    });
  }

  async onSpanEnd(span: Span<never>): Promise<void> {
    this.emit({
      event: 'span_end',
      at: new Date().toISOString(),
      traceId: span.traceId,
      spanId: span.spanId,
      parentId: span.parentId,
      data: span.spanData,
    });
  }

  async shutdown(): Promise<void> {
    // Nothing buffered outside memory/file appends.
  }

  async forceFlush(): Promise<void> {
    // Writes are synchronous and already flushed.
  }
}

export function configureLocalTracing(options: {
  traceFilePath?: string | null;
} = {}): LocalTraceProcessor {
  const processor = new LocalTraceProcessor(
    options.traceFilePath ?? undefined,
  );
  setTraceProcessors([processor]);
  setTracingDisabled(false);
  return processor;
}

export function restoreDefaultTraceProcessors(): void {
  setTraceProcessors([]);
}
