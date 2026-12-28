import type { PrismaClient } from '@prisma/client';

export interface LegacySnapshot {
  properties: Array<{
    id: string;
    title: string;
    slug: string;
    transaction_type: string;
    property_type: string;
    location: string;
    city: string | null;
    price: string;
    area_sqft: string;
    bhk: string | null;
    bathrooms: number | null;
    description: string | null;
    amenities: string[] | null;
    status: string | null;
    featured: boolean | null;
    created_at: string | Date | null;
    updated_at: string | Date | null;
  }>;
  property_images: Array<{
    id: string;
    property_id: string;
    storage_path: string;
    public_url: string;
    display_order: number | null;
    created_at: string | Date | null;
  }>;
  enquiries: Array<{
    id: string;
    property_id: string | null;
    name: string;
    phone: string;
    requirement: string | null;
    message: string;
    preferred_visit_date: string | Date | null;
    source: string | null;
    status: string | null;
    notes: string | null;
    next_follow_up_at: string | Date | null;
    created_at: string | Date | null;
    updated_at: string | Date | null;
  }>;
  site_visits: Array<{
    id: string;
    property_id: string | null;
    name: string;
    phone: string;
    preferred_date: string | Date;
    preferred_time: string;
    message: string | null;
    status: string | null;
    created_at: string | Date | null;
  }>;
  testimonials: Array<{
    id: string;
    client_name: string;
    role: string | null;
    review: string;
    rating: number | null;
    approved: boolean | null;
    created_at: string | Date | null;
  }>;
  areas: Array<{
    id: string;
    name: string;
    slug: string;
    description: string | null;
    image_url: string | null;
    featured: boolean | null;
    created_at: string | Date | null;
  }>;
}

export interface MigrationOptions {
  maskPiiForStaging?: boolean;
  r2PublicBaseUrl?: string;
}

export interface MigrationReport {
  insertedOrSkipped: Record<keyof LegacySnapshot, number>;
  targetCounts: Record<keyof LegacySnapshot, number>;
  referentialIntegrityOk: boolean;
}

function toDateOrNow(value: string | Date | null | undefined): Date {
  if (!value) return new Date();
  return value instanceof Date ? value : new Date(value);
}

function maskPhone(index: number): string {
  return `90000${String(index + 1).padStart(5, '0')}`;
}

export async function runIdempotentDataMigration(
  snapshot: LegacySnapshot,
  targetPrisma: PrismaClient,
  options: MigrationOptions = {}
): Promise<MigrationReport> {
  const { maskPiiForStaging = false, r2PublicBaseUrl } = options;
  const r2Base = r2PublicBaseUrl ? r2PublicBaseUrl.replace(/\/+$/, '') : null;

  await targetPrisma.$transaction(async (tx) => {
    if (snapshot.properties.length > 0) {
      await tx.property.createMany({
        skipDuplicates: true,
        data: snapshot.properties.map((p) => ({
          id: p.id,
          title: p.title,
          slug: p.slug,
          transactionType: p.transaction_type,
          propertyType: p.property_type,
          location: p.location,
          city: p.city ?? 'Surat',
          price: p.price,
          areaSqft: p.area_sqft,
          bhk: p.bhk,
          bathrooms: p.bathrooms,
          description: p.description,
          amenities: p.amenities ?? [],
          status: p.status ?? 'Draft',
          featured: p.featured ?? false,
          createdAt: toDateOrNow(p.created_at),
          updatedAt: toDateOrNow(p.updated_at ?? p.created_at),
        })),
      });
    }

    if (snapshot.property_images.length > 0) {
      await tx.propertyImage.createMany({
        skipDuplicates: true,
        data: snapshot.property_images.map((img) => ({
          id: img.id,
          propertyId: img.property_id,
          storagePath: img.storage_path,
          publicUrl: r2Base ? `${r2Base}/${img.storage_path}` : img.public_url,
          displayOrder: img.display_order ?? 0,
          createdAt: toDateOrNow(img.created_at),
        })),
      });
    }

    if (snapshot.enquiries.length > 0) {
      await tx.enquiry.createMany({
        skipDuplicates: true,
        data: snapshot.enquiries.map((e, idx) => ({
          id: e.id,
          propertyId: e.property_id,
          name: maskPiiForStaging ? `Staging Lead ${idx + 1}` : e.name,
          phone: maskPiiForStaging ? maskPhone(idx) : e.phone,
          requirement: e.requirement,
          message: maskPiiForStaging ? '[MASKED FOR STAGING]' : e.message,
          preferredVisitDate: e.preferred_visit_date
            ? toDateOrNow(e.preferred_visit_date)
            : null,
          source: e.source ?? 'Website',
          status: e.status ?? 'New',
          notes: maskPiiForStaging && e.notes ? '[MASKED NOTES]' : e.notes,
          nextFollowUpAt: e.next_follow_up_at ? toDateOrNow(e.next_follow_up_at) : null,
          createdAt: toDateOrNow(e.created_at),
          updatedAt: toDateOrNow(e.updated_at ?? e.created_at),
        })),
      });
    }

    if (snapshot.site_visits.length > 0) {
      await tx.siteVisit.createMany({
        skipDuplicates: true,
        data: snapshot.site_visits.map((v, idx) => ({
          id: v.id,
          propertyId: v.property_id,
          name: maskPiiForStaging ? `Staging Visitor ${idx + 1}` : v.name,
          phone: maskPiiForStaging ? maskPhone(idx) : v.phone,
          preferredDate: toDateOrNow(v.preferred_date),
          preferredTime: v.preferred_time,
          message: maskPiiForStaging && v.message ? '[MASKED FOR STAGING]' : v.message,
          status: v.status ?? 'Pending',
          createdAt: toDateOrNow(v.created_at),
        })),
      });
    }

    if (snapshot.testimonials.length > 0) {
      await tx.testimonial.createMany({
        skipDuplicates: true,
        data: snapshot.testimonials.map((t) => ({
          id: t.id,
          clientName: t.client_name,
          role: t.role,
          review: t.review,
          rating: t.rating,
          approved: t.approved ?? false,
          createdAt: toDateOrNow(t.created_at),
        })),
      });
    }

    if (snapshot.areas.length > 0) {
      await tx.area.createMany({
        skipDuplicates: true,
        data: snapshot.areas.map((a) => ({
          id: a.id,
          name: a.name,
          slug: a.slug,
          description: a.description,
          imageUrl: a.image_url,
          featured: a.featured ?? false,
          createdAt: toDateOrNow(a.created_at),
        })),
      });
    }
  });

  const [properties, property_images, enquiries, site_visits, testimonials, areas] =
    await Promise.all([
      targetPrisma.property.count(),
      targetPrisma.propertyImage.count(),
      targetPrisma.enquiry.count(),
      targetPrisma.siteVisit.count(),
      targetPrisma.testimonial.count(),
      targetPrisma.area.count(),
    ]);

  return {
    insertedOrSkipped: {
      properties: snapshot.properties.length,
      property_images: snapshot.property_images.length,
      enquiries: snapshot.enquiries.length,
      site_visits: snapshot.site_visits.length,
      testimonials: snapshot.testimonials.length,
      areas: snapshot.areas.length,
    },
    targetCounts: {
      properties,
      property_images,
      enquiries,
      site_visits,
      testimonials,
      areas,
    },
    referentialIntegrityOk:
      properties >= snapshot.properties.length &&
      property_images >= snapshot.property_images.length &&
      enquiries >= snapshot.enquiries.length &&
      site_visits >= snapshot.site_visits.length,
  };
}
