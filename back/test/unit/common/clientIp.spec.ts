import type { AddressInfo } from 'node:net';
import express from 'express';
import { describe, expect, it } from 'vitest';
import {
  clientIp,
  parseTrustProxy,
} from '../../../src/common/http/clientIp.js';

/** The IP the limits see for one request, with main.ts's `trust proxy` setting. */
async function resolvedIp(
  trustProxy: string | undefined,
  forwardedFor: string,
): Promise<string> {
  const app = express();
  app.set('trust proxy', parseTrustProxy(trustProxy));
  app.get('/', (request, response) => {
    response.send(clientIp(request));
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/`, {
      headers: { 'X-Forwarded-For': forwardedFor },
    });
    return await response.text();
  } finally {
    server.close();
  }
}

describe('clientIp behind TRUST_PROXY', () => {
  // The client wrote 1.1.1.1; the load balancer appended the address it saw, 203.0.113.7; the test connects from loopback.
  const header = '1.1.1.1, 203.0.113.7';

  it('ignores X-Forwarded-For without a trusted proxy (the direct peer is used)', async () => {
    expect(await resolvedIp(undefined, header)).toBe('127.0.0.1');
  });

  it('takes the entry the trusted hops appended, not the spoofable left-most one', async () => {
    expect(await resolvedIp('1', header)).toBe('203.0.113.7');
    expect(await resolvedIp('loopback', header)).toBe('203.0.113.7');
  });

  it('lets the client choose its IP when the hop count is larger than the real proxies', async () => {
    expect(await resolvedIp('2', header)).toBe('1.1.1.1');
  });
});
