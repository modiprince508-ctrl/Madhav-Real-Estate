import { describe, it, expect, beforeEach } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import type { AppEnv } from '../src/config/env.js';
import type { StorageService } from '../src/lib/r2.js';
import { signAccessToken } from '../src/lib/tokens.js';

const TEST_ENV: AppEnv = {
  NODE_ENV: 'test',
  PORT: 3001,
  DATABASE_URL: 'postgresql://localhost:5432/test',
  DIRECT_URL: 'postgresql://localhost:5432/test',
  JWT_ACCESS_SECRET: 'test-jwt-secret-at-least-32-characters-long',
  PROXY_SHARED_SECRET: 'test-proxy-secret-at-least-32-characters-long',
  ALLOWED_ORIGINS: ['https://madhav-real-estate.pages.dev'],
};

const ADMIN_ID = '11111111-1111-1111-1111-111111111111';
const PROP_ID = '22222222-2222-2222-2222-222222222222';
const ENQ_ID = '33333333-3333-3333-3333-333333333333';
const VISIT_ID = '44444444-4444-4444-4444-444444444444';
const TESTIMONIAL_ID = '55555555-5555-5555-5555-555555555555';
const AREA_ID = '66666666-6666-6666-6666-666666666666';

function createBusinessMockPrisma() {
  const state = {
    enquiries: [
      {
        id: ENQ_ID,
        propertyId: null as string | null,
        name: 'Rohan Patel',
        phone: '9876543210',
        requirement: 'Buy',
        message: '3 BHK in Vesu',
        status: 'New',
        notes: null as string | null,
        nextFollowUpAt: null as Date | null,
        createdAt: new Date(),
      },
    ],
    siteVisits: [
      {
        id: VISIT_ID,
        propertyId: PROP_ID,
        name: 'Meera Shah',
        phone: '9876501234',
        preferredDate: new Date('2027-01-10'),
        preferredTime: '11:00 AM',
        message: null,
        status: 'Pending',
        createdAt: new Date(),
      },
    ],
    properties: [
      {
        id: PROP_ID,
        title: 'Skyline Residency',
        slug: 'skyline-residency',
        transactionType: 'Buy',
        propertyType: 'Apartment',
        location: 'Vesu',
        city: 'Surat',
        price: '₹ 1.5 Cr',
        areaSqft: '2200 sq.ft',
        bhk: '3 BHK',
        bathrooms: 3,
        description: 'Spacious',
        amenities: ['Gym'],
        status: 'Available',
        featured: true,
        createdAt: new Date(),
      },
    ],
    propertyImages: [] as Array<{
      id: string;
      propertyId: string;
      storagePath: string;
      publicUrl: string;
      displayOrder: number;
      createdAt: Date;
    }>,
    testimonials: [
      {
        id: TESTIMONIAL_ID,
        clientName: 'Client A',
        role: 'Buyer',
        review: 'Great service',
        rating: 5,
        approved: false,
        createdAt: new Date(),
      },
      {
        id: '77777777-7777-7777-7777-777777777777',
        clientName: 'Client B',
        role: 'Seller',
        review: 'Approved review',
        rating: 5,
        approved: true,
        createdAt: new Date(),
      },
    ],
    areas: [
      {
        id: AREA_ID,
        name: 'Vesu',
        slug: 'vesu',
        description: 'Prime residential area',
        imageUrl: null as string | null,
        featured: true,
        createdAt: new Date(),
      },
    ],
  };

  const prisma = {
    adminUser: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === ADMIN_ID
          ? {
              id: ADMIN_ID,
              email: 'jayeshbhai@madhav.test',
              name: 'Jayeshbhai',
              role: 'ADMIN',
              isActive: true,
            }
          : null,
    },
    property: {
      count: async () => state.properties.length,
      findMany: async () => state.properties,
      findUnique: async ({ where }: { where: { id: string } }) => {
        const p = state.properties.find((x) => x.id === where.id);
        if (!p) return null;
        return {
          ...p,
          images: state.propertyImages.filter((i) => i.propertyId === p.id),
        };
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        if (state.properties.some((p) => p.slug === data.slug)) {
          throw Object.assign(new Error('Unique constraint'), { code: 'P2002' });
        }
        const created = {
          ...(data as (typeof state.properties)[number]),
          id: '88888888-8888-8888-8888-888888888888',
          createdAt: new Date(),
        };
        state.properties.push(created);
        return created;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const p = state.properties.find((x) => x.id === where.id);
        if (!p) throw Object.assign(new Error('Not found'), { code: 'P2025' });
        Object.assign(p, data);
        return p;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const idx = state.properties.findIndex((x) => x.id === where.id);
        if (idx === -1) throw Object.assign(new Error('Not found'), { code: 'P2025' });
        const [removed] = state.properties.splice(idx, 1);
        state.propertyImages = state.propertyImages.filter((i) => i.propertyId !== where.id);
        return removed;
      },
    },
    propertyImage: {
      create: async ({ data }: { data: (typeof state.propertyImages)[number] }) => {
        const rec = {
          ...data,
          id: '99999999-9999-9999-9999-999999999999',
          createdAt: new Date(),
        };
        state.propertyImages.push(rec);
        return rec;
      },
      findFirst: async ({ where }: { where: { id: string; propertyId: string } }) =>
        state.propertyImages.find((i) => i.id === where.id && i.propertyId === where.propertyId) ??
        null,
      delete: async ({ where }: { where: { id: string } }) => {
        const idx = state.propertyImages.findIndex((i) => i.id === where.id);
        if (idx !== -1) state.propertyImages.splice(idx, 1);
      },
    },
    enquiry: {
      count: async ({ where }: { where?: { status?: string } }) =>
        where?.status
          ? state.enquiries.filter((e) => e.status === where.status).length
          : state.enquiries.length,
      findMany: async () => state.enquiries,
      create: async ({ data }: { data: (typeof state.enquiries)[number] }) => {
        const rec = {
          ...data,
          id: `enq-${state.enquiries.length + 1}`,
          notes: null,
          nextFollowUpAt: null,
          createdAt: new Date(),
        };
        state.enquiries.push(rec);
        return rec;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const e = state.enquiries.find((x) => x.id === where.id);
        if (!e) throw Object.assign(new Error('Not found'), { code: 'P2025' });
        Object.assign(e, data);
        return e;
      },
    },
    siteVisit: {
      count: async ({ where }: { where?: { status?: string } }) =>
        where?.status
          ? state.siteVisits.filter((v) => v.status === where.status).length
          : state.siteVisits.length,
      findMany: async () =>
        state.siteVisits.map((v) => ({
          ...v,
          property: state.properties.find((p) => p.id === v.propertyId) ?? null,
        })),
      create: async ({ data }: { data: (typeof state.siteVisits)[number] }) => {
        const rec = {
          ...data,
          id: `visit-${state.siteVisits.length + 1}`,
          createdAt: new Date(),
        };
        state.siteVisits.push(rec);
        return rec;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const v = state.siteVisits.find((x) => x.id === where.id);
        if (!v) throw Object.assign(new Error('Not found'), { code: 'P2025' });
        Object.assign(v, data);
        return v;
      },
    },
    testimonial: {
      count: async () => state.testimonials.length,
      findMany: async ({ where }: { where?: { approved?: boolean } }) =>
        where?.approved !== undefined
          ? state.testimonials.filter((t) => t.approved === where.approved)
          : state.testimonials,
      update: async ({ where, data }: { where: { id: string }; data: { approved: boolean } }) => {
        const t = state.testimonials.find((x) => x.id === where.id);
        if (!t) throw Object.assign(new Error('Not found'), { code: 'P2025' });
        t.approved = data.approved;
        return t;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const idx = state.testimonials.findIndex((x) => x.id === where.id);
        if (idx === -1) throw Object.assign(new Error('Not found'), { code: 'P2025' });
        state.testimonials.splice(idx, 1);
      },
    },
    area: {
      findMany: async () => state.areas,
      create: async ({ data }: { data: (typeof state.areas)[number] }) => {
        if (state.areas.some((a) => a.slug === data.slug)) {
          throw Object.assign(new Error('Unique constraint'), { code: 'P2002' });
        }
        const rec = { ...data, id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', createdAt: new Date() };
        state.areas.push(rec);
        return rec;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const idx = state.areas.findIndex((x) => x.id === where.id);
        if (idx === -1) throw Object.assign(new Error('Not found'), { code: 'P2025' });
        state.areas.splice(idx, 1);
      },
    },
  };

  return { prisma: prisma as unknown as PrismaClient, state };
}

function createMockStorage() {
  const objects = new Map<string, Buffer>();
  const storage: StorageService = {
    isConfigured: () => true,
    uploadObject: async ({ key, body }) => {
      objects.set(key, body);
      return { publicUrl: `https://media.madhav.test/${key}` };
    },
    deleteObject: async (key) => {
      objects.delete(key);
    },
  };
  return { storage, objects };
}

function buildMultipartPng(filename: string, content: Buffer): { body: Buffer; contentType: string } {
  const boundary = '----TestBoundary12345';
  const header = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\n`
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    body: Buffer.concat([header, content, footer]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

describe('Public & Admin Business APIs', () => {
  let mock: ReturnType<typeof createBusinessMockPrisma>;
  let mockStorage: ReturnType<typeof createMockStorage>;
  let adminToken: string;

  beforeEach(async () => {
    mock = createBusinessMockPrisma();
    mockStorage = createMockStorage();
    adminToken = await signAccessToken(
      { sub: ADMIN_ID, email: 'jayeshbhai@madhav.test', role: 'ADMIN' },
      TEST_ENV.JWT_ACCESS_SECRET
    );
  });

  it('public endpoints accept valid enquiries/visits, enforce honeypot, and do not expose properties', async () => {
    const app = await buildApp({ env: TEST_ENV, prisma: mock.prisma, storage: mockStorage.storage });

    // No public property listings route
    const propsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/public/properties',
      headers: { 'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET },
    });
    expect(propsRes.statusCode).toBe(404);

    // Valid enquiry
    const enqRes = await app.inject({
      method: 'POST',
      url: '/api/v1/public/enquiries',
      headers: { 'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET },
      payload: {
        name: 'Amit',
        phone: '9876543210',
        requirement: 'Buy',
        message: 'Looking for 3 BHK in Vesu',
      },
    });
    expect(enqRes.statusCode).toBe(201);
    expect(mock.state.enquiries).toHaveLength(2);

    // Honeypot silently drops spam
    const spamRes = await app.inject({
      method: 'POST',
      url: '/api/v1/public/enquiries',
      headers: { 'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET },
      payload: {
        name: 'Bot',
        phone: '9876543210',
        message: 'Buy crypto',
        botField: 'http://spam.example',
      },
    });
    expect(spamRes.statusCode).toBe(201);
    expect(mock.state.enquiries).toHaveLength(2);

    // Valid site visit
    const visitRes = await app.inject({
      method: 'POST',
      url: '/api/v1/public/site-visits',
      headers: { 'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET },
      payload: {
        name: 'Neha',
        phone: '9825012345',
        preferred_date: '2027-02-01',
        preferred_time: '4:00 PM',
      },
    });
    expect(visitRes.statusCode).toBe(201);
    expect(mock.state.siteVisits).toHaveLength(2);

    // Approved-only testimonials
    const testRes = await app.inject({
      method: 'GET',
      url: '/api/v1/public/testimonials',
      headers: { 'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET },
    });
    expect(testRes.statusCode).toBe(200);
    expect(testRes.json().data).toHaveLength(1);
    expect(testRes.json().data[0].clientName).toBe('Client B');

    await app.close();
  });

  it('blocks unauthenticated access to all admin routes with 401', async () => {
    const app = await buildApp({ env: TEST_ENV, prisma: mock.prisma, storage: mockStorage.storage });

    for (const url of [
      '/api/v1/admin/dashboard',
      '/api/v1/admin/enquiries',
      '/api/v1/admin/properties',
      '/api/v1/admin/site-visits',
    ]) {
      const res = await app.inject({
        method: 'GET',
        url,
        headers: { 'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET },
      });
      expect(res.statusCode).toBe(401);
    }
    await app.close();
  });

  it('admin CRM, properties, testimonials, and areas CRUD work end-to-end', async () => {
    const app = await buildApp({ env: TEST_ENV, prisma: mock.prisma, storage: mockStorage.storage });
    const authHeaders = {
      'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
      authorization: `Bearer ${adminToken}`,
    };

    const dashRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/dashboard',
      headers: authHeaders,
    });
    expect(dashRes.statusCode).toBe(200);
    expect(dashRes.json()).toEqual({
      properties: 1,
      newEnquiries: 1,
      pendingSiteVisits: 1,
      testimonials: 2,
    });

    const patchEnq = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/enquiries/${ENQ_ID}`,
      headers: authHeaders,
      payload: { status: 'Follow-up', notes: 'Called client' },
    });
    expect(patchEnq.statusCode).toBe(200);
    expect(patchEnq.json().data.status).toBe('Follow-up');

    const dupProp = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/properties',
      headers: authHeaders,
      payload: {
        title: 'Dup',
        slug: 'skyline-residency',
        transaction_type: 'Buy',
        property_type: 'Apartment',
        location: 'Vesu',
        price: '1 Cr',
        area_sqft: '1800 sq.ft',
      },
    });
    expect(dupProp.statusCode).toBe(409);

    const patchTest = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/testimonials/${TESTIMONIAL_ID}`,
      headers: authHeaders,
      payload: { approved: true },
    });
    expect(patchTest.statusCode).toBe(200);
    expect(patchTest.json().data.approved).toBe(true);

    const addArea = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/areas',
      headers: authHeaders,
      payload: { name: 'Adajan', slug: 'adajan', featured: true },
    });
    expect(addArea.statusCode).toBe(201);

    await app.close();
  });

  it('validates magic bytes on R2 image upload and deletes R2 object on image deletion', async () => {
    const app = await buildApp({ env: TEST_ENV, prisma: mock.prisma, storage: mockStorage.storage });
    const authHeaders = {
      'x-proxy-secret': TEST_ENV.PROXY_SHARED_SECRET,
      authorization: `Bearer ${adminToken}`,
    };

    // Fake PNG (actually text) must be rejected
    const fakeMultipart = buildMultipartPng('evil.png', Buffer.from('not-a-real-png-file-at-all'));
    const badUpload = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/properties/${PROP_ID}/images`,
      headers: { ...authHeaders, 'content-type': fakeMultipart.contentType },
      payload: fakeMultipart.body,
    });
    expect(badUpload.statusCode).toBe(400);
    expect(mockStorage.objects.size).toBe(0);

    // Valid PNG magic bytes succeed
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const okMultipart = buildMultipartPng('photo.png', validPng);
    const okUpload = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/properties/${PROP_ID}/images`,
      headers: { ...authHeaders, 'content-type': okMultipart.contentType },
      payload: okMultipart.body,
    });
    expect(okUpload.statusCode).toBe(201);
    const uploaded = okUpload.json().data[0];
    expect(mockStorage.objects.has(uploaded.storagePath)).toBe(true);

    // Delete image removes from R2 and DB
    const delImg = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/properties/${PROP_ID}/images/${uploaded.id}`,
      headers: authHeaders,
    });
    expect(delImg.statusCode).toBe(200);
    expect(mockStorage.objects.size).toBe(0);
    expect(mock.state.propertyImages).toHaveLength(0);

    await app.close();
  });
});
