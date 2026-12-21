type Post = (path: string, options: { method: string; body: { email: string; password: string } }) =>
  Promise<{ ok?: boolean; error?: string }>;

export async function memberSignIn(address: string, password: string, post: Post): Promise<string | null> {
  const email = address.trim().toLowerCase();
  const parts = email.split('@');
  if (email.length > 254 || parts.length !== 2 || !parts[0] || !parts[1].includes('.') ||
      parts[1].startsWith('.') || parts[1].endsWith('.') || /\s/.test(email)) return 'invalid.email';
  if (!password || password.length > 256) return 'owner.invalid';
  try {
    const reply = await post('/api/auth/password', { method: 'POST', body: { email, password } });
    if (reply.error === 'rate-limited') return 'err.rate-limited';
    return reply.ok === true && !reply.error ? null : 'owner.invalid';
  } catch { return 'err.unreachable'; }
}
