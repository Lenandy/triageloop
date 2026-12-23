/**
 * Web 认证 Token 本地存储与 401 通知工具。
 *
 * Core API Token 与 Agents HTTP Token 分开保存在当前标签页的 sessionStorage，
 * 不写入 localStorage；任何函数都不得打印或回显 token 值。
 */

export const CORE_TOKEN_STORAGE_KEY = 'triageloop.core.token';
export const AGENTS_TOKEN_STORAGE_KEY = 'triageloop.agents.token';
export const UNAUTHORIZED_EVENT = 'triageloop:unauthorized';

type AuthHeaders = Record<string, string>;

function getStorage(): Storage | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function readToken(storageKey: string): string {
  const storage = getStorage();
  if (!storage) {
    return '';
  }
  try {
    const value = storage.getItem(storageKey);
    return value ? value.trim() : '';
  } catch {
    return '';
  }
}

function writeToken(storageKey: string, token: string): void {
  const storage = getStorage();
  if (!storage) {
    return;
  }
  try {
    const trimmed = token.trim();
    if (trimmed) {
      storage.setItem(storageKey, trimmed);
    } else {
      storage.removeItem(storageKey);
    }
  } catch {
    // 忽略 sessionStorage 不可用或写入失败
  }
}

function removeToken(storageKey: string): void {
  const storage = getStorage();
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(storageKey);
  } catch {
    // 忽略 sessionStorage 删除失败
  }
}

function bearerHeaders(token: string): AuthHeaders {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function readCoreToken(): string {
  return readToken(CORE_TOKEN_STORAGE_KEY);
}

export function saveCoreToken(token: string): void {
  writeToken(CORE_TOKEN_STORAGE_KEY, token);
}

export function clearCoreToken(): void {
  removeToken(CORE_TOKEN_STORAGE_KEY);
}

export function readAgentsToken(): string {
  return readToken(AGENTS_TOKEN_STORAGE_KEY);
}

export function saveAgentsToken(token: string): void {
  writeToken(AGENTS_TOKEN_STORAGE_KEY, token);
}

export function clearAgentsToken(): void {
  removeToken(AGENTS_TOKEN_STORAGE_KEY);
}

export function coreAuthHeaders(): AuthHeaders {
  return bearerHeaders(readCoreToken());
}

export function agentsAuthHeaders(): AuthHeaders {
  return bearerHeaders(readAgentsToken());
}

/** 通知 App 当前 Core Token 已失效（401），由 App 统一处理回登录页逻辑。 */
export function notifyUnauthorized(): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
  } catch {
    // 非浏览器环境忽略
  }
}
