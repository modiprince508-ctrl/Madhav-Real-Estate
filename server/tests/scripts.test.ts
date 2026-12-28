import crypto from 'node:crypto';
import type { S3Client } from '@aws-sdk/client-s3';
import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { hashToken } from '../src/lib/tokens.js';
import { provisionAdminSetupToken } from '../src/scripts/create-admin-setup.js';
import { runIdempotentDataMigration, type LegacySnapshot } from '../src/scripts/migrate-data.js';
import { copyAndVerifyR2Objects, verifyR2StagingLifecycle } from '../src/scripts/migrate-r2.js';
import {
  reconcileNeonToStagingSupabase,
  type ReconciliationTarget,
} from '../src/scripts/reconcile-rollback.js';

function createMigrationMockPrisma() {
  const tables = {
    properties: new Map<string, Record<string, unknown>>(),
    propertyImages: new Map<string, Record<string, unknown>>(),
    enquiries: new Map<string, Record<string, unknown>>(),
    siteVisits: new Map<string, Record<string, unknown>>(),
    testimonials: new Map<string, Record<string, unknown>>(),
    areas: new Map<string, Record<string, unknown>>(),
    admins: new Map<string, Record<string, unknown>>(),
    setupTokens: new Map<string, Record<string, unknown>>(),
  };

  const insertMany = (map: Map<string, Record<string, unknown>>, rows: Array<{ id: string }>) => {
    for (const r of rows) {
      if (!map.has(r.id)) map.set(r.id, r);
    }
    return { count: rows.length };
  };

  const tx = {
    property: {
      createMany: async ({ data }: { data: Array<{ id: string }> }) =>
        insertMany(tables.properties, data),
    },
    propertyImage: {
      createMany: async ({ data }: { data: Array<{ id: string }> }) =>
        insertMany(tables.propertyImages, data),
    },
    enquiry: {
      createMany: async ({ data }: { data: Array<{ id: string }> }) =>
        insertMany(tables.enquiries, data),
    },
    siteVisit: {
      createMany: async ({ data }: { data: Array<{ id: string }> }) =>
        insertMany(tables.siteVisits, data),
    },
    testimonial: {
      createMany: async ({ data }: { data: Array<{ id: string }> }) =>
        insertMany(tables.testimonials, data),
    },
    area: {
      createMany: async ({ data }: { data: Array<{ id: string }> }) =>
        insertMany(tables.areas, data),
    },
    adminUser: {
      findUnique: async ({ where }: { where: { email: string } }) =>
        Array.from(tables.admins.values()).find((a) => a.email === where.email) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const rec = { id: (data.id as string) ?? crypto.randomUUID(), ...data };
        tables.admins.set(rec.id as string, rec);
        return rec;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const existing = tables.admins.get(where.id)!;
        const updated = { ...existing, ...data };
        tables.admins.set(where.id, updated);
        return updated;
      },
    },
    adminSetupToken: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const rec = { id: crypto.randomUUID(), ...data };
        tables.setupTokens.set(rec.id as string, rec);
        return rec;
      },
    },
  };

  const prisma = {
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx),
    property: { count: async () => tables.properties.size },
    propertyImage: { count: async () => tables.propertyImages.size },
    enquiry: {
      count: async () => tables.enquiries.size,
      findMany: async () => Array.from(tables.enquiries.values()),
    },
    siteVisit: {
      count: async () => tables.siteVisits.size,
      findMany: async () => Array.from(tables.siteVisits.values()),
    },
    testimonial: { count: async () => tables.testimonials.size },
    area: { count: async () => tables.areas.size },
  };

  return { prisma: prisma as unknown as PrismaClient, tables };
}

function createMockS3() {
  const store = new Map<string, { body: Buffer; contentType: string }>();

  const s3 = {
    send: async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const name = cmd.constructor.name;
      const key = cmd.input.Key as string;
      if (name === 'PutObjectCommand') {
        store.set(key, {
          body: cmd.input.Body as Buffer,
          contentType: cmd.input.ContentType as string,
        });
        return {};
      }
      if (name === 'HeadObjectCommand') {
        const item = store.get(key);
        if (!item) throw new Error('NotFound');
        return { ContentLength: item.body.byteLength };
      }
      if (name === 'GetObjectCommand') {
        const item = store.get(key);
        if (!item) throw new Error('NotFound');
        return {
          Body: {
            transformToByteArray: async () => new Uint8Array(item.body),
          },
        };
      }
      if (name === 'DeleteObjectCommand') {
        store.delete(key);
        return {};
      }
      throw new Error(`Unsupported S3 command: ${name}`);
    },
  };

  return { s3: s3 as unknown as S3Client, store };
}

describe('Phase C Migration, R2, Rollback & Admin Setup Scripts', () => {
  it('migrates legacy rows idempotently, coalesces NULLs, rewrites R2 URLs, and masks staging PII', async () => {
    const { prisma, tables } = createMigrationMockPrisma();
    const snapshot: LegacySnapshot = {
      properties: [
        {
          id: 'p1',
          title: 'Villa',
          slug: 'villa',
          transaction_type: 'Buy',
          property_type: 'Villa',
          location: 'Vesu',
          city: null,
          price: '2 Cr',
          area_sqft: '3000',
          bhk: '4 BHK',
          bathrooms: 4,
          description: null,
          amenities: null,
          status: null,
          featured: null,
          created_at: null,
          updated_at: null,
        },
      ],
      property_images: [
        {
          id: 'img1',
          property_id: 'p1',
          storage_path: 'properties/p1/abc.jpg',
          public_url: 'https://old.supabase.co/storage/v1/object/public/property-images/properties/p1/abc.jpg',
          display_order: null,
          created_at: null,
        },
      ],
      enquiries: [
        {
          id: 'e1',
          property_id: null,
          name: 'Real Customer Name',
          phone: '9876543210',
          requirement: 'Buy',
          message: 'Private customer message',
          preferred_visit_date: null,
          source: null,
          status: null,
          notes: 'Private admin note',
          next_follow_up_at: null,
          created_at: null,
          updated_at: null,
        },
      ],
      site_visits: [],
      testimonials: [],
      areas: [],
    };

    const report1 = await runIdempotentDataMigration(snapshot, prisma, {
      maskPiiForStaging: true,
      r2PublicBaseUrl: 'https://staging-media.r2.dev/',
    });
    expect(report1.referentialIntegrityOk).toBe(true);
    expect(report1.targetCounts.enquiries).toBe(1);

    const enq = tables.enquiries.get('e1')!;
    expect(enq.name).toBe('Staging Lead 1');
    expect(enq.phone).toBe('9000000001');
    expect(enq.message).toBe('[MASKED FOR STAGING]');
    expect(enq.status).toBe('New');

    const img = tables.propertyImages.get('img1')!;
    expect(img.publicUrl).toBe('https://staging-media.r2.dev/properties/p1/abc.jpg');
    expect(img.displayOrder).toBe(0);

    // Re-run must be idempotent
    const report2 = await runIdempotentDataMigration(snapshot, prisma, {
      maskPiiForStaging: true,
    });
    expect(report2.targetCounts.enquiries).toBe(1);
    expect(report2.targetCounts.properties).toBe(1);
  });

  it('verifies R2 copy checksums and full staging upload/download/delete lifecycle', async () => {
    const { s3, store } = createMockS3();
    const payload = Buffer.from('fake-jpeg-bytes-for-checksum-test');
    const expectedSha = crypto.createHash('sha256').update(payload).digest('hex');

    const [copied] = await copyAndVerifyR2Objects({
      sourceObjects: [
        {
          key: 'properties/p1/test.jpg',
          contentType: 'image/jpeg',
          fetchBytes: async () => payload,
        },
      ],
      s3,
      bucket: 'madhav-staging',
    });

    expect(copied.verified).toBe(true);
    expect(copied.sha256).toBe(expectedSha);
    expect(store.has('properties/p1/test.jpg')).toBe(true);

    const lifecycle = await verifyR2StagingLifecycle({ s3, bucket: 'madhav-staging' });
    expect(lifecycle).toEqual({ uploaded: true, verified: true, deleted: true });
    expect(store.has('properties/p1/test.jpg')).toBe(true); // Original copied object intact
  });

  it('reconciles Neon records back to staging Supabase without duplicates and blocks production target', async () => {
    const { prisma, tables } = createMigrationMockPrisma();
    const t0 = new Date('2026-12-27T10:00:00Z');
    const t1 = new Date('2026-12-27T12:00:00Z');

    tables.enquiries.set('e1', {
      id: 'e1',
      propertyId: null,
      name: 'Lead 1',
      phone: '9876543210',
      requirement: 'Buy',
      message: 'Msg',
      preferredVisitDate: null,
      source: 'Website',
      status: 'Contacted',
      notes: 'Updated in Neon',
      nextFollowUpAt: null,
      createdAt: t0,
      updatedAt: t1,
    });

    const stagingStore = new Map<string, { updatedAt: Date }>();
    const target: ReconciliationTarget = {
      upsertEnquiryIfNewer: async (row) => {
        const existing = stagingStore.get(row.id);
        if (!existing) {
          stagingStore.set(row.id, { updatedAt: row.updatedAt });
          return 'inserted';
        }
        if (row.updatedAt > existing.updatedAt) {
          stagingStore.set(row.id, { updatedAt: row.updatedAt });
          return 'updated';
        }
        return 'skipped';
      },
      insertSiteVisitIfMissing: async () => 'inserted',
    };

    const first = await reconcileNeonToStagingSupabase({
      sourceNeon: prisma,
      target,
      since: t0,
      until: new Date('2026-12-27T13:00:00Z'),
      targetEnv: 'staging',
    });
    expect(first.enquiries).toEqual({ inserted: 1, updated: 0, skipped: 0 });

    // Re-running with same data skips duplicate
    const second = await reconcileNeonToStagingSupabase({
      sourceNeon: prisma,
      target,
      since: t0,
      until: new Date('2026-12-27T13:00:00Z'),
      targetEnv: 'staging',
    });
    expect(second.enquiries).toEqual({ inserted: 0, updated: 0, skipped: 1 });

    // Guard blocks production
    await expect(
      reconcileNeonToStagingSupabase({
        sourceNeon: prisma,
        target,
        since: t0,
        until: t1,
        targetEnv: 'production' as unknown as 'staging',
      })
    ).rejects.toThrow();
  });

  it('provisions admin setup token storing only SHA-256 hash', async () => {
    const { prisma, tables } = createMigrationMockPrisma();
    const res = await provisionAdminSetupToken({
      prisma,
      email: 'jayeshbhai@madhav.test',
      name: 'Jayeshbhai',
    });

    expect(res.setupToken).toHaveLength(64);
    const storedToken = Array.from(tables.setupTokens.values())[0];
    expect(storedToken.tokenHash).toBe(hashToken(res.setupToken));
    expect(storedToken.tokenHash).not.toBe(res.setupToken);
  });
});

import { evaluateStagingEnv } from '../src/scripts/staging-guard.js';

describe('Staging Environment Safeguards', () => {
  it('blocks Supabase URLs, prod DBs, non-staging R2 buckets, and placeholders', () => {
    const res = evaluateStagingEnv({
      NODE_ENV: 'development',
      PORT: '3001',
      DATABASE_URL: 'postgresql://postgres:pw@db.yoiqnpewukmpbhclqrgf.supabase.co:5432/postgres?sslmode=require',
      DIRECT_URL: 'postgresql://user:pw@ep-prod.neon.tech/madhav?sslmode=require',
      JWT_ACCESS_SECRET: 'replace-with-short',
      PROXY_SHARED_SECRET: 'a'.repeat(32),
      ALLOWED_ORIGINS: 'http://localhost:5173',
      R2_ACCOUNT_ID: 'acc123',
      R2_ACCESS_KEY_ID: 'key123',
      R2_SECRET_ACCESS_KEY: 'sec123',
      R2_BUCKET_NAME: 'madhav-property-images',
      R2_PUBLIC_BASE_URL: 'https://pub-123.r2.dev',
    });

    expect(res.ok).toBe(false);
    const byKey = Object.fromEntries(res.items.map((i) => [i.key, i.status]));
    expect(byKey.DATABASE_URL).toBe('FAILED_SAFEGUARD');
    expect(byKey.DIRECT_URL).toBe('FAILED_SAFEGUARD');
    expect(byKey.JWT_ACCESS_SECRET).toBe('PLACEHOLDER');
    expect(byKey.R2_BUCKET_NAME).toBe('FAILED_SAFEGUARD');
    expect(byKey.PROXY_SHARED_SECRET).toBe('POPULATED');
  });
});
