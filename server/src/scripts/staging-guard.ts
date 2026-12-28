export interface StagingEnvCheckItem {
  key: string;
  status: 'POPULATED' | 'MISSING' | 'PLACEHOLDER' | 'FAILED_SAFEGUARD';
  reason?: string;
}

const REQUIRED_KEYS = [
  'NODE_ENV',
  'PORT',
  'DATABASE_URL',
  'DIRECT_URL',
  'JWT_ACCESS_SECRET',
  'PROXY_SHARED_SECRET',
  'ALLOWED_ORIGINS',
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
  'R2_PUBLIC_BASE_URL',
] as const;

const PLACEHOLDER_PATTERNS = [
  'replace-with-',
  'your-',
  'user:password@',
  'ep-dev-pooler.ap-southeast-1.aws.neon.tech',
  'ep-dev.ap-southeast-1.aws.neon.tech',
  'media.example.r2.dev',
];

function isPlaceholder(value: string): boolean {
  return PLACEHOLDER_PATTERNS.some((p) => value.includes(p));
}

function validateDatabaseUrlSafeguard(
  value: string,
  kind: 'pooled' | 'direct'
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return 'Invalid URL format';
  }

  const host = parsed.hostname.toLowerCase();
  if (host.includes('supabase.co') || host.includes('supabase.com')) {
    return 'Blocked: points to Supabase';
  }
  if (!host.endsWith('.neon.tech')) {
    return 'Blocked: must point to a Neon (.neon.tech) staging endpoint';
  }
  if (host.includes('-prod') || parsed.pathname.toLowerCase().includes('prod')) {
    return 'Blocked: appears to reference a production database';
  }
  if (parsed.searchParams.get('sslmode') !== 'require') {
    return 'Must include sslmode=require';
  }
  if (kind === 'pooled' && !host.includes('-pooler')) {
    return 'DATABASE_URL must use the Neon -pooler endpoint';
  }
  if (kind === 'direct' && host.includes('-pooler')) {
    return 'DIRECT_URL must use the direct (non-pooler) Neon endpoint';
  }
  return null;
}

export function evaluateStagingEnv(
  env: NodeJS.ProcessEnv = process.env
): { ok: boolean; items: StagingEnvCheckItem[] } {
  const items: StagingEnvCheckItem[] = [];

  for (const key of REQUIRED_KEYS) {
    const raw = env[key]?.trim();
    if (!raw) {
      items.push({ key, status: 'MISSING' });
      continue;
    }

    if (isPlaceholder(raw)) {
      items.push({ key, status: 'PLACEHOLDER' });
      continue;
    }

    if (key === 'NODE_ENV' && raw === 'production') {
      items.push({
        key,
        status: 'FAILED_SAFEGUARD',
        reason: 'NODE_ENV must not be production in local staging',
      });
      continue;
    }

    if (key === 'DATABASE_URL') {
      const err = validateDatabaseUrlSafeguard(raw, 'pooled');
      if (err) {
        items.push({ key, status: 'FAILED_SAFEGUARD', reason: err });
        continue;
      }
    }

    if (key === 'DIRECT_URL') {
      const err = validateDatabaseUrlSafeguard(raw, 'direct');
      if (err) {
        items.push({ key, status: 'FAILED_SAFEGUARD', reason: err });
        continue;
      }
    }

    if (
      (key === 'JWT_ACCESS_SECRET' || key === 'PROXY_SHARED_SECRET') &&
      raw.length < 32
    ) {
      items.push({
        key,
        status: 'FAILED_SAFEGUARD',
        reason: 'Must be at least 32 characters',
      });
      continue;
    }

    if (key === 'R2_BUCKET_NAME' && raw !== 'madhav-property-images-staging') {
      items.push({
        key,
        status: 'FAILED_SAFEGUARD',
        reason: 'Must be exactly madhav-property-images-staging',
      });
      continue;
    }

    items.push({ key, status: 'POPULATED' });
  }

  const ok = items.every((item) => item.status === 'POPULATED');
  return { ok, items };
}

export function assertStagingSafeguards(env: NodeJS.ProcessEnv = process.env): void {
  const { ok, items } = evaluateStagingEnv(env);
  if (!ok) {
    const failed = items
      .filter((i) => i.status !== 'POPULATED')
      .map((i) => `${i.key}:${i.status}${i.reason ? `(${i.reason})` : ''}`)
      .join(', ');
    throw new Error(`Staging environment safeguard check failed: ${failed}`);
  }
}
