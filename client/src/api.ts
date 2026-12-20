// Tiny fetch helper for the OpenRoom REST API (same origin in production).
export function sessionHeaders(token?: string): Record<string, string> {
  return token ? { authorization: `Bearer ${token}` } : { 'x-openroom-session': '1' };
}

export async function api<T = any>(
  path: string,
  opts: { method?: string; body?: unknown; token?: string } = {},
): Promise<T> {
  const headers = sessionHeaders(opts.token);
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const resp = await fetch(path, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await resp.json().catch(() => ({}));
  return data as T;
}

// Unlike api(), logout needs both the HTTP status and explicit confirmation.
export async function logoutSession(token: string): Promise<boolean> {
  try {
    const response = await fetch('/api/auth/logout', { method: 'POST', headers: sessionHeaders(token) });
    return response.ok && (await response.json())?.ok === true;
  } catch {
    return false;
  }
}

/** Prefer a verified browser session over any stale OTP credentials. */
export async function browserIdentity(): Promise<{ role: string; email: string } | undefined> {
  const me = await api('/api/auth/me').catch(() => null);
  if (!me?.email) return;
  localStorage.removeItem('openroom:admin-token');
  localStorage.removeItem('openroom:host-token');
  localStorage.removeItem('openroom:host-email');
  return me;
}
