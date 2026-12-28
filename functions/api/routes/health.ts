import { getSql, jsonResponse, type FunctionsEnv } from '../lib/db';

export async function handleHealth(env: FunctionsEnv): Promise<Response> {
  try {
    const sql = getSql(env);
    await sql`SELECT 1`;
    return jsonResponse(
      {
        ok: true,
        db: 'connected',
        timestamp: new Date().toISOString(),
      },
      200
    );
  } catch {
    return jsonResponse(
      {
        ok: false,
        db: 'disconnected',
      },
      503
    );
  }
}
