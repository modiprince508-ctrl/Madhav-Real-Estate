import fs from 'node:fs';
import path from 'node:path';
import { evaluateStagingEnv } from './staging-guard.js';

function loadDotEnvSafe(envPath: string): NodeJS.ProcessEnv {
  const parsed: NodeJS.ProcessEnv = { ...process.env };
  if (!fs.existsSync(envPath)) return parsed;

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!(key in parsed)) {
      parsed[key] = val;
    }
  }
  return parsed;
}

const envFilePath = path.resolve(process.cwd(), '.env');
const env = loadDotEnvSafe(envFilePath);
const result = evaluateStagingEnv(env);

console.log(`Staging Env File Present: ${fs.existsSync(envFilePath)}`);
for (const item of result.items) {
  const detail = item.reason ? ` (${item.reason})` : '';
  console.log(`${item.key}: ${item.status}${detail}`);
}
console.log(`ALL_CHECKS_PASSED: ${result.ok}`);
