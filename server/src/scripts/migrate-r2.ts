import crypto from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';

export interface SourceStorageObject {
  key: string;
  contentType: string;
  fetchBytes: () => Promise<Buffer>;
}

export interface R2MigrationItemResult {
  key: string;
  bytes: number;
  sha256: string;
  verified: boolean;
}

export async function copyAndVerifyR2Objects(params: {
  sourceObjects: SourceStorageObject[];
  s3: S3Client;
  bucket: string;
}): Promise<R2MigrationItemResult[]> {
  const { sourceObjects, s3, bucket } = params;
  const results: R2MigrationItemResult[] = [];

  for (const obj of sourceObjects) {
    const body = await obj.fetchBytes();
    const sha256 = crypto.createHash('sha256').update(body).digest('hex');

    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: obj.key,
        Body: body,
        ContentType: obj.contentType,
        Metadata: { sha256 },
        CacheControl: 'public, max-age=31536000, immutable',
      })
    );

    const head = await s3.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: obj.key,
      })
    );

    const downloaded = await s3.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: obj.key,
      })
    );

    const remoteBytes = downloaded.Body
      ? Buffer.from(await downloaded.Body.transformToByteArray())
      : Buffer.alloc(0);
    const remoteSha256 = crypto.createHash('sha256').update(remoteBytes).digest('hex');

    const verified =
      head.ContentLength === body.byteLength &&
      remoteBytes.byteLength === body.byteLength &&
      remoteSha256 === sha256;

    if (!verified) {
      throw new Error(`R2 verification failed for key: ${obj.key}`);
    }

    results.push({
      key: obj.key,
      bytes: body.byteLength,
      sha256,
      verified,
    });
  }

  return results;
}

export async function verifyR2StagingLifecycle(params: {
  s3: S3Client;
  bucket: string;
}): Promise<{ uploaded: boolean; verified: boolean; deleted: boolean }> {
  const key = `staging-smoke-test/${crypto.randomUUID()}.png`;
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1]);

  const [result] = await copyAndVerifyR2Objects({
    sourceObjects: [
      {
        key,
        contentType: 'image/png',
        fetchBytes: async () => pngHeader,
      },
    ],
    s3: params.s3,
    bucket: params.bucket,
  });

  await params.s3.send(new DeleteObjectCommand({ Bucket: params.bucket, Key: key }));

  return {
    uploaded: true,
    verified: result.verified,
    deleted: true,
  };
}
