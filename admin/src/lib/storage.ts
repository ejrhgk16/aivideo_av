import "server-only";

import { DeleteObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

/** Upload media objects. Implemented by S3 here and by fakes in tests. */
export type ObjectStorage = {
  /** Presigned PUT URL that only accepts exactly this Content-Type and size. */
  createPutUrl(key: string, contentType: string, size: number): Promise<string>;
  /** Size and type of a stored object, or null when it is missing. */
  head(key: string): Promise<{ size: number; contentType: string } | null>;
  remove(key: string): Promise<void>;
};

/** Time the browser has to start each PUT. */
export const PUT_URL_EXPIRES_IN_SECONDS = 600;

const globalForS3 = globalThis as unknown as { s3?: { client: S3Client; region: string; endpoint?: string } };

function s3Config() {
  const { AWS_REGION: region, S3_BUCKET: bucket } = process.env;
  const endpoint = process.env.AWS_ENDPOINT_URL?.trim() || undefined;
  // Names only: the values are configuration, not something to print.
  if (!region || !bucket) throw new Error(`${!region ? "AWS_REGION" : "S3_BUCKET"} is not set for admin uploads.`);
  if (globalForS3.s3?.region !== region || globalForS3.s3?.endpoint !== endpoint) {
    // Without WHEN_REQUIRED the SDK adds a checksum of the empty presign body to the URL and S3 rejects the real PUT.
    globalForS3.s3 = {
      client: new S3Client({ region, ...(endpoint ? { endpoint } : {}), requestChecksumCalculation: "WHEN_REQUIRED" }),
      region,
      endpoint,
    };
  }
  return { client: globalForS3.s3.client, bucket };
}

const isMissing = (error: unknown) => {
  const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  // Without s3:ListBucket, S3 answers 403 instead of 404 for a key that does not exist.
  return status === 404 || status === 403;
};

export const s3Storage: ObjectStorage = {
  async createPutUrl(key, contentType, size) {
    const { client, bucket } = s3Config();
    return getSignedUrl(
      client,
      new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType, ContentLength: size }),
      // content-type is not signed by default; signing it (with content-length) pins the object to the plan.
      { expiresIn: PUT_URL_EXPIRES_IN_SECONDS, signableHeaders: new Set(["content-type"]) },
    );
  },
  async head(key) {
    const { client, bucket } = s3Config();
    try {
      const object = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      return { size: object.ContentLength ?? -1, contentType: object.ContentType ?? "" };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  },
  async remove(key) {
    const { client, bucket } = s3Config();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  },
};
