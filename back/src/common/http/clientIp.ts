import type { Request } from 'express';

/**
 * Express `trust proxy` value from `TRUST_PROXY`. `request.ip` (rate limits) is only the real client address when
 * this matches the proxies in front of the API.
 *
 * The deployment platform is not fixed yet, so the default is `false`: `request.ip` is the direct peer and a forged
 * `X-Forwarded-For` is ignored. That is safe against spoofing but, behind a load balancer, every client shares the
 * balancer's address and the IP limits apply to all users together. Set the value for the real deployment:
 * - a hop count such as `1` when exactly one trusted proxy (for example the platform load balancer) appends the header;
 * - or comma-separated proxy addresses/subnets, or `loopback`, `linklocal`, `uniquelocal`.
 * `true` is rejected because it trusts the left-most, client-controlled `X-Forwarded-For` entry.
 */
export function parseTrustProxy(value: string | undefined): boolean | number | string {
  const raw = value?.trim();
  if (!raw || raw.toLowerCase() === 'false') return false;
  if (raw.toLowerCase() === 'true') {
    throw new Error('TRUST_PROXY=true trusts a client-controlled header; use a hop count or proxy addresses.');
  }
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}

/** Client IP for in-memory request counters only; never stored. */
export function clientIp(request: Request): string {
  return request.ip ?? request.socket?.remoteAddress ?? 'unknown';
}
