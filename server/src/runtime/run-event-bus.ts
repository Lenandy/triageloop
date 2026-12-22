import type { RunTrace, TraceEvent } from '../contracts';

export interface RunTraceNotification {
  runId: string;
  ticketId: string;
  trace: RunTrace;
  event: TraceEvent;
}

export type RunTraceListener = (notification: RunTraceNotification) => void;

export interface RunEventBus {
  publishTrace(notification: RunTraceNotification): void;
  subscribeTicket(ticketId: string, listener: RunTraceListener): () => void;
}

export class InMemoryRunEventBus implements RunEventBus {
  private readonly listeners = new Map<string, Set<RunTraceListener>>();

  publishTrace(notification: RunTraceNotification): void {
    const ticketListeners = this.listeners.get(notification.ticketId);
    if (!ticketListeners) {
      return;
    }
    for (const listener of ticketListeners) {
      try {
        listener(notification);
      } catch {
        // Observability listeners must never break the agent run.
      }
    }
  }

  subscribeTicket(
    ticketId: string,
    listener: RunTraceListener,
  ): () => void {
    let ticketListeners = this.listeners.get(ticketId);
    if (!ticketListeners) {
      ticketListeners = new Set();
      this.listeners.set(ticketId, ticketListeners);
    }
    ticketListeners.add(listener);
    return () => {
      const current = this.listeners.get(ticketId);
      if (!current) {
        return;
      }
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(ticketId);
      }
    };
  }
}
