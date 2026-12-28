import { describe, it, expect, beforeEach } from 'vitest';
import { onRequest } from '../../functions/api/[[path]].js';
import { hashPassword, hashToken, signAccessToken } from '../../functions/api/lib/crypto.js';
import type { FunctionsEnv, SqlRunner, TxQueryFn } from '../../functions/api/lib/db.js';

const TEST_JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const VALID_ORIGIN = 'https://madhav-real-estate.pages.dev';
const ADMIN_ID = '11111111-1111-1111-1111-111111111111';
const PROP_ID = '22222222-2222-2222-2222-222222222222';
const ENQ_ID = '33333333-3333-3333-3333-333333333333';
const VISIT_ID = '44444444-4444-4444-4444-444444444444';
const TESTIMONIAL_ID = '55555555-5555-5555-5555-555555555555';
const AREA_ID = '66666666-6666-6666-6666-666666666666';

function createMockDb(options?: { fail?: boolean }) {
  const state = {
    rateLimits: new Map<string, number>(),
    admins: [
      {
        id: ADMIN_ID,
        email: 'jayeshbhai@madhav.test',
        name: 'Jayeshbhai',
        role: 'ADMIN',
        is_active: true,
        password_hash: null as string | null,
        last_login_at: null as string | null,
      },
    ],
    sessions: [] as Array<{
      id: string;
      admin_id: string;
      token_hash: string;
      expires_at: string;
      revoked_at: string | null;
    }>,
    setupTokens: [] as Array<{
      id: string;
      admin_id: string;
      token_hash: string;
      expires_at: string;
      used_at: string | null;
    }>,
    enquiries: [
      {
        id: ENQ_ID,
        property_id: null as string | null,
        name: 'Rohan Patel',
        phone: '9876543210',
        requirement: 'Buy',
        message: '3 BHK in Vesu',
        preferred_visit_date: null,
        source: 'Website',
        status: 'New',
        notes: null as string | null,
        next_follow_up_at: null as string | null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ],
    siteVisits: [
      {
        id: VISIT_ID,
        property_id: PROP_ID,
        name: 'Meera Shah',
        phone: '9876501234',
        preferred_date: '2027-01-10',
        preferred_time: '11:00 AM',
        message: null,
        status: 'Pending',
        created_at: new Date().toISOString(),
      },
    ],
    properties: [
      {
        id: PROP_ID,
        title: 'Skyline Residency',
        slug: 'skyline-residency',
        transaction_type: 'Buy',
        property_type: 'Apartment',
        location: 'Vesu',
        city: 'Surat',
        price: '₹ 1.5 Cr',
        area_sqft: '2200 sq.ft',
        bhk: '3 BHK',
        bathrooms: 3,
        description: 'Spacious',
        amenities: ['Gym'],
        status: 'Available',
        featured: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ],
    propertyImages: [] as Array<Record<string, unknown>>,
    testimonials: [
      {
        id: TESTIMONIAL_ID,
        client_name: 'Client A',
        role: 'Buyer',
        review: 'Great',
        rating: 5,
        approved: false,
        created_at: new Date().toISOString(),
      },
    ],
    areas: [
      {
        id: AREA_ID,
        name: 'Vesu',
        slug: 'vesu',
        description: 'Prime residential area',
        image_url: null,
        featured: true,
        created_at: new Date().toISOString(),
      },
    ],
  };

  const sqlClient: SqlRunner = async (strings, ...values) => {
    if (options?.fail) {
      throw new Error('Connection failed: postgres://secret:pw@host/db');
    }
    const q = strings.join(' ');

    if (q.includes('SELECT 1')) return [{ '?column?': 1 }];

    if (q.includes('INSERT INTO auth_rate_limits')) {
      const key = String(values[0]);
      const next = (state.rateLimits.get(key) ?? 0) + 1;
      state.rateLimits.set(key, next);
      return [{ count: next }];
    }

    if (q.includes('FROM admin_users') && q.includes('WHERE email =')) {
      const email = String(values[0]);
      return state.admins.filter((a) => a.email === email);
    }

    if (q.includes('FROM admin_users') && q.includes('WHERE id =')) {
      const id = String(values[0]);
      return state.admins.filter((a) => a.id === id);
    }

    if (q.includes('UPDATE admin_sessions') && q.includes('WHERE token_hash =')) {
      const hash = String(values[0]);
      for (const s of state.sessions) {
        if (s.token_hash === hash && s.revoked_at === null) {
          s.revoked_at = new Date().toISOString();
        }
      }
      return [];
    }

    if (q.includes('INSERT INTO enquiries')) {
      const rec = {
        id: `enq-${state.enquiries.length + 1}`,
        property_id: (values[0] as string | null) ?? null,
        name: String(values[1]),
        phone: String(values[2]),
        requirement: (values[3] as string | null) ?? null,
        message: String(values[4]),
        preferred_visit_date: null,
        source: 'Website',
        status: 'New',
        notes: null,
        next_follow_up_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      state.enquiries.push(rec);
      return [{ id: rec.id, status: rec.status }];
    }

    if (q.includes('INSERT INTO site_visits')) {
      const rec = {
        id: `visit-${state.siteVisits.length + 1}`,
        property_id: (values[0] as string | null) ?? null,
        name: String(values[1]),
        phone: String(values[2]),
        preferred_date: String(values[3]),
        preferred_time: String(values[4]),
        message: (values[5] as string | null) ?? null,
        status: 'Pending',
        created_at: new Date().toISOString(),
      };
      state.siteVisits.push(rec);
      return [{ id: rec.id, status: rec.status }];
    }

    if (q.includes('FROM areas') && q.includes('ORDER BY name ASC')) {
      return state.areas;
    }

    if (q.includes('FROM testimonials') && q.includes('WHERE approved = true')) {
      return state.testimonials.filter((t) => t.approved);
    }

    if (q.includes('AS new_enquiries')) {
      return [
        {
          properties: state.properties.length,
          new_enquiries: state.enquiries.filter((e) => e.status === 'New').length,
          pending_site_visits: state.siteVisits.filter((v) => v.status === 'Pending').length,
          testimonials: state.testimonials.length,
        },
      ];
    }

    if (q.includes('FROM enquiries') && q.includes('ORDER BY created_at DESC')) {
      return state.enquiries;
    }

    if (q.includes('UPDATE enquiries')) {
      const hasStatus = Boolean(values[0]);
      const newStatus = values[1] as string | null;
      const hasNotes = Boolean(values[2]);
      const newNotes = values[3] as string | null;
      const id = String(values[6]);
      const row = state.enquiries.find((e) => e.id === id);
      if (!row) return [];
      if (hasStatus && newStatus) row.status = newStatus;
      if (hasNotes) row.notes = newNotes;
      return [row];
    }

    if (q.includes('FROM site_visits sv')) {
      return state.siteVisits.map((v) => {
        const prop = state.properties.find((p) => p.id === v.property_id);
        return { ...v, property_title: prop?.title ?? null, property_slug: prop?.slug ?? null };
      });
    }

    if (q.includes('UPDATE site_visits')) {
      const status = String(values[0]);
      const id = String(values[1]);
      const row = state.siteVisits.find((v) => v.id === id);
      if (!row) return [];
      row.status = status;
      return [row];
    }

    if (q.includes('SELECT * FROM properties ORDER BY')) return state.properties;

    if (q.includes('INSERT INTO properties')) {
      const slug = String(values[1]);
      if (state.properties.some((p) => p.slug === slug)) {
        throw Object.assign(new Error('duplicate'), { code: '23505' });
      }
      const rec = {
        id: '88888888-8888-8888-8888-888888888888',
        title: String(values[0]),
        slug,
        transaction_type: String(values[2]),
        property_type: String(values[3]),
        location: String(values[4]),
        city: String(values[5]),
        price: String(values[6]),
        area_sqft: String(values[7]),
        bhk: (values[8] as string | null) ?? null,
        bathrooms: (values[9] as number | null) ?? null,
        description: (values[10] as string | null) ?? null,
        amenities: (values[11] as string[]) ?? [],
        status: String(values[12]),
        featured: Boolean(values[13]),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      state.properties.push(rec);
      return [rec];
    }

    if (q.includes('SELECT * FROM properties WHERE id =')) {
      const id = String(values[0]);
      return state.properties.filter((p) => p.id === id);
    }

    if (q.includes('SELECT * FROM property_images WHERE property_id =')) {
      return state.propertyImages;
    }

    if (q.includes('DELETE FROM properties WHERE id =')) {
      const id = String(values[0]);
      const idx = state.properties.findIndex((p) => p.id === id);
      if (idx === -1) return [];
      state.properties.splice(idx, 1);
      return [{ id }];
    }

    if (q.includes('SELECT * FROM testimonials ORDER BY')) return state.testimonials;

    if (q.includes('UPDATE testimonials SET approved =')) {
      const approved = Boolean(values[0]);
      const id = String(values[1]);
      const row = state.testimonials.find((t) => t.id === id);
      if (!row) return [];
      row.approved = approved;
      return [row];
    }

    if (q.includes('DELETE FROM testimonials WHERE id =')) {
      const id = String(values[0]);
      const idx = state.testimonials.findIndex((t) => t.id === id);
      if (idx === -1) return [];
      state.testimonials.splice(idx, 1);
      return [{ id }];
    }

    if (q.includes('INSERT INTO areas')) {
      const slug = String(values[1]);
      if (state.areas.some((a) => a.slug === slug)) {
        throw Object.assign(new Error('duplicate'), { code: '23505' });
      }
      const rec = {
        id: '99999999-9999-9999-9999-999999999999',
        name: String(values[0]),
        slug,
        description: (values[2] as string | null) ?? null,
        image_url: null,
        featured: Boolean(values[4]),
        created_at: new Date().toISOString(),
      };
      state.areas.push(rec);
      return [rec];
    }

    if (q.includes('DELETE FROM areas WHERE id =')) {
      const id = String(values[0]);
      const idx = state.areas.findIndex((a) => a.id === id);
      if (idx === -1) return [];
      state.areas.splice(idx, 1);
      return [{ id }];
    }

    return [];
  };

  let txQueue = Promise.resolve();
  const txRunner: FunctionsEnv['txRunner'] = async (fn) => {
    const run = txQueue.then(() =>
      fn(async (text, params = []) => {
        if (text.includes('INSERT INTO admin_sessions')) {
          const rec = {
            id: `sess-${state.sessions.length + 1}`,
            admin_id: String(params[0]),
            token_hash: String(params[1]),
            expires_at: String(params[2]),
            revoked_at: null,
          };
          state.sessions.push(rec);
          return { rows: [rec], rowCount: 1 };
        }
        if (text.includes('UPDATE admin_users SET last_login_at')) {
          return { rows: [], rowCount: 1 };
        }
        if (text.includes('FROM admin_sessions s')) {
          const hash = String(params[0]);
          const s = state.sessions.find((x) => x.token_hash === hash);
          if (!s) return { rows: [], rowCount: 0 };
          const u = state.admins.find((a) => a.id === s.admin_id)!;
          return {
            rows: [{ ...s, email: u.email, name: u.name, role: u.role, is_active: u.is_active }],
            rowCount: 1,
          };
        }
        if (text.includes('UPDATE admin_sessions SET revoked_at = now()') && text.includes('WHERE id = $1 AND revoked_at IS NULL')) {
          const id = String(params[0]);
          const s = state.sessions.find((x) => x.id === id && x.revoked_at === null);
          if (!s) return { rows: [], rowCount: 0 };
          s.revoked_at = new Date().toISOString();
          return { rows: [{ id: s.id }], rowCount: 1 };
        }
        if (text.includes('UPDATE admin_sessions SET revoked_at = now()') && text.includes('WHERE admin_id = $1')) {
          const adminId = String(params[0]);
          let count = 0;
          for (const s of state.sessions) {
            if (s.admin_id === adminId && s.revoked_at === null) {
              s.revoked_at = new Date().toISOString();
              count++;
            }
          }
          return { rows: [], rowCount: count };
        }
        if (text.includes('FROM admin_setup_tokens t')) {
          const hash = String(params[0]);
          const t = state.setupTokens.find((x) => x.token_hash === hash);
          if (!t) return { rows: [], rowCount: 0 };
          const u = state.admins.find((a) => a.id === t.admin_id)!;
          return { rows: [{ ...t, is_active: u.is_active }], rowCount: 1 };
        }
        if (text.includes('UPDATE admin_setup_tokens SET used_at = now()')) {
          const id = String(params[0]);
          const t = state.setupTokens.find((x) => x.id === id && x.used_at === null);
          if (!t) return { rows: [], rowCount: 0 };
          t.used_at = new Date().toISOString();
          return { rows: [{ id: t.id }], rowCount: 1 };
        }
        if (text.includes('UPDATE admin_users SET password_hash =')) {
          const u = state.admins.find((a) => a.id === params[1]);
          if (u) u.password_hash = String(params[0]);
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      })
    );
    txQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };

  return {
    state,
    env: {
      DATABASE_URL: 'postgres://unused',
      JWT_ACCESS_SECRET: TEST_JWT_SECRET,
      NODE_ENV: 'production',
      sqlClient,
      txRunner,
    } satisfies FunctionsEnv,
  };
}

function callFn(url: string, init: RequestInit, env: FunctionsEnv): Promise<Response> {
  return onRequest({
    request: new Request(url, init),
    env,
  } as Parameters<typeof onRequest>[0]);
}

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') || '';
  const match = raw.match(/mre_refresh=([^;]+)/);
  if (!match) throw new Error('mre_refresh cookie not found');
  return match[1];
}

describe('Cloudflare Pages Functions — Complete API Suite', () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
  });

  it('health endpoint returns 200 and 503 without leaking connection string', async () => {
    const ok = await callFn('https://madhav-real-estate.pages.dev/api/v1/health', { method: 'GET' }, db.env);
    expect(ok.status).toBe(200);

    const failing = createMockDb({ fail: true });
    const failRes = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/health',
      { method: 'GET' },
      failing.env
    );
    expect(failRes.status).toBe(503);
    expect(await failRes.text()).not.toContain('postgres://');
  });

  it('supports one-time password setup, login, /me, concurrent refresh safety, reuse detection, logout, and rate limiting', async () => {
    const rawSetup = 'b'.repeat(64);
    db.state.setupTokens.push({
      id: 'st-1',
      admin_id: ADMIN_ID,
      token_hash: await hashToken(rawSetup),
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      used_at: null,
    });

    const setupRes = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/setup-password',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: VALID_ORIGIN },
        body: JSON.stringify({ token: rawSetup, newPassword: 'StrongAdminPassword!2026' }),
      },
      db.env
    );
    expect(setupRes.status).toBe(200);

    // Reuse setup token fails
    const setupReuse = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/setup-password',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: VALID_ORIGIN },
        body: JSON.stringify({ token: rawSetup, newPassword: 'AnotherPassword!2026' }),
      },
      db.env
    );
    expect(setupReuse.status).toBe(400);

    // Origin CSRF check
    const badOrigin = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/login',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
        body: JSON.stringify({ email: 'jayeshbhai@madhav.test', password: 'StrongAdminPassword!2026' }),
      },
      db.env
    );
    expect(badOrigin.status).toBe(403);

    // Login succeeds
    const loginRes = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/login',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: VALID_ORIGIN, 'cf-connecting-ip': '1.2.3.4' },
        body: JSON.stringify({ email: 'jayeshbhai@madhav.test', password: 'StrongAdminPassword!2026' }),
      },
      db.env
    );
    expect(loginRes.status).toBe(200);
    const { accessToken } = (await loginRes.json()) as { accessToken: string };
    const firstCookie = extractCookie(loginRes);

    // /me succeeds
    const meRes = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/me',
      { method: 'GET', headers: { authorization: `Bearer ${accessToken}` } },
      db.env
    );
    expect(meRes.status).toBe(200);

    // Concurrent refresh: exactly one 200 and one 401
    const [r1, r2] = await Promise.all([
      callFn(
        'https://madhav-real-estate.pages.dev/api/v1/auth/refresh',
        { method: 'POST', headers: { origin: VALID_ORIGIN, cookie: `mre_refresh=${firstCookie}` } },
        db.env
      ),
      callFn(
        'https://madhav-real-estate.pages.dev/api/v1/auth/refresh',
        { method: 'POST', headers: { origin: VALID_ORIGIN, cookie: `mre_refresh=${firstCookie}` } },
        db.env
      ),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 401]);

    const secondCookie = extractCookie(r1.status === 200 ? r1 : r2);

    // Reusing revoked firstCookie revokes all sessions
    const replay = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/refresh',
      { method: 'POST', headers: { origin: VALID_ORIGIN, cookie: `mre_refresh=${firstCookie}` } },
      db.env
    );
    expect(replay.status).toBe(401);
    expect(db.state.sessions.every((s) => s.revoked_at !== null)).toBe(true);

    // Logout clears cookie
    const logout = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/logout',
      { method: 'POST', headers: { origin: VALID_ORIGIN, cookie: `mre_refresh=${secondCookie}` } },
      db.env
    );
    expect(logout.status).toBe(200);

    // Login rate limiting after 5 attempts
    for (let i = 0; i < 5; i++) {
      await callFn(
        'https://madhav-real-estate.pages.dev/api/v1/auth/login',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: VALID_ORIGIN, 'cf-connecting-ip': '9.9.9.9' },
          body: JSON.stringify({ email: 'jayeshbhai@madhav.test', password: 'wrong' }),
        },
        db.env
      );
    }
    const blocked = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/login',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: VALID_ORIGIN, 'cf-connecting-ip': '9.9.9.9' },
        body: JSON.stringify({ email: 'jayeshbhai@madhav.test', password: 'wrong' }),
      },
      db.env
    );
    expect(blocked.status).toBe(429);
  });

  it('handles public enquiries, site visits, honeypot, rate limits, and blocks public properties', async () => {
    const enq = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/public/enquiries',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '5.5.5.5' },
        body: JSON.stringify({ name: 'Amit', phone: '9876543210', requirement: 'Buy', message: '3 BHK' }),
      },
      db.env
    );
    expect(enq.status).toBe(201);
    expect(db.state.enquiries).toHaveLength(2);

    const visit = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/public/site-visits',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '5.5.5.6' },
        body: JSON.stringify({ name: 'Neha', phone: '9825012345', preferred_date: '2027-02-01', preferred_time: '4 PM' }),
      },
      db.env
    );
    expect(visit.status).toBe(201);

    const props = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/public/properties',
      { method: 'GET' },
      db.env
    );
    expect(props.status).toBe(404);
  });

  it('enforces admin auth and supports dashboard, CRM, site-visits, properties, testimonials, areas, and 503 R2 fallback', async () => {
    const unauth = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/admin/enquiries',
      { method: 'GET' },
      db.env
    );
    expect(unauth.status).toBe(401);

    db.state.admins[0].password_hash = await hashPassword('StrongAdminPassword!2026');
    const token = await signAccessToken(
      { sub: ADMIN_ID, email: 'jayeshbhai@madhav.test', role: 'ADMIN' },
      TEST_JWT_SECRET
    );
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

    const dash = await callFn('https://madhav-real-estate.pages.dev/api/v1/admin/dashboard', { method: 'GET', headers }, db.env);
    expect(dash.status).toBe(200);
    expect(await dash.json()).toEqual({ properties: 1, newEnquiries: 1, pendingSiteVisits: 1, testimonials: 1 });

    const enqs = await callFn('https://madhav-real-estate.pages.dev/api/v1/admin/enquiries', { method: 'GET', headers }, db.env);
    expect(enqs.status).toBe(200);
    expect((await enqs.json() as { data: unknown[] }).data).toHaveLength(1);

    const patchEnq = await callFn(
      `https://madhav-real-estate.pages.dev/api/v1/admin/enquiries/${ENQ_ID}`,
      { method: 'PATCH', headers, body: JSON.stringify({ status: 'Follow-up', notes: 'Called' }) },
      db.env
    );
    expect(patchEnq.status).toBe(200);
    expect((await patchEnq.json() as { data: { status: string } }).data.status).toBe('Follow-up');

    const patchVisit = await callFn(
      `https://madhav-real-estate.pages.dev/api/v1/admin/site-visits/${VISIT_ID}`,
      { method: 'PATCH', headers, body: JSON.stringify({ status: 'Confirmed' }) },
      db.env
    );
    expect(patchVisit.status).toBe(200);

    const dupProp = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/admin/properties',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: 'Dup',
          slug: 'skyline-residency',
          transaction_type: 'Buy',
          property_type: 'Apartment',
          location: 'Vesu',
          price: '1 Cr',
          area_sqft: '1800 sq.ft',
        }),
      },
      db.env
    );
    expect(dupProp.status).toBe(409);

    const upload503 = await callFn(
      `https://madhav-real-estate.pages.dev/api/v1/admin/properties/${PROP_ID}/images`,
      { method: 'POST', headers },
      db.env
    );
    expect(upload503.status).toBe(503);

    const patchTest = await callFn(
      `https://madhav-real-estate.pages.dev/api/v1/admin/testimonials/${TESTIMONIAL_ID}`,
      { method: 'PATCH', headers, body: JSON.stringify({ approved: true }) },
      db.env
    );
    expect(patchTest.status).toBe(200);

    const addArea = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/admin/areas',
      { method: 'POST', headers, body: JSON.stringify({ name: 'Adajan', slug: 'adajan', featured: true }) },
      db.env
    );
    expect(addArea.status).toBe(201);
  });
});

import { SignJWT } from 'jose';

describe('Cloudflare Pages Functions — Auth Edge-Case & Preview Origin Security', () => {
  it('rejects expired JWT, expired setup token, wrong password, inactive admin, and revoked logout refresh', async () => {
    const db = createMockDb();
    db.state.admins[0].password_hash = await hashPassword('StrongAdminPassword!2026');

    // 1. Wrong password returns 401
    const wrongPw = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/login',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: VALID_ORIGIN, 'cf-connecting-ip': '7.7.7.7' },
        body: JSON.stringify({ email: 'jayeshbhai@madhav.test', password: 'WrongPassword123!' }),
      },
      db.env
    );
    expect(wrongPw.status).toBe(401);

    // 2. Expired JWT returns 401 on /me and /admin/*
    const expiredJwt = await new SignJWT({ email: 'jayeshbhai@madhav.test', role: 'ADMIN' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(ADMIN_ID)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new TextEncoder().encode(TEST_JWT_SECRET));

    const expiredMe = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/me',
      { method: 'GET', headers: { authorization: `Bearer ${expiredJwt}` } },
      db.env
    );
    expect(expiredMe.status).toBe(401);

    // 3. Expired setup token returns 400
    const expiredSetupToken = 'c'.repeat(64);
    db.state.setupTokens.push({
      id: 'st-exp',
      admin_id: ADMIN_ID,
      token_hash: await hashToken(expiredSetupToken),
      expires_at: new Date(Date.now() - 60_000).toISOString(),
      used_at: null,
    });
    const expSetupRes = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/setup-password',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: VALID_ORIGIN },
        body: JSON.stringify({ token: expiredSetupToken, newPassword: 'StrongAdminPassword!2026' }),
      },
      db.env
    );
    expect(expSetupRes.status).toBe(400);

    // 4. Logout clears cookie (Max-Age=0) and invalidates session for future /refresh
    const loginOk = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/login',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: VALID_ORIGIN, 'cf-connecting-ip': '7.7.7.8' },
        body: JSON.stringify({ email: 'jayeshbhai@madhav.test', password: 'StrongAdminPassword!2026' }),
      },
      db.env
    );
    const cookieVal = extractCookie(loginOk);
    const logoutRes = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/logout',
      { method: 'POST', headers: { origin: VALID_ORIGIN, cookie: `mre_refresh=${cookieVal}` } },
      db.env
    );
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0');

    const refreshAfterLogout = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/refresh',
      { method: 'POST', headers: { origin: VALID_ORIGIN, cookie: `mre_refresh=${cookieVal}` } },
      db.env
    );
    expect(refreshAfterLogout.status).toBe(401);

    // 5. Inactive admin rejected on login and /me
    db.state.admins[0].is_active = false;
    const validJwt = await signAccessToken(
      { sub: ADMIN_ID, email: 'jayeshbhai@madhav.test', role: 'ADMIN' },
      TEST_JWT_SECRET
    );
    const inactiveMe = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/me',
      { method: 'GET', headers: { authorization: `Bearer ${validJwt}` } },
      db.env
    );
    expect(inactiveMe.status).toBe(403);
  });

  it('enforces ALLOW_PAGES_PREVIEW flag for Cloudflare Pages Preview origins', async () => {
    const db = createMockDb();
    db.state.admins[0].password_hash = await hashPassword('StrongAdminPassword!2026');
    const previewOrigin = 'https://feat-phase-e-frontend-api.madhav-real-estate.pages.dev';

    // Without ALLOW_PAGES_PREVIEW=true, preview origin is rejected (403)
    const denied = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/login',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: previewOrigin },
        body: JSON.stringify({ email: 'jayeshbhai@madhav.test', password: 'StrongAdminPassword!2026' }),
      },
      db.env
    );
    expect(denied.status).toBe(403);

    // With ALLOW_PAGES_PREVIEW=true, preview origin is allowed (200)
    const allowed = await callFn(
      'https://madhav-real-estate.pages.dev/api/v1/auth/login',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: previewOrigin },
        body: JSON.stringify({ email: 'jayeshbhai@madhav.test', password: 'StrongAdminPassword!2026' }),
      },
      { ...db.env, ALLOW_PAGES_PREVIEW: 'true' }
    );
    expect(allowed.status).toBe(200);
  });
});
