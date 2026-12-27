import crypto from 'node:crypto';
import express from 'express';
import { env } from '../../config.js';
import { HttpError } from '../../lib/http-error.js';

export const AUTH_COOKIE = 'studyai_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MIN_CODE_LENGTH = 8;
export const MAX_CODE_LENGTH = 200;
export const MIN_SESSION_SECRET_LENGTH = 32;

const SCRYPT_KEYLEN = 64;
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

/** Dérive un hash scrypt auto-descriptif du code d'accès (jamais stocké en clair). */
export function hashAccessCode(code) {
  if (typeof code !== 'string' || code.length < MIN_CODE_LENGTH || code.length > MAX_CODE_LENGTH) {
    throw new Error(`Le code d'accès doit contenir entre ${MIN_CODE_LENGTH} et ${MAX_CODE_LENGTH} caractères.`);
  }
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(code.normalize('NFC'), salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

/**
 * Analyse un hash stocké. Renvoie null si le format est invalide
 * (jamais d'exception lors d'une vérification en ligne).
 */
export function parseAccessCodeHash(stored) {
  if (typeof stored !== 'string' || stored.length > 1024) return null;
  const parts = stored.trim().split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(N) || N < 2 || N > 1_048_576 || (N & (N - 1)) !== 0) return null;
  if (!Number.isInteger(r) || r < 1 || r > 32) return null;
  if (!Number.isInteger(p) || p < 1 || p > 16) return null;
  let salt;
  let hash;
  try {
    salt = Buffer.from(parts[4], 'base64');
    hash = Buffer.from(parts[5], 'base64');
  } catch {
    return null;
  }
  if (salt.length < 8 || salt.length > 64 || hash.length < 16 || hash.length > 128) return null;
  return { N, r, p, salt, hash };
}

/** Vérifie un code candidat contre le hash stocké, en temps constant. */
export function verifyAccessCode(code, stored) {
  const parsed = parseAccessCodeHash(stored);
  if (!parsed || typeof code !== 'string' || code.length === 0 || code.length > MAX_CODE_LENGTH) return false;
  try {
    const derived = crypto.scryptSync(code.normalize('NFC'), parsed.salt, parsed.hash.length, {
      N: parsed.N,
      r: parsed.r,
      p: parsed.p,
      maxmem: SCRYPT_MAXMEM,
    });
    return derived.length === parsed.hash.length && crypto.timingSafeEqual(derived, parsed.hash);
  } catch {
    return false;
  }
}

function sign(secret, payload) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

/** Jeton de session signé (HMAC-SHA256), sans état serveur, valable 30 jours. */
export function createSessionToken(secret, now = Date.now()) {
  const expiresAt = now + SESSION_TTL_MS;
  const payload = `v1.${expiresAt}.${crypto.randomBytes(12).toString('base64url')}`;
  return `${payload}.${sign(secret, payload)}`;
}

export function verifySessionToken(token, secret, now = Date.now()) {
  if (typeof token !== 'string' || token.length < 16 || token.length > 300) return false;
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return false;
  const payload = `${parts[0]}.${parts[1]}.${parts[2]}`;
  const expected = sign(secret, payload);
  const given = parts[3];
  if (given.length !== expected.length) return false;
  if (!crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) return false;
  const expiresAt = Number(parts[1]);
  return Number.isSafeInteger(expiresAt) && expiresAt > now;
}

/** Lit le cookie de session dans l'en-tête Cookie (sans dépendance externe). */
export function readCookie(req, name = AUTH_COOKIE) {
  const header = req?.headers?.cookie;
  if (typeof header !== 'string' || !header) return '';
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return '';
}

/**
 * Résout la configuration d'authentification depuis l'environnement
 * (surchargée par les options de createApp pour les tests).
 * Sans ACCESS_CODE_HASH, l'authentification est désactivée (développement local).
 */
export function resolveAuthConfig(overrides = null) {
  const accessCodeHash = String(overrides?.accessCodeHash ?? env('ACCESS_CODE_HASH', '')).trim();
  const sessionSecret = String(overrides?.sessionSecret ?? env('SESSION_SECRET', '')).trim();
  const cookieSecure = String(overrides?.cookieSecure ?? env('COOKIE_SECURE', 'auto')).trim().toLowerCase();
  const required = accessCodeHash !== '';

  if (required) {
    if (!parseAccessCodeHash(accessCodeHash)) {
      throw new Error(
        "ACCESS_CODE_HASH invalide. Générez-le avec « node server/scripts/hash-access-code.js » (format scrypt$N$r$p$sel$hash).",
      );
    }
    if (sessionSecret.length < MIN_SESSION_SECRET_LENGTH) {
      throw new Error(`SESSION_SECRET manquant ou trop court (${MIN_SESSION_SECRET_LENGTH} caractères minimum).`);
    }
  }
  if (!['auto', 'true', 'false'].includes(cookieSecure)) {
    throw new Error('COOKIE_SECURE doit valoir auto, true ou false.');
  }
  return {
    required,
    accessCodeHash,
    sessionSecret,
    cookieSecure,
    maxAttempts: Number.isInteger(overrides?.maxAttempts) ? overrides.maxAttempts : 5,
    windowMs: Number.isInteger(overrides?.windowMs) ? overrides.windowMs : 15 * 60 * 1000,
  };
}

function shouldUseSecureCookie(req, config) {
  if (config.cookieSecure === 'true') return true;
  if (config.cookieSecure === 'false') return false;
  if (req.secure) return true;
  const forwarded = req.headers['x-forwarded-proto'];
  if (typeof forwarded === 'string') {
    return forwarded.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

function setCookie(res, value, { maxAgeSeconds, secure }) {
  const parts = [
    `${AUTH_COOKIE}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function createLoginLimiter({ maxAttempts, windowMs }) {
  const attempts = new Map();
  const prune = (now) => {
    for (const [key, entry] of attempts) {
      if (entry.resetAt <= now) attempts.delete(key);
    }
  };
  return {
    check(ip, now = Date.now()) {
      const entry = attempts.get(ip);
      if (!entry || entry.resetAt <= now) return { blocked: false, retryAfterSeconds: 0 };
      if (entry.count < maxAttempts) return { blocked: false, retryAfterSeconds: 0 };
      return { blocked: true, retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
    },
    fail(ip, now = Date.now()) {
      prune(now);
      const entry = attempts.get(ip);
      if (!entry || entry.resetAt <= now) {
        attempts.set(ip, { count: 1, resetAt: now + windowMs });
      } else {
        entry.count += 1;
      }
    },
    reset(ip) {
      attempts.delete(ip);
    },
  };
}

/** Construit le routeur /api/auth et le middleware de protection de l'API. */
export function createAuth(config = resolveAuthConfig()) {
  const limiter = createLoginLimiter({ maxAttempts: config.maxAttempts, windowMs: config.windowMs });
  const router = express.Router();

  const isAuthenticated = (req, now = Date.now()) =>
    !config.required || verifySessionToken(readCookie(req), config.sessionSecret, now);

  router.get('/status', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ required: config.required, authenticated: isAuthenticated(req) });
  });

  router.post('/login', (req, res, next) => {
    try {
      if (!config.required) {
        res.json({ ok: true, required: false });
        return;
      }
      const ip = req.ip || 'inconnu';
      const now = Date.now();
      const limit = limiter.check(ip, now);
      if (limit.blocked) {
        const minutes = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
        res.setHeader('Retry-After', String(limit.retryAfterSeconds));
        throw new HttpError(
          429,
          'TOO_MANY_ATTEMPTS',
          `Trop de tentatives. Réessayez dans ${minutes} minute${minutes > 1 ? 's' : ''}.`,
          { retryAfterSeconds: limit.retryAfterSeconds },
        );
      }
      const rawCode = req.body?.code;
      if (typeof rawCode !== 'string' || rawCode.trim().length === 0) {
        throw HttpError.badRequest('Saisissez le code d’accès.');
      }
      const candidate = rawCode.trim();
      if (candidate.length > MAX_CODE_LENGTH) {
        throw HttpError.badRequest('Le code d’accès est trop long.');
      }
      if (!verifyAccessCode(candidate, config.accessCodeHash)) {
        limiter.fail(ip, now);
        res.setHeader('Cache-Control', 'no-store');
        res.status(401).json({ error: { code: 'INVALID_ACCESS_CODE', message: 'Code d’accès incorrect.' } });
        return;
      }
      limiter.reset(ip);
      const token = createSessionToken(config.sessionSecret, now);
      setCookie(res, token, {
        maxAgeSeconds: Math.floor(SESSION_TTL_MS / 1000),
        secure: shouldUseSecureCookie(req, config),
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, required: true, authenticated: true });
    } catch (error) {
      next(error);
    }
  });

  router.post('/logout', (req, res) => {
    setCookie(res, '', { maxAgeSeconds: 0, secure: shouldUseSecureCookie(req, config) });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  router.use((req, res, next) => next(new HttpError(404, 'ROUTE_NOT_FOUND', 'Route d’authentification inconnue.')));

  /** Protège toutes les routes API placées après ce middleware. */
  function requireAuth(req, res, next) {
    if (!config.required || isAuthenticated(req)) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(401).json({
      error: { code: 'UNAUTHORIZED', message: 'Accès protégé : connectez-vous avec le code d’accès.' },
    });
  }

  return { router, requireAuth, config, limiter };
}
