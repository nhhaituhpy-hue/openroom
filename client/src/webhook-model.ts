// RP-58: the webhook view's pure part — no DOM, no network.
export interface WebhookDelivery { at: number; eventId: string; ok: boolean; status: number | null; error: string | null; test: boolean }
export interface WebhookView { enabled: boolean; url: string; revision: string; deliveries: WebhookDelivery[] }

export function readWebhook(data: unknown): WebhookView | null {
  if (!data || typeof data !== 'object') return null;
  const w = data as Record<string, unknown>;
  if (typeof w.enabled !== 'boolean' || typeof w.url !== 'string' || typeof w.revision !== 'string') return null;
  const deliveries: WebhookDelivery[] = [];
  if (Array.isArray(w.deliveries)) {
    for (const d of w.deliveries) {
      if (!d || typeof d !== 'object') continue;
      const item = d as Record<string, unknown>;
      if (typeof item.at !== 'number' || typeof item.eventId !== 'string') continue;
      deliveries.push({
        at: item.at, eventId: item.eventId, ok: item.ok === true,
        status: typeof item.status === 'number' ? item.status : null,
        error: typeof item.error === 'string' ? item.error : null, test: item.test === true,
      });
    }
  }
  return { enabled: w.enabled, url: w.url, revision: w.revision, deliveries };
}
