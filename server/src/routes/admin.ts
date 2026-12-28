import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppEnv } from '../config/env.js';
import { validateImageMagicBytes, type StorageService } from '../lib/r2.js';
import { createRequireAdmin } from '../middleware/requireAdmin.js';

const uuidParamSchema = z.object({
  id: z.string().uuid(),
});

const imageParamSchema = z.object({
  id: z.string().uuid(),
  imageId: z.string().uuid(),
});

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

function isPrismaErrorCode(err: unknown, code: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === code
  );
}

export async function registerAdminRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  env: AppEnv,
  storage: StorageService
): Promise<void> {
  const requireAdmin = createRequireAdmin(prisma, env.JWT_ACCESS_SECRET);

  app.register(async (adminApp) => {
    adminApp.addHook('preHandler', requireAdmin);

    // GET /api/v1/admin/dashboard
    adminApp.get('/api/v1/admin/dashboard', async (_request, reply) => {
      const [properties, newEnquiries, pendingSiteVisits, testimonials] =
        await Promise.all([
          prisma.property.count(),
          prisma.enquiry.count({ where: { status: 'New' } }),
          prisma.siteVisit.count({ where: { status: 'Pending' } }),
          prisma.testimonial.count(),
        ]);

      return reply.code(200).send({
        properties,
        newEnquiries,
        pendingSiteVisits,
        testimonials,
      });
    });

    // GET /api/v1/admin/enquiries
    adminApp.get('/api/v1/admin/enquiries', async (request, reply) => {
      const query = request.query as {
        status?: string;
        intent?: string;
        q?: string;
      };

      const where: Record<string, unknown> = {};
      if (query.status && query.status !== 'All') {
        where.status = query.status;
      }
      if (query.intent && query.intent !== 'All') {
        where.requirement = query.intent;
      }
      if (query.q && query.q.trim()) {
        const term = query.q.trim();
        where.OR = [
          { name: { contains: term, mode: 'insensitive' } },
          { phone: { contains: term } },
          { message: { contains: term, mode: 'insensitive' } },
        ];
      }

      const data = await prisma.enquiry.findMany({
        where,
        orderBy: { createdAt: 'desc' },
      });

      return reply.code(200).send({ data });
    });

    // PATCH /api/v1/admin/enquiries/:id
    adminApp.patch('/api/v1/admin/enquiries/:id', async (request, reply) => {
      const params = uuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: 'Invalid enquiry ID' });
      }

      const body = updateEnquirySchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          error: 'Invalid update payload',
          details: body.error.flatten().fieldErrors,
        });
      }

      const updateData: Record<string, unknown> = {};
      if (body.data.status !== undefined) updateData.status = body.data.status;
      if (body.data.notes !== undefined) updateData.notes = body.data.notes;
      if (body.data.next_follow_up_at !== undefined) {
        updateData.nextFollowUpAt = body.data.next_follow_up_at
          ? new Date(body.data.next_follow_up_at)
          : null;
      }

      try {
        const updated = await prisma.enquiry.update({
          where: { id: params.data.id },
          data: updateData,
        });
        return reply.code(200).send({ data: updated });
      } catch (err) {
        if (isPrismaErrorCode(err, 'P2025')) {
          return reply.code(404).send({ error: 'Enquiry not found' });
        }
        throw err;
      }
    });

    // GET /api/v1/admin/site-visits
    adminApp.get('/api/v1/admin/site-visits', async (_request, reply) => {
      const data = await prisma.siteVisit.findMany({
        include: {
          property: { select: { title: true, slug: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
      return reply.code(200).send({ data });
    });

    // PATCH /api/v1/admin/site-visits/:id
    adminApp.patch('/api/v1/admin/site-visits/:id', async (request, reply) => {
      const params = uuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: 'Invalid site visit ID' });
      }

      const body = updateSiteVisitSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: 'Invalid status' });
      }

      try {
        const updated = await prisma.siteVisit.update({
          where: { id: params.data.id },
          data: { status: body.data.status },
        });
        return reply.code(200).send({ data: updated });
      } catch (err) {
        if (isPrismaErrorCode(err, 'P2025')) {
          return reply.code(404).send({ error: 'Site visit not found' });
        }
        throw err;
      }
    });

    // GET /api/v1/admin/properties
    adminApp.get('/api/v1/admin/properties', async (_request, reply) => {
      const data = await prisma.property.findMany({
        orderBy: { createdAt: 'desc' },
      });
      return reply.code(200).send({ data });
    });

    // GET /api/v1/admin/properties/:id
    adminApp.get('/api/v1/admin/properties/:id', async (request, reply) => {
      const params = uuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: 'Invalid property ID' });
      }

      const property = await prisma.property.findUnique({
        where: { id: params.data.id },
        include: {
          images: { orderBy: { displayOrder: 'asc' } },
        },
      });

      if (!property) {
        return reply.code(404).send({ error: 'Property not found' });
      }
      return reply.code(200).send({ data: property });
    });

    // POST /api/v1/admin/properties
    adminApp.post('/api/v1/admin/properties', async (request, reply) => {
      const body = propertyBodySchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          error: 'Invalid property payload',
          details: body.error.flatten().fieldErrors,
        });
      }

      try {
        const created = await prisma.property.create({
          data: {
            title: body.data.title,
            slug: body.data.slug,
            transactionType: body.data.transaction_type,
            propertyType: body.data.property_type,
            location: body.data.location,
            city: body.data.city,
            price: body.data.price,
            areaSqft: body.data.area_sqft,
            bhk: body.data.bhk ?? null,
            bathrooms: body.data.bathrooms ?? null,
            description: body.data.description ?? null,
            amenities: body.data.amenities,
            status: body.data.status,
            featured: body.data.featured,
          },
        });
        return reply.code(201).send({ data: created });
      } catch (err) {
        if (isPrismaErrorCode(err, 'P2002')) {
          return reply.code(409).send({ error: 'Property slug already exists' });
        }
        throw err;
      }
    });

    // PATCH /api/v1/admin/properties/:id
    adminApp.patch('/api/v1/admin/properties/:id', async (request, reply) => {
      const params = uuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: 'Invalid property ID' });
      }

      const body = propertyBodySchema.partial().safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          error: 'Invalid property payload',
          details: body.error.flatten().fieldErrors,
        });
      }

      const d = body.data;
      const updateData: Record<string, unknown> = {};
      if (d.title !== undefined) updateData.title = d.title;
      if (d.slug !== undefined) updateData.slug = d.slug;
      if (d.transaction_type !== undefined) updateData.transactionType = d.transaction_type;
      if (d.property_type !== undefined) updateData.propertyType = d.property_type;
      if (d.location !== undefined) updateData.location = d.location;
      if (d.city !== undefined) updateData.city = d.city;
      if (d.price !== undefined) updateData.price = d.price;
      if (d.area_sqft !== undefined) updateData.areaSqft = d.area_sqft;
      if (d.bhk !== undefined) updateData.bhk = d.bhk;
      if (d.bathrooms !== undefined) updateData.bathrooms = d.bathrooms;
      if (d.description !== undefined) updateData.description = d.description;
      if (d.amenities !== undefined) updateData.amenities = d.amenities;
      if (d.status !== undefined) updateData.status = d.status;
      if (d.featured !== undefined) updateData.featured = d.featured;

      try {
        const updated = await prisma.property.update({
          where: { id: params.data.id },
          data: updateData,
        });
        return reply.code(200).send({ data: updated });
      } catch (err) {
        if (isPrismaErrorCode(err, 'P2025')) {
          return reply.code(404).send({ error: 'Property not found' });
        }
        if (isPrismaErrorCode(err, 'P2002')) {
          return reply.code(409).send({ error: 'Property slug already exists' });
        }
        throw err;
      }
    });

    // DELETE /api/v1/admin/properties/:id
    adminApp.delete('/api/v1/admin/properties/:id', async (request, reply) => {
      const params = uuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: 'Invalid property ID' });
      }

      const property = await prisma.property.findUnique({
        where: { id: params.data.id },
        include: { images: { select: { storagePath: true } } },
      });

      if (!property) {
        return reply.code(404).send({ error: 'Property not found' });
      }

      await prisma.property.delete({ where: { id: params.data.id } });

      if (storage.isConfigured() && property.images.length > 0) {
        await Promise.allSettled(
          property.images.map((img) => storage.deleteObject(img.storagePath))
        );
      }

      return reply.code(200).send({ ok: true });
    });

    // POST /api/v1/admin/properties/:id/images
    adminApp.post(
      '/api/v1/admin/properties/:id/images',
      async (request, reply) => {
        const params = uuidParamSchema.safeParse(request.params);
        if (!params.success) {
          return reply.code(400).send({ error: 'Invalid property ID' });
        }

        if (!storage.isConfigured()) {
          return reply.code(503).send({ error: 'Object storage is not configured' });
        }

        const property = await prisma.property.findUnique({
          where: { id: params.data.id },
          include: { images: { select: { displayOrder: true } } },
        });
        if (!property) {
          return reply.code(404).send({ error: 'Property not found' });
        }

        const parts = request.files();
        let nextOrder =
          property.images.reduce((max, img) => Math.max(max, img.displayOrder), -1) + 1;
        const uploadedRecords = [];

        for await (const part of parts) {
          const buffer = await part.toBuffer();
          const validated = validateImageMagicBytes(buffer);
          if (!validated) {
            return reply.code(400).send({
              error: 'Unsupported or invalid image format (only JPEG, PNG, WebP allowed)',
            });
          }

          const key = `properties/${property.id}/${crypto.randomUUID()}.${validated.extension}`;
          const { publicUrl } = await storage.uploadObject({
            key,
            body: buffer,
            contentType: validated.mimeType,
          });

          try {
            const record = await prisma.propertyImage.create({
              data: {
                propertyId: property.id,
                storagePath: key,
                publicUrl,
                displayOrder: nextOrder++,
              },
            });
            uploadedRecords.push(record);
          } catch (err) {
            // Best-effort R2 cleanup if DB insert fails
            await storage.deleteObject(key).catch(() => undefined);
            throw err;
          }
        }

        if (uploadedRecords.length === 0) {
          return reply.code(400).send({ error: 'No image files provided' });
        }

        return reply.code(201).send({ data: uploadedRecords });
      }
    );

    // DELETE /api/v1/admin/properties/:id/images/:imageId
    adminApp.delete(
      '/api/v1/admin/properties/:id/images/:imageId',
      async (request, reply) => {
        const params = imageParamSchema.safeParse(request.params);
        if (!params.success) {
          return reply.code(400).send({ error: 'Invalid ID' });
        }

        const image = await prisma.propertyImage.findFirst({
          where: { id: params.data.imageId, propertyId: params.data.id },
        });
        if (!image) {
          return reply.code(404).send({ error: 'Image not found' });
        }

        if (storage.isConfigured()) {
          await storage.deleteObject(image.storagePath);
        }

        await prisma.propertyImage.delete({ where: { id: image.id } });
        return reply.code(200).send({ ok: true });
      }
    );

    // GET /api/v1/admin/testimonials
    adminApp.get('/api/v1/admin/testimonials', async (_request, reply) => {
      const data = await prisma.testimonial.findMany({
        orderBy: { createdAt: 'desc' },
      });
      return reply.code(200).send({ data });
    });

    // PATCH /api/v1/admin/testimonials/:id
    adminApp.patch('/api/v1/admin/testimonials/:id', async (request, reply) => {
      const params = uuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: 'Invalid testimonial ID' });
      }

      const body = updateTestimonialSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: 'Invalid payload' });
      }

      try {
        const updated = await prisma.testimonial.update({
          where: { id: params.data.id },
          data: { approved: body.data.approved },
        });
        return reply.code(200).send({ data: updated });
      } catch (err) {
        if (isPrismaErrorCode(err, 'P2025')) {
          return reply.code(404).send({ error: 'Testimonial not found' });
        }
        throw err;
      }
    });

    // DELETE /api/v1/admin/testimonials/:id
    adminApp.delete('/api/v1/admin/testimonials/:id', async (request, reply) => {
      const params = uuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: 'Invalid testimonial ID' });
      }

      try {
        await prisma.testimonial.delete({ where: { id: params.data.id } });
        return reply.code(200).send({ ok: true });
      } catch (err) {
        if (isPrismaErrorCode(err, 'P2025')) {
          return reply.code(404).send({ error: 'Testimonial not found' });
        }
        throw err;
      }
    });

    // GET /api/v1/admin/areas
    adminApp.get('/api/v1/admin/areas', async (_request, reply) => {
      const data = await prisma.area.findMany({
        orderBy: { name: 'asc' },
      });
      return reply.code(200).send({ data });
    });

    // POST /api/v1/admin/areas
    adminApp.post('/api/v1/admin/areas', async (request, reply) => {
      const body = createAreaSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          error: 'Invalid area payload',
          details: body.error.flatten().fieldErrors,
        });
      }

      try {
        const created = await prisma.area.create({
          data: {
            name: body.data.name,
            slug: body.data.slug,
            description: body.data.description ?? null,
            imageUrl: body.data.image_url ?? null,
            featured: body.data.featured,
          },
        });
        return reply.code(201).send({ data: created });
      } catch (err) {
        if (isPrismaErrorCode(err, 'P2002')) {
          return reply.code(409).send({ error: 'Area slug already exists' });
        }
        throw err;
      }
    });

    // DELETE /api/v1/admin/areas/:id
    adminApp.delete('/api/v1/admin/areas/:id', async (request, reply) => {
      const params = uuidParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: 'Invalid area ID' });
      }

      try {
        await prisma.area.delete({ where: { id: params.data.id } });
        return reply.code(200).send({ ok: true });
      } catch (err) {
        if (isPrismaErrorCode(err, 'P2025')) {
          return reply.code(404).send({ error: 'Area not found' });
        }
        throw err;
      }
    });
  });
}
