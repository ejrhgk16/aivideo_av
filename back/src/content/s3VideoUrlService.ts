import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';

const URL_EXPIRES_IN_SECONDS = 3600;

@Injectable()
export class S3VideoUrlService {
  private readonly logger = new Logger(S3VideoUrlService.name);
  private client?: S3Client;
  private clientKey?: string;

  async createSignedGetUrl(storageKey: string): Promise<string> {
    const { AWS_REGION: region, S3_BUCKET: bucket } = process.env;
    const endpoint = process.env.AWS_ENDPOINT_URL?.trim() || undefined;
    if (!region || !bucket) {
      this.logger.error(`Cannot sign media URL: ${!region ? 'AWS_REGION' : 'S3_BUCKET'} is not set`);
      throw new ServiceUnavailableException();
    }

    const nextKey = `${region}|${endpoint ?? ''}`;
    if (!this.client || this.clientKey !== nextKey) {
      this.client = new S3Client(endpoint ? { region, endpoint } : { region });
      this.clientKey = nextKey;
    }
    try {
      return await getSignedUrl(
        this.client,
        new GetObjectCommand({ Bucket: bucket, Key: storageKey }),
        { expiresIn: URL_EXPIRES_IN_SECONDS },
      );
    } catch (error) {
      // Log only the error name; SDK messages can include credential source details.
      const name = error instanceof Error ? error.name : 'UnknownError';
      this.logger.error(name === 'CredentialsProviderError'
        ? 'Cannot sign media URL: AWS credentials unavailable'
        : `Cannot sign media URL: S3 presigner failed (${name})`);
      throw new ServiceUnavailableException();
    }
  }
}
