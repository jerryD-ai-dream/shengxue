// Dedicated loopback preview. Only the two public fact tables are copied.
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createSession, sessionCookie } from '../server-api/session.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.FAMILY_PREVIEW_PORT || 5174);
const origin = 'http://127.0.0.1:' + port;

export async function handleRequest(req, res, { env, pathname }) {
  if (pathname !== '/sandbox/family-preview' || !process.env.FAMILY_PREVIEW_DB || env.DB_PATH !== process.env.FAMILY_PREVIEW_DB) return false;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json');
  if (req.headers.host !== '127.0.0.1:' + port || (req.method !== 'GET' && (req.method !== 'POST' || req.headers.origin !== origin))) {
    res.writeHead(403).end('{}'); return true;
  }
  if (req.method === 'POST') {
    const user = randomUUID();
    const now = new Date().toISOString();
    const expiry = new Date(Date.now() + 86_400_000).toISOString();
    const add = env.DB.prepare('INSERT INTO users (id,phone,phone_verified_at,consented_at,created_at,updated_at) VALUES(?,?,?,?,?,?)').bind(user, 'preview-' + user, now, now, now, now);
    const passes = ['selection-starter-19-9', 'admission-199'].map(product =>
      env.DB.prepare("INSERT INTO entitlements (id,user_id,product_id,status,starts_at,ends_at,created_at) VALUES(?,?,?,'active',?,?,?)").bind(randomUUID(), user, product, now, expiry, now));
    await env.DB.batch([add, ...passes]);
    res.setHeader('Set-Cookie', sessionCookie(await createSession(user, env.SESSION_SIGNING_SECRET, Date.now(), 86400), false));
  }
  res.end('{"localFamilyPreview":true}'); return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const previewDb = path.join(mkdtempSync(path.join(os.tmpdir(), 'gaokao-family-')), 'preview.db');
  const db = new DatabaseSync(previewDb);
  try {
    const migrations = path.join(root, 'drizzle');
    for (const name of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
      db.exec(readFileSync(path.join(migrations, name), 'utf8'));
    }
    db.prepare('ATTACH DATABASE ? AS factsdb').run(path.join(root, 'data/app.db'));
    db.exec('INSERT INTO official_fact_snapshots SELECT * FROM factsdb.official_fact_snapshots; INSERT INTO official_facts SELECT * FROM factsdb.official_facts; DETACH DATABASE factsdb');
  } finally { db.close(); }
  Object.assign(process.env, {
    PORT: String(port), HOST: '127.0.0.1', DB_PATH: previewDb, FAMILY_PREVIEW_DB: previewDb,
    STATIC_DIR: path.resolve(process.argv[2] || path.join(root, 'public/legacy')),
    SESSION_SIGNING_SECRET: randomBytes(40).toString('hex'), SANDBOX_DEMO_MODULE: fileURLToPath(import.meta.url),
    REPORTS_ENABLED: 'true', PAYMENTS_ENABLED: 'false'
  });
  import('../deploy/server.mjs').catch(error => { console.error(error.message); process.exitCode = 1; });
}
