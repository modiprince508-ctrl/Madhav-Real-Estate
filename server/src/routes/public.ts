import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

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
  property_id: z.string().uuid().optional().nullable(),
  preferred_visit_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable(),
  botField: z.string().max(200).optional(),
});

const createSiteVisitSchema = z.object({
  property_id: z.string().uuid().optional().nullable(),
  name: z.string().trim().min(1).max(120),
  phone: phoneSchema,
  preferred_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  preferred_time: z.string().trim().min(1).max(60),
  message: z.string().trim().max(2000).optional().nullable(),
  botField: z.string().max(200).optional(),
});

export async function registerPublicRoutes(
  app: FastifyInstance,
  prisma: PrismaClient
): Promise<void> {
  // POST /api/v1/public/enquiries
  app.post(
    '/api/v1/public/enquiries',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '15 minutes',
        },
      },
    },
    async (request, reply) => {
      const parsed = createEnquirySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'Invalid enquiry data',
          details: parsed.error.flatten().fieldErrors,
        });
      }

      // Honeypot check: silently succeed without persisting spam
      if (parsed.data.botField && parsed.data.botField.trim().length > 0) {
        return reply.code(201).send({ ok: true });
      }

      const created = await prisma.enquiry.create({
        data: {
          propertyId: parsed.data.property_id ?? null,
          name: parsed.data.name,
          phone: parsed.data.phone,
          requirement: parsed.data.requirement ?? null,
          message: parsed.data.message,
          preferredVisitDate: parsed.data.preferred_visit_date
            ? new Date(`${parsed.data.preferred_visit_date}T00:00:00.000Z`)
            : null,
          source: 'Website',
          status: 'New',
        },
        select: { id: true, status: true, createdAt: true },
      });

      return reply.code(201).send({
        ok: true,
        id: created.id,
        status: created.status,
      });
    }
  );

  // POST /api/v1/public/site-visits
  app.post(
    '/api/v1/public/site-visits',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '15 minutes',
        },
      },
    },
    async (request, reply) => {
      const parsed = createSiteVisitSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'Invalid site visit data',
          details: parsed.error.flatten().fieldErrors,
        });
      }

      if (parsed.data.botField && parsed.data.botField.trim().length > 0) {
        return reply.code(201).send({ ok: true });
      }

      const created = await prisma.siteVisit.create({
        data: {
          propertyId: parsed.data.property_id ?? null,
          name: parsed.data.name,
          phone: parsed.data.phone,
          preferredDate: new Date(`${parsed.data.preferred_date}T00:00:00.000Z`),
          preferredTime: parsed.data.preferred_time,
          message: parsed.data.message ?? null,
          status: 'Pending',
        },
        select: { id: true, status: true, createdAt: true },
      });

      return reply.code(201).send({
        ok: true,
        id: created.id,
        status: created.status,
      });
    }
  );

  // GET /api/v1/public/areas
  app.get('/api/v1/public/areas', async (_request, reply) => {
    const areas = await prisma.area.findMany({
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        imageUrl: true,
        featured: true,
      },
    });
    return reply.code(200).send({ data: areas });
  });

  // GET /api/v1/public/testimonials (approved only)
  app.get('/api/v1/public/testimonials', async (_request, reply) => {
    const testimonials = await prisma.testimonial.findMany({
      where: { approved: true },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        clientName: true,
        role: true,
        review: true,
        rating: true,
        createdAt: true,
      },
    });
    return reply.code(200).send({ data: testimonials });
  });
}
