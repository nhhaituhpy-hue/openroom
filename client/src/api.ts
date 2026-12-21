// Remove credentials left by older builds. Identity now comes only from /auth/me.
for (const key of ['openroom:host-token', 'openroom:admin-token', 'openroom:host-email']) {
  localStorage.removeItem(key);
}

export async function api<T = any>(
  path: string,
  opts: { method?: string; body?: unknown } = {},
): Promise<T> {
  const headers: Record<string, string> = { 'X-OpenRoom': '1' };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const resp = await fetch(path, {
    credentials: 'same-origin',
    redirect: 'error',
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  // nginx can return an HTML throttle response before the JSON API runs.
  if (resp.status === 429 && path.startsWith('/api/invites/')) return { error: 'rate-limited' } as T;
  const data = await resp.json().catch(() => ({}));
  return data as T;
}

// Redirect only after both HTTP and JSON confirm the requested revocation.
export async function logoutSession(everywhere: boolean): Promise<boolean> {
  try {
    const response = await fetch(everywhere ? '/api/auth/logout-all' : '/api/auth/logout', {
      credentials: 'same-origin', method: 'POST', headers: { 'X-OpenRoom': '1' },
    });
    return response.ok && (await response.json())?.ok === true;
  } catch {
    return false;
  }
}
