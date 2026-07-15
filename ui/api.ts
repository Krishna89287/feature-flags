import type { Flag, Rule } from '../src/flags/types';

export type { Flag, Rule };

/**
 * The admin token lives in memory only.
 *
 * Not localStorage. Anything in localStorage is readable by any script that ends
 * up on the page, and this token turns features on and off for real users. Losing
 * it on refresh is the price, and it is a small one for an internal tool.
 */
let adminToken = '';

export function setToken(token: string): void {
  adminToken = token;
}

export function hasToken(): boolean {
  return adminToken.length > 0;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(adminToken ? { authorization: `Bearer ${adminToken}` } : {}),
      ...init.headers,
    },
  });

  if (response.status === 401) throw new Error('That admin token was not accepted.');
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.message || body.error || `Request failed (${response.status})`);
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}

export const listFlags = () => request<{ flags: Flag[] }>('/flags').then((r) => r.flags);

export const saveFlag = (key: string, body: Partial<Flag>) =>
  request<Flag>(`/flags/${encodeURIComponent(key)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });

export const removeFlag = (key: string) =>
  request<void>(`/flags/${encodeURIComponent(key)}`, { method: 'DELETE' });

export const evaluateFlag = (key: string, userId: string, context: Record<string, string>) =>
  request<{ value: boolean; reason: string; bucket?: number; ruleIndex?: number }>(
    `/evaluate/${encodeURIComponent(key)}`,
    { method: 'POST', body: JSON.stringify({ userId, context }) },
  );

export interface AuditEntry {
  id: string;
  flagKey: string;
  action: string;
  actor: string;
  createdAt: string;
  before: Flag | null;
  after: Flag | null;
}

export const listAudit = (flag?: string) =>
  request<{ entries: AuditEntry[] }>(`/audit?limit=25${flag ? `&flag=${encodeURIComponent(flag)}` : ''}`).then(
    (r) => r.entries,
  );
