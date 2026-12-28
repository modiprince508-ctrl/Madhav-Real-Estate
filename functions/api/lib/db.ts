import { neon, Pool } from '@neondatabase/serverless';

export type SqlRunner = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<Array<Record<string, unknown>>>;

export type TxQueryFn = (
  text: string,
  params?: unknown[]
) => Promise<{ rows: Array<Record<string, unknown>>; rowCount: number }>;

export interface FunctionsEnv {
  DATABASE_URL: string;
  JWT_ACCESS_SECRET?: string;
  ALLOWED_ORIGINS?: string;
  ALLOW_PAGES_PREVIEW?: string;
  NODE_ENV?: string;
  sqlClient?: SqlRunner;
  txRunner?: <T>(fn: (query: TxQueryFn) => Promise<T>) => Promise<T>;
}

export function getSql(env: FunctionsEnv): SqlRunner {
  if (env.sqlClient) return env.sqlClient;
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not configured');
  }
  return neon(env.DATABASE_URL) as unknown as SqlRunner;
}

export async function withTransaction<T>(
  env: FunctionsEnv,
  fn: (query: TxQueryFn) => Promise<T>
): Promise<T> {
  if (env.txRunner) {
    return env.txRunner(fn);
  }
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not configured');
  }
  const pool = new Pool({ connectionString: env.DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(async (text, params = []) => {
      const res = await client.query(text, params);
      return {
        rows: res.rows as Array<Record<string, unknown>>,
        rowCount: res.rowCount ?? res.rows.length,
      };
    });
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
    await pool.end().catch(() => undefined);
  }
}

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(JSON.stringify(data), { status, headers });
}
