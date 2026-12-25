/**
 * 轻量 Hash 路由（零依赖）。
 * 支持 `#/overview`、`#/workbench?ticket=T-2001&run=...`、`#/runs/<runId>` 等深链。
 * - navigate：写入新历史记录并触发 hashchange。
 * - replaceRoute：替换当前历史记录并派发内部事件，避免重复历史与循环触发。
 */

import { useSyncExternalStore } from 'react';

export const ROUTE_CHANGE_EVENT = 'triageloop:route-change';

export interface HashRoute {
  /** 规范化后的路径，如 `/workbench`、`/runs` */
  path: string;
  /** 去掉首尾斜杠后按 `/` 切分的非空片段（已 decode） */
  segments: string[];
  query: URLSearchParams;
  /** 原始 hash（含 `#`），用于快照比较 */
  raw: string;
}

export function normalizeHashTarget(to: string): string {
  let value = to.trim();
  if (value.startsWith('#')) {
    value = value.slice(1);
  }
  if (!value.startsWith('/')) {
    value = `/${value}`;
  }
  return `#${value}`;
}

export function parseHashRoute(rawHash: string): HashRoute {
  let hash = rawHash || '';
  if (hash.startsWith('#')) {
    hash = hash.slice(1);
  }
  if (!hash || hash === '/') {
    return { path: '/overview', segments: ['overview'], query: new URLSearchParams(), raw: hash || '#/' };
  }
  if (!hash.startsWith('/')) {
    hash = `/${hash}`;
  }

  const queryIndex = hash.indexOf('?');
  const rawPath = queryIndex >= 0 ? hash.slice(0, queryIndex) : hash;
  const rawQuery = queryIndex >= 0 ? hash.slice(queryIndex + 1) : '';

  const segments = rawPath
    .split('/')
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });

  const cleanPath = `/${segments.map(encodeURIComponent).join('/')}`;
  return {
    path: cleanPath || '/overview',
    segments,
    query: new URLSearchParams(rawQuery),
    raw: `#${hash}`,
  };
}

export function buildHash(
  path: string,
  params?: Record<string, string | number | null | undefined>,
): string {
  const normalized = normalizeHashTarget(path);
  if (!params) {
    return normalized;
  }
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    query.set(key, String(value));
  }
  const qs = query.toString();
  return qs ? `${normalized}?${qs}` : normalized;
}

export function navigate(to: string): void {
  const target = normalizeHashTarget(to);
  if (window.location.hash === target) {
    window.dispatchEvent(new Event(ROUTE_CHANGE_EVENT));
    return;
  }
  window.location.hash = target.slice(1);
}

export function replaceRoute(to: string): void {
  const target = normalizeHashTarget(to);
  if (window.location.hash === target) {
    return;
  }
  try {
    window.history.replaceState(window.history.state, '', target);
  } catch {
    window.location.hash = target.slice(1);
    return;
  }
  window.dispatchEvent(new Event(ROUTE_CHANGE_EVENT));
}

function subscribe(onStoreChange: () => void): () => void {
  window.addEventListener('hashchange', onStoreChange);
  window.addEventListener(ROUTE_CHANGE_EVENT, onStoreChange);
  window.addEventListener('popstate', onStoreChange);
  return () => {
    window.removeEventListener('hashchange', onStoreChange);
    window.removeEventListener(ROUTE_CHANGE_EVENT, onStoreChange);
    window.removeEventListener('popstate', onStoreChange);
  };
}

function getSnapshot(): string {
  return window.location.hash;
}

export function useHashRoute(): HashRoute {
  const raw = useSyncExternalStore(subscribe, getSnapshot, () => '');
  return parseHashRoute(raw);
}

export function routeHref(to: string): string {
  return normalizeHashTarget(to);
}
