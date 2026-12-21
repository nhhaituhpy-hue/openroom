export interface Settings {
  revision: string;
  enabled: boolean;
  burst: number;
  roomLimit: number;
  retrySeconds: number;
  mode: 'off' | 'auto' | 'always';
  provider: 'altcha' | 'turnstile';
  siteKey: string;
  hasSecret: boolean;
}

export const limits = { burst: [3, 200], roomLimit: [10, 2000], retrySeconds: [1, 60] } as const;
export type Field = keyof Omit<Settings, 'revision' | 'hasSecret'> | 'secret' | 'clearSecret';
export type Issues = Partial<Record<Field, Field | 'belowBurst'>>;
type Form = Record<Exclude<Field, 'enabled' | 'clearSecret'>, string> & { enabled: boolean; clearSecret: boolean };
type Update = Omit<Settings, 'hasSecret'> & { secret?: string; clearSecret?: true };

export function protectionDraft(saved: Settings, form: Form): { issues: Issues } | { body: Update } {
  const issues: Issues = {};
  function number(field: keyof typeof limits) {
    const [min, max] = limits[field];
    const value = Number(form[field]);
    if (!/^\d+$/.test(form[field]) || value < min || value > max) issues[field] = field;
    return value;
  }
  const burst = number('burst'), roomLimit = number('roomLimit'), retrySeconds = number('retrySeconds');
  if (!issues.roomLimit && !issues.burst && roomLimit < burst) issues.roomLimit = 'belowBurst';
  const { mode, provider, enabled, secret, clearSecret } = form;
  if (mode !== 'off' && mode !== 'auto' && mode !== 'always') return { issues: { ...issues, mode: 'mode' } };
  if (provider !== 'altcha' && provider !== 'turnstile') return { issues: { ...issues, provider: 'provider' } };
  // Never submit a hidden replacement when switching back to local challenges.
  const siteKey = provider === 'turnstile' ? form.siteKey : saved.siteKey;
  if (provider === 'turnstile') {
    if (!/^[A-Za-z0-9_-]{20,30}$/.test(siteKey)) issues.siteKey = 'siteKey';
    if ((!saved.hasSecret || saved.siteKey !== siteKey || secret) && !/^[A-Za-z0-9_-]{32,128}$/.test(secret)) issues.secret = 'secret';
    if (clearSecret) issues.clearSecret = 'clearSecret';
  }
  if (Object.keys(issues).length) return { issues };
  const body: Update = { revision: saved.revision, enabled, burst, roomLimit, retrySeconds, mode, provider, siteKey };
  if (provider === 'turnstile' && secret) body.secret = secret;
  if (clearSecret && saved.hasSecret) body.clearSecret = true;
  return { body };
}

export const counters = ['handshakes', 'suspicious', 'blocked', 'challenged', 'verified', 'failed'] as const;
export type Stats = Record<typeof counters[number], number>;
type Failure = 'unauthorized' | 'stale-protection' | 'invalid-protection' | 'storage' | 'unconfirmed';
type Result = { settings?: Settings; stats?: Stats; error?: Failure; field?: Field };
type Request = (path: string, options?: { method: 'PUT'; body: Update }) => Promise<Result>;

function parse(result: Result): Result {
  const { error, field, settings, stats } = result;
  if (error === 'invalid-protection') return { error, field };
  if (error === 'unauthorized' || error === 'stale-protection' || error === 'storage') return { error };
  if (error || !settings || !stats || counters.some(k => !Number.isSafeInteger(stats[k]) || stats[k] < 0)) {
    return { error: 'unconfirmed' };
  }
  const { revision, enabled, burst, roomLimit, retrySeconds, mode, provider, siteKey, hasSecret } = settings;
  if (!revision || typeof revision !== 'string' || typeof enabled !== 'boolean' || typeof hasSecret !== 'boolean'
    || typeof siteKey !== 'string' || ![burst, roomLimit, retrySeconds].every(Number.isInteger)) return { error: 'unconfirmed' };
  const check = protectionDraft(settings, { enabled, mode, provider, siteKey, secret: '', clearSecret: false,
    burst: String(burst), roomLimit: String(roomLimit), retrySeconds: String(retrySeconds) });
  if ('issues' in check) return { error: 'unconfirmed' };
  return { settings: { revision, enabled, burst, roomLimit, retrySeconds, mode, provider, siteKey, hasSecret }, stats };
}

export function protectionSession(api: Request) {
  let generation = 0;
  let busy = false;
  let revision: string | undefined;

  async function run(reload: boolean, body?: Update): Promise<Result | undefined> {
    if (busy) return;
    const current = generation;
    busy = true;
    try {
      const data = await api('/api/admin/protection', body && { method: 'PUT', body });
      if (current !== generation) return;
      const result = parse(data);
      if (!result.settings) return result;
      // A stats refresh must never silently rebase a draft onto someone else's revision.
      if (!reload && revision !== undefined) {
        return result.settings.revision === revision ? { stats: result.stats }
          : { stats: result.stats, error: 'stale-protection' };
      }
      revision = result.settings.revision;
      return result;
    } catch {
      if (current === generation) return { error: 'unconfirmed' };
    } finally {
      if (current === generation) busy = false;
    }
  }

  return {
    load: (reload = false) => run(reload),
    save: (body: Update) => run(true, body),
    clear() { generation++; busy = false; revision = undefined; },
  };
}
