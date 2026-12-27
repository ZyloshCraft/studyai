import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AUTH_COOKIE,
  SESSION_TTL_MS,
  createSessionToken,
  hashAccessCode,
  parseAccessCodeHash,
  verifyAccessCode,
  verifySessionToken,
} from '../modules/auth/auth.js';
import { api, startTestServer } from './support/helpers.js';

const CODE = 'code-de-test-2026';
const SECRET = 'secret-de-session-de-test-suffisamment-long-1234567890';

function cookieFrom(res) {
  const header = res.headers.get('set-cookie') || '';
  return header.split(';')[0];
}

async function setupAuth(t, extra = {}) {
  const ctx = await startTestServer({
    auth: {
      accessCodeHash: hashAccessCode(CODE),
      sessionSecret: SECRET,
      cookieSecure: 'auto',
      ...extra,
    },
  });
  t.after(() => ctx.stop());
  return ctx;
}

test('code d’accès : hash scrypt, vérification et rejet des formats invalides', () => {
  const hash = hashAccessCode(CODE);
  assert.match(hash, /^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  assert.equal(hash.includes(CODE), false);
  assert.ok(parseAccessCodeHash(hash));
  assert.equal(verifyAccessCode(CODE, hash), true);
  assert.equal(verifyAccessCode(`${CODE}x`, hash), false);
  assert.equal(verifyAccessCode('', hash), false);
  assert.equal(verifyAccessCode(CODE, 'pas-un-hash'), false);
  assert.equal(verifyAccessCode(CODE, 'scrypt$3$8$1$c2VsdHNhbHRzYWx0$aGFzaA=='), false);
  assert.equal(parseAccessCodeHash('scrypt$16384$8$1$***$***'), null);
  assert.throws(() => hashAccessCode('court'));
});

test('jeton de session : signature, expiration et falsification', () => {
  const now = Date.now();
  const token = createSessionToken(SECRET, now);
  assert.equal(verifySessionToken(token, SECRET, now), true);
  assert.equal(verifySessionToken(token, 'un-autre-secret-de-la-meme-longueur-000000', now), false);
  assert.equal(verifySessionToken(token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A'), SECRET, now), false);
  assert.equal(verifySessionToken(token, SECRET, now + SESSION_TTL_MS + 1000), false);
  assert.equal(verifySessionToken('', SECRET, now), false);
  assert.equal(verifySessionToken(null, SECRET, now), false);
});

test('sans hash configuré, l’API reste ouverte (développement local)', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.stop());

  const status = await api(ctx, 'GET', '/api/auth/status');
  assert.equal(status.status, 200);
  assert.deepEqual(status.data, { required: false, authenticated: true });

  const subjects = await api(ctx, 'GET', '/api/subjects');
  assert.equal(subjects.status, 200);
});

test('API protégée : santé publique, données privées, connexion, session et déconnexion', async (t) => {
  const ctx = await setupAuth(t);

  const health = await api(ctx, 'GET', '/api/health');
  assert.equal(health.status, 200);

  const status = await api(ctx, 'GET', '/api/auth/status');
  assert.deepEqual(status.data, { required: true, authenticated: false });

  const denied = await api(ctx, 'GET', '/api/subjects');
  assert.equal(denied.status, 401);
  assert.equal(denied.data.error.code, 'UNAUTHORIZED');

  const bad = await api(ctx, 'POST', '/api/auth/login', { json: { code: 'mauvais-code' } });
  assert.equal(bad.status, 401);
  assert.equal(bad.data.error.code, 'INVALID_ACCESS_CODE');

  const empty = await api(ctx, 'POST', '/api/auth/login', { json: { code: '   ' } });
  assert.equal(empty.status, 400);

  const good = await api(ctx, 'POST', '/api/auth/login', { json: { code: ` ${CODE} ` } });
  assert.equal(good.status, 200);
  assert.equal(good.data.ok, true);
  const setCookie = good.headers.get('set-cookie') || '';
  assert.match(setCookie, new RegExp(`^${AUTH_COOKIE}=v1\\.`));
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Path=\//);
  assert.match(setCookie, /Max-Age=2592000/);
  assert.equal(/Secure/.test(setCookie), false, 'pas de Secure sur une requête HTTP locale sans proxy');

  const cookie = cookieFrom(good);
  const allowed = await api(ctx, 'GET', '/api/subjects', { headers: { Cookie: cookie } });
  assert.equal(allowed.status, 200);

  const authedStatus = await api(ctx, 'GET', '/api/auth/status', { headers: { Cookie: cookie } });
  assert.deepEqual(authedStatus.data, { required: true, authenticated: true });

  const tampered = `${cookie}tamper`;
  const refused = await api(ctx, 'GET', '/api/subjects', { headers: { Cookie: tampered } });
  assert.equal(refused.status, 401);

  const logout = await api(ctx, 'POST', '/api/auth/logout', { headers: { Cookie: cookie } });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie') || '', /Max-Age=0/);

  const unknown = await api(ctx, 'GET', '/api/auth/inconnue');
  assert.equal(unknown.status, 404);
});

test('cookie Secure derrière un proxy HTTPS (playit)', async (t) => {
  const ctx = await setupAuth(t);
  const res = await api(ctx, 'POST', '/api/auth/login', {
    json: { code: CODE },
    headers: { 'X-Forwarded-Proto': 'https' },
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie') || '', /; Secure/);
});

test('limitation des tentatives : blocage temporaire puis reprise', async (t) => {
  const ctx = await setupAuth(t, { maxAttempts: 3, windowMs: 60000 });

  for (let i = 0; i < 3; i += 1) {
    const res = await api(ctx, 'POST', '/api/auth/login', { json: { code: `faux-${i}` } });
    assert.equal(res.status, 401);
  }
  const blocked = await api(ctx, 'POST', '/api/auth/login', { json: { code: CODE } });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.data.error.code, 'TOO_MANY_ATTEMPTS');
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
});

test('configuration invalide refusée au démarrage', async (t) => {
  const { resolveAuthConfig } = await import('../modules/auth/auth.js');
  assert.throws(() => resolveAuthConfig({ accessCodeHash: 'invalide', sessionSecret: SECRET }), /ACCESS_CODE_HASH/);
  assert.throws(() => resolveAuthConfig({ accessCodeHash: hashAccessCode(CODE), sessionSecret: 'court' }), /SESSION_SECRET/);
  assert.throws(
    () => resolveAuthConfig({ accessCodeHash: hashAccessCode(CODE), sessionSecret: SECRET, cookieSecure: 'peut-etre' }),
    /COOKIE_SECURE/,
  );
});

test('front compilé servi par Express : SPA, assets, en-têtes et API 404 en JSON', async (t) => {
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studyai-dist-'));
  fs.mkdirSync(path.join(distDir, 'assets'));
  fs.writeFileSync(
    path.join(distDir, 'index.html'),
    '<!doctype html><html lang="fr"><head><title>StudyAI</title></head><body><div id="root"></div></body></html>',
  );
  fs.writeFileSync(path.join(distDir, 'assets', 'app-abc123.js'), 'console.log("ok");');
  fs.writeFileSync(path.join(distDir, 'sw.js'), 'self.addEventListener("install", () => {});');
  t.after(() => fs.rmSync(distDir, { recursive: true, force: true }));

  const ctx = await startTestServer({ distDir });
  t.after(() => ctx.stop());

  const home = await api(ctx, 'GET', '/');
  assert.equal(home.status, 200);
  assert.match(home.text, /<div id="root">/);
  assert.match(home.headers.get('content-security-policy') || '', /default-src 'self'/);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(home.headers.get('x-frame-options'), 'DENY');

  const deep = await api(ctx, 'GET', '/resources/42', { headers: { Accept: 'text/html' } });
  assert.equal(deep.status, 200);
  assert.match(deep.text, /<div id="root">/);

  const asset = await api(ctx, 'GET', '/assets/app-abc123.js');
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('cache-control') || '', /immutable/);

  const sw = await api(ctx, 'GET', '/sw.js');
  assert.equal(sw.status, 200);
  assert.match(sw.headers.get('cache-control') || '', /no-cache/);

  const missingAsset = await api(ctx, 'GET', '/assets/absent.js');
  assert.equal(missingAsset.status, 404);

  const apiMissing = await api(ctx, 'GET', '/api/route-inconnue');
  assert.equal(apiMissing.status, 404);
  assert.equal(apiMissing.data.error.code, 'ROUTE_NOT_FOUND');

  const health = await api(ctx, 'GET', '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.database, 'ok');
});
