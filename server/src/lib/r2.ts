import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { AppEnv } from '../config/env.js';

export interface ValidatedImage {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  extension: 'jpg' | 'png' | 'webp';
}

export interface StorageService {
  isConfigured(): boolean;
  uploadObject(params: {
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<{ publicUrl: string }>;
  deleteObject(key: string): Promise<void>;
}

/**
 * Validates image file contents by magic bytes (never trusts client Content-Type or filename).
 */
export function validateImageMagicBytes(buffer: Buffer): ValidatedImage | null {
  if (buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: 'jpg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mimeType: 'image/png', extension: 'png' };
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mimeType: 'image/webp', extension: 'webp' };
  }

  return null;
}

function isPlaceholderR2Value(val: string | undefined): boolean {
  if (!val) return true;
  return val.includes('your-') || val.includes('example.r2.dev');
}

export function createR2StorageService(env: AppEnv): StorageService {
  const configured = Boolean(
    env.R2_ENABLED &&
      !isPlaceholderR2Value(env.R2_ACCOUNT_ID) &&
      !isPlaceholderR2Value(env.R2_ACCESS_KEY_ID) &&
      !isPlaceholderR2Value(env.R2_SECRET_ACCESS_KEY) &&
      !isPlaceholderR2Value(env.R2_BUCKET_NAME) &&
      !isPlaceholderR2Value(env.R2_PUBLIC_BASE_URL)
  );

  const client = configured
    ? new S3Client({
        region: 'auto',
        endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: env.R2_ACCESS_KEY_ID!,
          secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
        },
      })
    : null;

  return {
    isConfigured: () => configured,

    async uploadObject({ key, body, contentType }) {
      if (!client || !env.R2_BUCKET_NAME || !env.R2_PUBLIC_BASE_URL) {
        throw new Error('R2 storage is not configured');
      }

      await client.send(
        new PutObjectCommand({
          Bucket: env.R2_BUCKET_NAME,
          Key: key,
          Body: body,
          ContentType: contentType,
          CacheControl: 'public, max-age=31536000, immutable',
        })
      );

      const base = env.R2_PUBLIC_BASE_URL.replace(/\/+$/, '');
      return { publicUrl: `${base}/${key}` };
    },

    async deleteObject(key) {
      if (!client || !env.R2_BUCKET_NAME) {
        throw new Error('R2 storage is not configured');
      }

      await client.send(
        new DeleteObjectCommand({
          Bucket: env.R2_BUCKET_NAME,
          Key: key,
        })
      );
    },
  };
}
