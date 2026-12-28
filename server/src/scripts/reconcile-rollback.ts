import type { PrismaClient } from '@prisma/client';

export interface ReconciliationTarget {
  upsertEnquiryIfNewer(row: {
    id: string;
    propertyId: string | null;
    name: string;
    phone: string;
    requirement: string | null;
    message: string;
    preferredVisitDate: Date | null;
    source: string | null;
    status: string | null;
    notes: string | null;
    nextFollowUpAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }): Promise<'inserted' | 'updated' | 'skipped'>;

  insertSiteVisitIfMissing(row: {
    id: string;
    propertyId: string | null;
    name: string;
    phone: string;
    preferredDate: Date;
    preferredTime: string;
    message: string | null;
    status: string | null;
    createdAt: Date;
  }): Promise<'inserted' | 'skipped'>;
}

export interface ReconciliationReport {
  enquiries: { inserted: number; updated: number; skipped: number };
  siteVisits: { inserted: number; skipped: number };
}

/**
 * Reconciles Neon records created/updated during [since, until] back to a staging Supabase target.
 * Guarded against accidental production execution via explicit targetEnv !== 'production'.
 */
export async function reconcileNeonToStagingSupabase(params: {
  sourceNeon: PrismaClient;
  target: ReconciliationTarget;
  since: Date;
  until: Date;
  targetEnv: 'staging' | 'test';
}): Promise<ReconciliationReport> {
  if (params.targetEnv !== 'staging' && params.targetEnv !== 'test') {
    throw new Error('Reverse reconciliation is only permitted against staging or test targets');
  }

  const [enquiries, siteVisits] = await Promise.all([
    params.sourceNeon.enquiry.findMany({
      where: {
        OR: [
          { createdAt: { gte: params.since, lte: params.until } },
          { updatedAt: { gte: params.since, lte: params.until } },
        ],
      },
      orderBy: { createdAt: 'asc' },
    }),
    params.sourceNeon.siteVisit.findMany({
      where: {
        createdAt: { gte: params.since, lte: params.until },
      },
      orderBy: { createdAt: 'asc' },
    }),
  ]);

  const report: ReconciliationReport = {
    enquiries: { inserted: 0, updated: 0, skipped: 0 },
    siteVisits: { inserted: 0, skipped: 0 },
  };

  for (const row of enquiries) {
    const outcome = await params.target.upsertEnquiryIfNewer(row);
    report.enquiries[outcome]++;
  }

  for (const row of siteVisits) {
    const outcome = await params.target.insertSiteVisitIfMissing(row);
    report.siteVisits[outcome]++;
  }

  return report;
}
