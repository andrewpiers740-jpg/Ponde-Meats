/** Shared input-safety helpers for public forms and email templates. */

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escape a value for safe use inside HTML (text or attribute context). */
export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

/** Trim, strip control characters (keeps newlines/tabs) and cap length. */
export function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
}

/** Single-line version (newlines collapsed) for names, subjects and addresses. */
export function cleanLine(value: unknown, max: number): string {
  return cleanText(value, max).replace(/\s*[\r\n]+\s*/g, ' ');
}

const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;

export function isValidEmail(value: string): boolean {
  return value.length <= 254 && EMAIL_RE.test(value);
}

/** Digits, spaces and + ( ) - only; at least 8 digits. */
export function isValidPhone(value: string): boolean {
  if (!/^[0-9+()\-\s]{8,25}$/.test(value)) return false;
  return value.replace(/\D/g, '').length >= 8;
}

/* ---------- Simple best-effort rate limiter (per server instance) ---------- */

declare global {
  var __rateBuckets: Map<string, number[]> | undefined;
}

/**
 * Returns true when the caller is over the limit. Serverless instances do not
 * share memory, so this is a best-effort brake, not a hard guarantee.
 */
export function rateLimited(key: string, limit: number, windowMs: number): boolean {
  if (!globalThis.__rateBuckets) globalThis.__rateBuckets = new Map();
  const buckets = globalThis.__rateBuckets;
  const now = Date.now();
  const hits = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    buckets.set(key, hits);
    return true;
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) {
      if (!v.some((t) => now - t < windowMs)) buckets.delete(k);
    }
  }
  return false;
}

export function clientIp(headers: Headers): string {
  const fwd = headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return headers.get('x-real-ip') || 'unknown';
}
