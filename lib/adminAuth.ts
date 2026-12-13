import { NextRequest } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { clientIp } from '@/lib/sanitize';

// No default passcode: the admin stays locked until ADMIN_PASSCODE is set in the environment.
export function getAdminPasscode(): string {
  return process.env.ADMIN_PASSCODE || '';
}

const MAX_FAILURES = 8;
const LOCKOUT_MS = 15 * 60_000;

declare global {
  var __adminFailures: Map<string, { count: number; first: number }> | undefined;
}

function failures() {
  if (!globalThis.__adminFailures) globalThis.__adminFailures = new Map();
  return globalThis.__adminFailures;
}

function isLockedOut(ip: string): boolean {
  const rec = failures().get(ip);
  if (!rec) return false;
  if (Date.now() - rec.first > LOCKOUT_MS) {
    failures().delete(ip);
    return false;
  }
  return rec.count >= MAX_FAILURES;
}

function recordFailure(ip: string) {
  const map = failures();
  const rec = map.get(ip);
  if (!rec || Date.now() - rec.first > LOCKOUT_MS) {
    map.set(ip, { count: 1, first: Date.now() });
  } else {
    rec.count += 1;
  }
  if (map.size > 2000) {
    const now = Date.now();
    for (const [k, v] of map) if (now - v.first > LOCKOUT_MS) map.delete(k);
  }
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * Checks the admin passcode sent in the X-Admin-Passcode header or an
 * Authorization bearer token (never in the URL). After repeated wrong
 * attempts from one address, further attempts are refused for 15 minutes.
 */
export function checkAdminPasscode(request: NextRequest): boolean {
  const expected = getAdminPasscode().trim();
  if (!expected) return false;

  const ip = clientIp(request.headers);
  if (isLockedOut(ip)) return false;

  let supplied = request.headers.get('x-admin-passcode')?.trim() || '';
  if (!supplied) {
    const authHeader = request.headers.get('authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) supplied = authHeader.substring(7).trim();
  }
  if (!supplied) return false; // nothing offered: not counted as a guess

  if (safeEqual(supplied, expected)) {
    failures().delete(ip);
    return true;
  }
  recordFailure(ip);
  return false;
}
