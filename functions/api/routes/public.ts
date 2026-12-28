import { z } from 'zod';
import { getSql, jsonResponse, type FunctionsEnv } from '../lib/db';
import { enforceRateLimit } from '../lib/rateLimit';

const uuidSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    'Invalid UUID'
  );

const phoneSchema = z
  .string()
  .trim()
  .min(10, 'Phone number must be at least 10 digits')
  .max(20)
  .refine((val) => {
    const digits = val.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) return false;
    return !/^(\d)\1+$/.test(digits);
  }, 'Invalid phone number');

const createEnquirySchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: phoneSchema,
  requirement: z.string().trim().max(64).optional(),
  message: z.string().trim().min(1).max(4000),
  property_id: uuidSchema.optional().nullable(),
  preferred_visit_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable(),
  botField: z.string().max(200).optional(),
});

const createSiteVisitSchema = z.object({
  property_id: uuidSchema.optional().nullable(),
  name: z.string().trim().min(1).max(120),
  phone: phoneSchema,
  preferred_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  preferred_time: z.string().trim().min(1).max(60),
  message: z.string().trim().max(2000).optional().nullable(),
  botField: z.string().max(200).optional(),
});

async function parseJsonBody(request: Request): Promise<unknown | null> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export async function handlePublicEnquiryCreate(
  request: Request,
  env: FunctionsEnv
): Promise<Response> {
  const rateLimited = await enforceRateLimit({
    request,
    env,
    scope: 'public_enquiry',
    max: 10,
    windowSeconds: 900,
  });
  if (rateLimited) return rateLimited;

  const raw = await parseJsonBody(request);
  if (raw === null) {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  const parsed = createEnquirySchema.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse(
      {
        error: 'Invalid enquiry data',
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  if (parsed.data.botField && parsed.data.botField.trim().length > 0) {
    return jsonResponse({ ok: true }, 201);
  }

  try {
    const sql = getSql(env);
    const rows = await sql`
      INSERT INTO enquiries (
        property_id,
        name,
        phone,
        requirement,
        message,
        preferred_visit_date,
        source,
        status
      )
      VALUES (
        ${parsed.data.property_id ?? null},
        ${parsed.data.name},
        ${parsed.data.phone},
        ${parsed.data.requirement ?? null},
        ${parsed.data.message},
        ${parsed.data.preferred_visit_date ?? null},
        'Website',
        'New'
      )
      RETURNING id, status
    `;

    return jsonResponse(
      {
        ok: true,
        id: rows[0]?.id,
        status: rows[0]?.status ?? 'New',
      },
      201
    );
  } catch {
    return jsonResponse({ error: 'Unable to save enquiry' }, 500);
  }
}

export async function handlePublicSiteVisitCreate(
  request: Request,
  env: FunctionsEnv
): Promise<Response> {
  const rateLimited = await enforceRateLimit({
    request,
    env,
    scope: 'public_site_visit',
    max: 10,
    windowSeconds: 900,
  });
  if (rateLimited) return rateLimited;

  const raw = await parseJsonBody(request);
  if (raw === null) {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  const parsed = createSiteVisitSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse(
      {
        error: 'Invalid site visit data',
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  if (parsed.data.botField && parsed.data.botField.trim().length > 0) {
    return jsonResponse({ ok: true }, 201);
  }

  try {
    const sql = getSql(env);
    const rows = await sql`
      INSERT INTO site_visits (
        property_id,
        name,
        phone,
        preferred_date,
        preferred_time,
        message,
        status
      )
      VALUES (
        ${parsed.data.property_id ?? null},
        ${parsed.data.name},
        ${parsed.data.phone},
        ${parsed.data.preferred_date},
        ${parsed.data.preferred_time},
        ${parsed.data.message ?? null},
        'Pending'
      )
      RETURNING id, status
    `;

    return jsonResponse(
      {
        ok: true,
        id: rows[0]?.id,
        status: rows[0]?.status ?? 'Pending',
      },
      201
    );
  } catch {
    return jsonResponse({ error: 'Unable to save site visit' }, 500);
  }
}

export async function handlePublicAreasList(env: FunctionsEnv): Promise<Response> {
  try {
    const sql = getSql(env);
    const data = await sql`
      SELECT id, name, slug, description, image_url, featured
      FROM areas
      ORDER BY name ASC
    `;
    return jsonResponse({ data }, 200);
  } catch {
    return jsonResponse({ error: 'Unable to fetch areas' }, 500);
  }
}

export async function handlePublicTestimonialsList(
  env: FunctionsEnv
): Promise<Response> {
  try {
    const sql = getSql(env);
    const data = await sql`
      SELECT id, client_name, role, review, rating, created_at
      FROM testimonials
      WHERE approved = true
      ORDER BY created_at DESC
    `;
    return jsonResponse({ data }, 200);
  } catch {
    return jsonResponse({ error: 'Unable to fetch testimonials' }, 500);
  }
}
