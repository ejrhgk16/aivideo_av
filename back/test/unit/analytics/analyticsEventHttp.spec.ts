import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AnalyticsEventController } from '../../../src/analytics/analyticsEventController.js';
import { AnalyticsEventService } from '../../../src/analytics/analyticsEventService.js';
import { AllExceptionFilter } from '../../../src/common/error/error.filter.js';
import { InvalidTokenException } from '../../../src/common/error/error.customExceptions.js';
import { OptionalJwtAuthGuard } from '../../../src/identity/optionalJwtAuthGuard.js';

const installId = (index: number) => `3f6c1d2a-8b4e-4c7f-9a1d-${String(index).padStart(12, '0')}`;
const body = (install: string) => ({
  installId: install,
  sentAt: new Date().toISOString(),
  events: [{
    eventId: '5a7c2e14-93d1-4b6f-a0e8-7f2c4d9b1e35', type: 'playback_start',
    occurredAt: new Date().toISOString(), playbackSessionId: '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a',
  }],
});

describe('POST /analytics/events over HTTP', () => {
  let app: INestApplication;
  let baseUrl: string;
  const service = { record: vi.fn(async () => undefined) };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AnalyticsEventController],
      providers: [{ provide: AnalyticsEventService, useValue: service }],
    })
      .overrideGuard(OptionalJwtAuthGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => Request } }) => {
          const header = context.switchToHttp().getRequest().headers.authorization;
          if (header !== undefined && header !== 'Bearer valid') throw new InvalidTokenException();
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalFilters(new AllExceptionFilter());
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterEach(() => service.record.mockClear());
  afterAll(async () => { await app?.close(); });

  const post = (payload: unknown, headers: Record<string, string> = {}) => fetch(`${baseUrl}/analytics/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  });

  it('stores a valid batch and answers 204 without a body', async () => {
    const response = await post(body(installId(1)), { Authorization: 'Bearer valid' });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(service.record).toHaveBeenCalledTimes(1);
  });

  it('rejects a malformed batch with the common 400 body and stores nothing', async () => {
    const response = await post({ installId: 'nope', sentAt: 'x', events: [] });
    expect(response.status).toBe(400);
    const error = await response.json();
    expect(Object.keys(error).sort()).toEqual(['errorCode', 'errorName', 'path', 'statusCode', 'timestamp']);
    expect(error).toMatchObject({ errorCode: 'HTTP_BAD_REQUEST', errorName: 'BAD_REQUEST', statusCode: 400 });
    expect(service.record).not.toHaveBeenCalled();
  });

  it('rejects an invalid Authorization header instead of treating it as anonymous', async () => {
    const response = await post(body(installId(2)), { Authorization: 'Bearer forged' });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ errorCode: 'AUTH_INVALID_TOKEN' });
  });

  it('answers 429 with Retry-After on the 31st request of one install within a minute', async () => {
    const install = installId(3);
    for (let index = 0; index < 30; index += 1) expect((await post(body(install))).status).toBe(204);

    const limited = await post(body(install));
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await limited.json()).toMatchObject({
      errorCode: 'HTTP_TOO_MANY_REQUESTS', errorName: 'TOO_MANY_REQUESTS', statusCode: 429,
    });
    expect(service.record).toHaveBeenCalledTimes(30);
    // Another install from the same IP is still accepted.
    expect((await post(body(installId(4)))).status).toBe(204);
  });

  it('answers 429 once one IP sends more than 300 requests a minute, whatever the install IDs', async () => {
    // Earlier tests in this file already used some of this IP's budget; send until the limit trips.
    let status = 204;
    let sent = 0;
    while (status === 204 && sent < 400) {
      status = (await post(body(installId(1000 + sent)))).status;
      sent += 1;
    }
    expect(status).toBe(429);
    expect(sent).toBeLessThanOrEqual(300);
  });
});
