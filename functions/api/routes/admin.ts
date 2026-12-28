import { z } from 'zod';
import { getSql, jsonResponse, type FunctionsEnv } from '../lib/db';
import { requireAdmin } from '../lib/security';

const uuidSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    'Invalid UUID'
  );

const ENQUIRY_STATUSES = [
  'New',
  'Contacted',
  'Follow-up',
  'Visit Planned',
  'Converted',
  'Closed',
  'Not Interested',
] as const;

const updateEnquirySchema = z
  .object({
    status: z.enum(ENQUIRY_STATUSES).optional(),
    notes: z.string().max(10000).nullable().optional(),
    next_follow_up_at: z.string().datetime().nullable().optional(),
  })
  .refine(
    (d) =>
      d.status !== undefined ||
      d.notes !== undefined ||
      d.next_follow_up_at !== undefined,
    'At least one field must be provided'
  );

const updateSiteVisitSchema = z.object({
  status: z.enum(['Pending', 'Confirmed', 'Completed', 'Cancelled']),
});

const propertyBodySchema = z.object({
  title: z.string().trim().min(1).max(200),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid slug format'),
  transaction_type: z.enum(['Buy', 'Rent', 'Sell']),
  property_type: z.string().trim().min(1).max(100),
  location: z.string().trim().min(1).max(200),
  city: z.string().trim().min(1).max(100).default('Surat'),
  price: z.string().trim().min(1).max(100),
  area_sqft: z.string().trim().min(1).max(100),
  bhk: z.string().trim().max(50).nullable().optional(),
  bathrooms: z.number().int().min(0).max(50).nullable().optional(),
  description: z.string().max(10000).nullable().optional(),
  amenities: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
  status: z.enum(['Draft', 'Available', 'Sold', 'Rented']).default('Draft'),
  featured: z.boolean().default(false),
});

const updateTestimonialSchema = z.object({
  approved: z.boolean(),
});

const createAreaSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid slug format'),
  description: z.string().max(2000).nullable().optional(),
  image_url: z.string().url().nullable().optional(),
  featured: z.boolean().default(false),
});

async function parseJsonBody(request: Request): Promise<unknown | null> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function isPgUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === '23505'
  );
}

export async function handleAdminRoute(
  request: Request,
  env: FunctionsEnv,
  pathname: string,
  url: URL
): Promise<Response | null> {
  if (!pathname.startsWith('/api/v1/admin/')) return null;

  const auth = await requireAdmin(request, env);
  if ('errorResponse' in auth) return auth.errorResponse;

  const method = request.method.toUpperCase();
  const sql = getSql(env);

  // GET /api/v1/admin/dashboard
  if (method === 'GET' && pathname === '/api/v1/admin/dashboard') {
    const rows = await sql`
      SELECT
        (SELECT count(*)::int FROM properties) AS properties,
        (SELECT count(*)::int FROM enquiries WHERE status = 'New') AS new_enquiries,
        (SELECT count(*)::int FROM site_visits WHERE status = 'Pending') AS pending_site_visits,
        (SELECT count(*)::int FROM testimonials) AS testimonials
    `;
    const r = rows[0] ?? {};
    return jsonResponse({
      properties: Number(r.properties ?? 0),
      newEnquiries: Number(r.new_enquiries ?? 0),
      pendingSiteVisits: Number(r.pending_site_visits ?? 0),
      testimonials: Number(r.testimonials ?? 0),
    });
  }

  // GET /api/v1/admin/enquiries
  if (method === 'GET' && pathname === '/api/v1/admin/enquiries') {
    const status = url.searchParams.get('status');
    const intent = url.searchParams.get('intent');
    const q = url.searchParams.get('q')?.trim() || '';

    const data = await sql`
      SELECT id, property_id, name, phone, requirement, message,
             preferred_visit_date, source, status, notes,
             next_follow_up_at, created_at, updated_at
      FROM enquiries
      WHERE (${!status || status === 'All'}::boolean OR status = ${status})
        AND (${!intent || intent === 'All'}::boolean OR requirement = ${intent})
        AND (
          ${!q}::boolean
          OR name ILIKE ${`%${q}%`}
          OR phone LIKE ${`%${q}%`}
          OR message ILIKE ${`%${q}%`}
        )
      ORDER BY created_at DESC
    `;
    return jsonResponse({ data });
  }

  // PATCH /api/v1/admin/enquiries/:id
  const enqMatch = pathname.match(/^\/api\/v1\/admin\/enquiries\/([^/]+)$/);
  if (method === 'PATCH' && enqMatch) {
    const id = enqMatch[1];
    if (!uuidSchema.safeParse(id).success) {
      return jsonResponse({ error: 'Invalid enquiry ID' }, 400);
    }

    const raw = await parseJsonBody(request);
    const parsed = updateEnquirySchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse(
        { error: 'Invalid update payload', details: parsed.error.flatten().fieldErrors },
        400
      );
    }

    const hasStatus = parsed.data.status !== undefined;
    const hasNotes = parsed.data.notes !== undefined;
    const hasFollowUp = parsed.data.next_follow_up_at !== undefined;

    const rows = await sql`
      UPDATE enquiries
      SET
        status = CASE WHEN ${hasStatus} THEN ${parsed.data.status ?? null} ELSE status END,
        notes = CASE WHEN ${hasNotes} THEN ${parsed.data.notes ?? null} ELSE notes END,
        next_follow_up_at = CASE WHEN ${hasFollowUp} THEN ${parsed.data.next_follow_up_at ?? null}::timestamptz ELSE next_follow_up_at END
      WHERE id = ${id}
      RETURNING id, property_id, name, phone, requirement, message,
                preferred_visit_date, source, status, notes,
                next_follow_up_at, created_at, updated_at
    `;
    if (rows.length === 0) return jsonResponse({ error: 'Enquiry not found' }, 404);
    return jsonResponse({ data: rows[0] });
  }

  // GET /api/v1/admin/site-visits
  if (method === 'GET' && pathname === '/api/v1/admin/site-visits') {
    const rows = await sql`
      SELECT sv.id, sv.property_id, sv.name, sv.phone,
             sv.preferred_date, sv.preferred_time, sv.message,
             sv.status, sv.created_at,
             p.title AS property_title, p.slug AS property_slug
      FROM site_visits sv
      LEFT JOIN properties p ON p.id = sv.property_id
      ORDER BY sv.created_at DESC
    `;
    const data = rows.map((r) => ({
      id: r.id,
      property_id: r.property_id,
      name: r.name,
      phone: r.phone,
      preferred_date: r.preferred_date,
      preferred_time: r.preferred_time,
      message: r.message,
      status: r.status,
      created_at: r.created_at,
      properties: r.property_title
        ? { title: r.property_title, slug: r.property_slug }
        : null,
    }));
    return jsonResponse({ data });
  }

  // PATCH /api/v1/admin/site-visits/:id
  const visitMatch = pathname.match(/^\/api\/v1\/admin\/site-visits\/([^/]+)$/);
  if (method === 'PATCH' && visitMatch) {
    const id = visitMatch[1];
    if (!uuidSchema.safeParse(id).success) {
      return jsonResponse({ error: 'Invalid site visit ID' }, 400);
    }
    const raw = await parseJsonBody(request);
    const parsed = updateSiteVisitSchema.safeParse(raw);
    if (!parsed.success) return jsonResponse({ error: 'Invalid status' }, 400);

    const rows = await sql`
      UPDATE site_visits SET status = ${parsed.data.status}
      WHERE id = ${id}
      RETURNING *
    `;
    if (rows.length === 0) return jsonResponse({ error: 'Site visit not found' }, 404);
    return jsonResponse({ data: rows[0] });
  }

  // GET /api/v1/admin/properties
  if (method === 'GET' && pathname === '/api/v1/admin/properties') {
    const data = await sql`SELECT * FROM properties ORDER BY created_at DESC`;
    return jsonResponse({ data });
  }

  // POST /api/v1/admin/properties
  if (method === 'POST' && pathname === '/api/v1/admin/properties') {
    const raw = await parseJsonBody(request);
    const parsed = propertyBodySchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse(
        { error: 'Invalid property payload', details: parsed.error.flatten().fieldErrors },
        400
      );
    }
    const d = parsed.data;
    try {
      const rows = await sql`
        INSERT INTO properties (
          title, slug, transaction_type, property_type, location, city,
          price, area_sqft, bhk, bathrooms, description, amenities, status, featured
        )
        VALUES (
          ${d.title}, ${d.slug}, ${d.transaction_type}, ${d.property_type}, ${d.location}, ${d.city},
          ${d.price}, ${d.area_sqft}, ${d.bhk ?? null}, ${d.bathrooms ?? null},
          ${d.description ?? null}, ${d.amenities}, ${d.status}, ${d.featured}
        )
        RETURNING *
      `;
      return jsonResponse({ data: rows[0] }, 201);
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        return jsonResponse({ error: 'Property slug already exists' }, 409);
      }
      throw err;
    }
  }

  // POST /api/v1/admin/properties/:id/images -> graceful 503 while R2 is disabled
  const imgUploadMatch = pathname.match(/^\/api\/v1\/admin\/properties\/([^/]+)\/images$/);
  if (method === 'POST' && imgUploadMatch) {
    if (!uuidSchema.safeParse(imgUploadMatch[1]).success) {
      return jsonResponse({ error: 'Invalid property ID' }, 400);
    }
    return jsonResponse({ error: 'Object storage is not configured' }, 503);
  }

  // DELETE /api/v1/admin/properties/:id/images/:imageId
  const imgDeleteMatch = pathname.match(
    /^\/api\/v1\/admin\/properties\/([^/]+)\/images\/([^/]+)$/
  );
  if (method === 'DELETE' && imgDeleteMatch) {
    const [, propId, imageId] = imgDeleteMatch;
    if (!uuidSchema.safeParse(propId).success || !uuidSchema.safeParse(imageId).success) {
      return jsonResponse({ error: 'Invalid ID' }, 400);
    }
    const rows = await sql`
      DELETE FROM property_images
      WHERE id = ${imageId} AND property_id = ${propId}
      RETURNING id
    `;
    if (rows.length === 0) return jsonResponse({ error: 'Image not found' }, 404);
    return jsonResponse({ ok: true });
  }

  // GET / PATCH / DELETE /api/v1/admin/properties/:id
  const propMatch = pathname.match(/^\/api\/v1\/admin\/properties\/([^/]+)$/);
  if (propMatch) {
    const id = propMatch[1];
    if (!uuidSchema.safeParse(id).success) {
      return jsonResponse({ error: 'Invalid property ID' }, 400);
    }

    if (method === 'GET') {
      const props = await sql`SELECT * FROM properties WHERE id = ${id} LIMIT 1`;
      if (props.length === 0) return jsonResponse({ error: 'Property not found' }, 404);
      const images = await sql`
        SELECT * FROM property_images WHERE property_id = ${id} ORDER BY display_order ASC
      `;
      return jsonResponse({ data: { ...props[0], property_images: images } });
    }

    if (method === 'PATCH') {
      const raw = await parseJsonBody(request);
      const parsed = propertyBodySchema.partial().safeParse(raw);
      if (!parsed.success) {
        return jsonResponse(
          { error: 'Invalid property payload', details: parsed.error.flatten().fieldErrors },
          400
        );
      }
      const d = parsed.data;
      try {
        const rows = await sql`
          UPDATE properties SET
            title = COALESCE(${d.title ?? null}, title),
            slug = COALESCE(${d.slug ?? null}, slug),
            transaction_type = COALESCE(${d.transaction_type ?? null}, transaction_type),
            property_type = COALESCE(${d.property_type ?? null}, property_type),
            location = COALESCE(${d.location ?? null}, location),
            city = COALESCE(${d.city ?? null}, city),
            price = COALESCE(${d.price ?? null}, price),
            area_sqft = COALESCE(${d.area_sqft ?? null}, area_sqft),
            bhk = CASE WHEN ${d.bhk !== undefined} THEN ${d.bhk ?? null} ELSE bhk END,
            bathrooms = CASE WHEN ${d.bathrooms !== undefined} THEN ${d.bathrooms ?? null}::int ELSE bathrooms END,
            description = CASE WHEN ${d.description !== undefined} THEN ${d.description ?? null} ELSE description END,
            amenities = CASE WHEN ${d.amenities !== undefined} THEN ${d.amenities ?? []}::text[] ELSE amenities END,
            status = COALESCE(${d.status ?? null}, status),
            featured = COALESCE(${d.featured ?? null}::boolean, featured),
            updated_at = now()
          WHERE id = ${id}
          RETURNING *
        `;
        if (rows.length === 0) return jsonResponse({ error: 'Property not found' }, 404);
        return jsonResponse({ data: rows[0] });
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          return jsonResponse({ error: 'Property slug already exists' }, 409);
        }
        throw err;
      }
    }

    if (method === 'DELETE') {
      const rows = await sql`DELETE FROM properties WHERE id = ${id} RETURNING id`;
      if (rows.length === 0) return jsonResponse({ error: 'Property not found' }, 404);
      return jsonResponse({ ok: true });
    }
  }

  // GET /api/v1/admin/testimonials
  if (method === 'GET' && pathname === '/api/v1/admin/testimonials') {
    const data = await sql`SELECT * FROM testimonials ORDER BY created_at DESC`;
    return jsonResponse({ data });
  }

  // PATCH / DELETE /api/v1/admin/testimonials/:id
  const testMatch = pathname.match(/^\/api\/v1\/admin\/testimonials\/([^/]+)$/);
  if (testMatch) {
    const id = testMatch[1];
    if (!uuidSchema.safeParse(id).success) {
      return jsonResponse({ error: 'Invalid testimonial ID' }, 400);
    }

    if (method === 'PATCH') {
      const raw = await parseJsonBody(request);
      const parsed = updateTestimonialSchema.safeParse(raw);
      if (!parsed.success) return jsonResponse({ error: 'Invalid payload' }, 400);

      const rows = await sql`
        UPDATE testimonials SET approved = ${parsed.data.approved}
        WHERE id = ${id}
        RETURNING *
      `;
      if (rows.length === 0) return jsonResponse({ error: 'Testimonial not found' }, 404);
      return jsonResponse({ data: rows[0] });
    }

    if (method === 'DELETE') {
      const rows = await sql`DELETE FROM testimonials WHERE id = ${id} RETURNING id`;
      if (rows.length === 0) return jsonResponse({ error: 'Testimonial not found' }, 404);
      return jsonResponse({ ok: true });
    }
  }

  // GET / POST /api/v1/admin/areas
  if (method === 'GET' && pathname === '/api/v1/admin/areas') {
    const data = await sql`SELECT * FROM areas ORDER BY name ASC`;
    return jsonResponse({ data });
  }

  if (method === 'POST' && pathname === '/api/v1/admin/areas') {
    const raw = await parseJsonBody(request);
    const parsed = createAreaSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse(
        { error: 'Invalid area payload', details: parsed.error.flatten().fieldErrors },
        400
      );
    }
    const d = parsed.data;
    try {
      const rows = await sql`
        INSERT INTO areas (name, slug, description, image_url, featured)
        VALUES (${d.name}, ${d.slug}, ${d.description ?? null}, ${d.image_url ?? null}, ${d.featured})
        RETURNING *
      `;
      return jsonResponse({ data: rows[0] }, 201);
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        return jsonResponse({ error: 'Area slug already exists' }, 409);
      }
      throw err;
    }
  }

  // DELETE /api/v1/admin/areas/:id
  const areaMatch = pathname.match(/^\/api\/v1\/admin\/areas\/([^/]+)$/);
  if (method === 'DELETE' && areaMatch) {
    const id = areaMatch[1];
    if (!uuidSchema.safeParse(id).success) {
      return jsonResponse({ error: 'Invalid area ID' }, 400);
    }
    const rows = await sql`DELETE FROM areas WHERE id = ${id} RETURNING id`;
    if (rows.length === 0) return jsonResponse({ error: 'Area not found' }, 404);
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ error: 'Not Found' }, 404);
}
