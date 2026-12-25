import { isPlainObject, readString } from './format';

export const WORKBENCH_SELECTION_KEY = 'triageloop.workbench.selection';

export interface StoredWorkbenchSelection {
  ticketId: string;
  runId?: string;
}

export function readStoredSelection(): StoredWorkbenchSelection | null {
  try {
    const raw = window.sessionStorage.getItem(WORKBENCH_SELECTION_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      return null;
    }
    const ticketId = readString(parsed, 'ticketId');
    if (!ticketId) {
      return null;
    }
    const runId = readString(parsed, 'runId');
    return runId ? { ticketId, runId } : { ticketId };
  } catch {
    return null;
  }
}

export function writeStoredSelection(value: StoredWorkbenchSelection | null): void {
  try {
    if (!value) {
      window.sessionStorage.removeItem(WORKBENCH_SELECTION_KEY);
      return;
    }
    window.sessionStorage.setItem(WORKBENCH_SELECTION_KEY, JSON.stringify(value));
  } catch {
    // 忽略 sessionStorage 写入失败
  }
}

export function clearStoredSelection(): void {
  writeStoredSelection(null);
}
