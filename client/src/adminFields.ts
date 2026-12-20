// Keep in sync with the client copy: Docker builds each package independently.
function domain(value: string): boolean {
  if (value.length > 253) return false;
  const labels = value.split('.');
  return labels.length >= 2 && !/^\d+$/.test(labels[labels.length - 1]) &&
    labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

export function mailbox(value: string): boolean {
  const [local, host, extra] = value.split('@');
  return value.length <= 254 && local.length <= 64 && !!host && extra === undefined &&
    !local.startsWith('.') && !local.endsWith('.') && !local.includes('..') &&
    /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local) && domain(host);
}

export function sender(value: string): boolean {
  if (/[\x00-\x1f\x7f]/.test(value)) return false;
  const text = value.trim();
  if (mailbox(text)) return true;
  const start = text.indexOf('<');
  if (start < 2 || text[start - 1] !== ' ' || !text.endsWith('>')) return false;
  const name = text.slice(0, start).trim();
  return !!name && !/[<>,;:@"\\()[\]]/.test(name) && mailbox(text.slice(start + 1, -1));
}

export function allowedDomain(value: string): boolean {
  // Preserve the existing all-hosts and subdomain policies.
  return value === '*' || domain(value.startsWith('*.') ? value.slice(2) : value);
}

export function strongPassword(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 256 || /[\x00-\x1f\x7f]/.test(value)) return false;
  const length = Array.from(value).length;
  return length >= 15 && length <= 128 && value.trim().length >= 15 && new Set(value).size >= 6 &&
    !/^(password|qwerty|123456|openroom|letmein)[\d!@#$%._-]*$/i.test(value);
}
