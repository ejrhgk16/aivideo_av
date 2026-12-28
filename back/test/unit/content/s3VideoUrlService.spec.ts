import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { S3VideoUrlService } from '../../../src/content/s3VideoUrlService.js';

vi.mock('@aws-sdk/client-s3', () => ({
  GetObjectCommand: vi.fn(function (input) { return { input }; }),
  S3Client: vi.fn(function (config) { return { config }; }),
}));
vi.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: vi.fn() }));

const SECRET = 'test-secret-access-key-value';

describe('S3VideoUrlService', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it.each(['development', 'production'])('creates a one hour S3 GetObject URL in %s', async (nodeEnv) => {
    vi.stubEnv('NODE_ENV', nodeEnv);
    vi.stubEnv('AWS_REGION', 'ap-northeast-2');
    vi.stubEnv('S3_BUCKET', 'aivideo-media');
    vi.mocked(getSignedUrl).mockResolvedValue('https://s3.example/signed');

    await expect(new S3VideoUrlService().createSignedGetUrl('dramas/drama-1/video.mp4'))
      .resolves.toBe('https://s3.example/signed');

    expect(S3Client).toHaveBeenCalledWith({ region: 'ap-northeast-2' });
    expect(GetObjectCommand).toHaveBeenCalledWith({
      Bucket: 'aivideo-media',
      Key: 'dramas/drama-1/video.mp4',
    });
    expect(getSignedUrl).toHaveBeenCalledWith(expect.anything(), expect.anything(), { expiresIn: 3600 });
  });

  it('passes AWS_ENDPOINT_URL to S3Client for S3-compatible storage buckets', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AWS_REGION', 'auto');
    vi.stubEnv('S3_BUCKET', 'peeka-media');
    vi.stubEnv('AWS_ENDPOINT_URL', 'https://t3.storageapi.dev');
    vi.mocked(getSignedUrl).mockResolvedValue('https://peeka-media.t3.storageapi.dev/signed');

    await expect(new S3VideoUrlService().createSignedGetUrl('dramas/drama-1/video.mp4'))
      .resolves.toBe('https://peeka-media.t3.storageapi.dev/signed');

    expect(S3Client).toHaveBeenCalledWith({ region: 'auto', endpoint: 'https://t3.storageapi.dev' });
  });

  it.each([
    ['AWS_REGION', { S3_BUCKET: 'aivideo-media' }],
    ['S3_BUCKET', { AWS_REGION: 'ap-northeast-2' }],
  ])('logs a missing %s and returns 503 without signing', async (missing, env) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AWS_REGION', '');
    vi.stubEnv('S3_BUCKET', '');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', SECRET);
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await expect(new S3VideoUrlService().createSignedGetUrl('video.mp4'))
      .rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(log).toHaveBeenCalledWith(`Cannot sign media URL: ${missing} is not set`);
    expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET);
    expect(getSignedUrl).not.toHaveBeenCalled();
  });

  it('logs unavailable credentials without the SDK message and returns 503', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AWS_REGION', 'ap-northeast-2');
    vi.stubEnv('S3_BUCKET', 'aivideo-media');
    const error = Object.assign(new Error(`Could not load credentials ${SECRET}`), { name: 'CredentialsProviderError' });
    vi.mocked(getSignedUrl).mockRejectedValue(error);
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await expect(new S3VideoUrlService().createSignedGetUrl('video.mp4'))
      .rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(log).toHaveBeenCalledWith('Cannot sign media URL: AWS credentials unavailable');
    expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET);
  });

  it('logs other signing failures by error name only', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AWS_REGION', 'ap-northeast-2');
    vi.stubEnv('S3_BUCKET', 'aivideo-media');
    vi.mocked(getSignedUrl).mockRejectedValue(Object.assign(new Error(SECRET), { name: 'TypeError' }));
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await expect(new S3VideoUrlService().createSignedGetUrl('video.mp4'))
      .rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(log).toHaveBeenCalledWith('Cannot sign media URL: S3 presigner failed (TypeError)');
    expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET);
  });
});
