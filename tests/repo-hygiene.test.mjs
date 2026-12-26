import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

test('required application entrypoints and migrations exist', () => {
  for (const rel of [
    'package.json',
    'index.html',
    'src/App.jsx',
    'src/context/AuthContext.jsx',
    'src/lib/supabase.js',
    'supabase/migrations/001_initial_schema.sql',
    'supabase/migrations/002_update_enquiries_crm.sql',
  ]) {
    assert.equal(fs.existsSync(path.join(root, rel)), true, `Missing ${rel}`);
  }
});

test('gitignore excludes local env files and no .env is committed', () => {
  const gi = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  assert.match(gi, /\.env/);
  assert.equal(fs.existsSync(path.join(root, '.env')), false, '.env must not be committed');
});
