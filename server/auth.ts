import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AuthUser } from '../shared/types.ts';
import {
  countUsers,
  createOwnerUser,
  createSessionRecord,
  getActiveSessionWithUser,
  getFirstOwnerUser,
  pruneExpiredSessions,
  revokeSessionRecord,
  updateOwnerPasswordHash,
} from './db.ts';

export const SESSION_COOKIE_NAME = 'shelfsense_sid';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const BCRYPT_ROUNDS = 12;

const PLACEHOLDER_SECRETS = new Set([
  'MY_SESSION_SECRET',
  'REPLACE_WITH_RANDOM_SECRET',
  'REPLACE_WITH_64_CHAR_HEX_SESSION_SECRET',
  'changeme',
  'secret',
  'default',
]);

function isWeakOrPlaceholderSecret(secret: string): boolean {
  if (secret.length < 32) return true;
  if (PLACEHOLDER_SECRETS.has(secret) || PLACEHOLDER_SECRETS.has(secret.toLowerCase())) return true;
  if (/^(.)\1+$/.test(secret)) return true;
  return false;
}

function resolveSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim() ?? '';
  if (!isWeakOrPlaceholderSecret(configured)) {
    return configured;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'FATAL: SESSION_SECRET must be set to a strong non-placeholder value of at least 32 characters when NODE_ENV=production.',
    );
  }
  return crypto.randomBytes(32).toString('hex');
}

const SESSION_SECRET = resolveSessionSecret();
const DUMMY_BCRYPT_HASH = bcrypt.hashSync('shelfsense-constant-time-guard', BCRYPT_ROUNDS);

export interface AuthenticatedSession {
  sessionId: string;
  csrfToken: string;
  expiresAt: string;
  user: AuthUser;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
      authSession?: AuthenticatedSession;
    }
  }
}

export async function hashPassword(plainPassword: string): Promise<string> {
  return bcrypt.hash(plainPassword, BCRYPT_ROUNDS);
}

export async function verifyPassword(plainPassword: string, passwordHash: string): Promise<boolean> {
  if (!passwordHash) {
    await bcrypt.compare(plainPassword, DUMMY_BCRYPT_HASH);
    return false;
  }
  return bcrypt.compare(plainPassword, passwordHash);
}

export async function verifyDummyPassword(plainPassword: string): Promise<void> {
  await bcrypt.compare(plainPassword, DUMMY_BCRYPT_HASH);
}

function hmacSign(sessionId: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(sessionId).digest('hex');
}

export function signSessionToken(sessionId: string): string {
  return `${sessionId}.${hmacSign(sessionId)}`;
}

export function verifySessionTokenSignature(token: string): string | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [sessionId, providedSig] = parts;
  if (!/^[a-f0-9]{64}$/i.test(sessionId) || !/^[a-f0-9]{64}$/i.test(providedSig)) {
    return null;
  }
  const expectedSig = hmacSign(sessionId);
  const providedBuf = Buffer.from(providedSig, 'hex');
  const expectedBuf = Buffer.from(expectedSig, 'hex');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;
  return sessionId;
}

function isHttpsContext(req: Request): boolean {
  if (process.env.COOKIE_SECURE?.trim().toLowerCase() === 'true') {
    return true;
  }
  if (req.secure) {
    return true;
  }
  const forwardedProto = req.get('x-forwarded-proto');
  if (forwardedProto) {
    return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

function buildSetCookieHeader(req: Request, value: string, maxAgeSeconds: number): string {
  const https = isHttpsContext(req);
  const isProd = process.env.NODE_ENV === 'production';
  const allowPreviewIframe = process.env.ALLOW_PREVIEW_IFRAME?.trim().toLowerCase() === 'true';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
  ];
  if (https) {
    parts.push('Secure');
    if (isProd && !allowPreviewIframe) {
      parts.push('SameSite=Lax');
    } else {
      parts.push('SameSite=None', 'Partitioned');
    }
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function createAndAttachSession(
  req: Request,
  res: Response,
  userId: number,
): { sessionId: string; csrfToken: string } {
  pruneExpiredSessions();

  const sessionId = crypto.randomBytes(32).toString('hex');
  const csrfToken = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  const expiresAtSql = expiresAt.toISOString().replace('T', ' ').slice(0, 19);

  createSessionRecord({
    sessionId,
    userId,
    csrfToken,
    ipAddress: req.ip || req.socket.remoteAddress || '',
    userAgent: req.get('user-agent') || '',
    expiresAtSql,
  });

  const signedToken = signSessionToken(sessionId);
  res.setHeader('Set-Cookie', buildSetCookieHeader(req, signedToken, SESSION_TTL_SECONDS));
  return { sessionId, csrfToken };
}

export function clearSessionCookie(req: Request, res: Response): void {
  res.setHeader('Set-Cookie', buildSetCookieHeader(req, '', 0));
}

export function getAllowedOriginsForRequest(req?: Request): Set<string> {
  const allowed = new Set<string>();
  const isProd = process.env.NODE_ENV === 'production';
  let hasExplicitAppUrl = false;

  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && appUrl !== 'MY_APP_URL') {
    try {
      allowed.add(new URL(appUrl).origin);
      hasExplicitAppUrl = true;
    } catch {
      // Ignore malformed APP_URL (validated at startup in production)
    }
  }

  const extraOrigins = process.env.CORS_ORIGINS?.trim();
  if (extraOrigins) {
    for (const candidate of extraOrigins.split(',')) {
      const trimmed = candidate.trim();
      if (!trimmed || trimmed === '*') continue;
      try {
        allowed.add(new URL(trimmed).origin);
      } catch {
        // Ignore invalid origin entries
      }
    }
  }

  if (req && (!isProd || !hasExplicitAppUrl)) {
    const rawHost = req.get('x-forwarded-host') || req.get('host');
    if (rawHost) {
      const host = rawHost.split(',')[0].trim();
      if (/^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(host)) {
        if (isProd) {
          allowed.add(`${isHttpsContext(req) ? 'https' : 'http'}://${host}`);
        } else {
          allowed.add(`https://${host}`);
          allowed.add(`http://${host}`);
        }
      }
    }
  }

  return allowed;
}

export function isTrustedOrigin(req: Request): boolean {
  const allowed = getAllowedOriginsForRequest(req);
  const origin = req.get('origin');
  if (origin) {
    return allowed.has(origin);
  }
  const referer = req.get('referer');
  if (referer) {
    try {
      return allowed.has(new URL(referer).origin);
    } catch {
      return false;
    }
  }
  return true;
}

export function resolveAuthenticatedSession(req: Request): AuthenticatedSession | null {
  const rawCookie = typeof req.cookies?.[SESSION_COOKIE_NAME] === 'string'
    ? (req.cookies[SESSION_COOKIE_NAME] as string)
    : '';
  if (!rawCookie) return null;

  const sessionId = verifySessionTokenSignature(rawCookie);
  if (!sessionId) return null;

  const session = getActiveSessionWithUser(sessionId);
  return session;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const session = resolveAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  req.authSession = session;
  req.authUser = session.user;
  next();
}

export function requireCsrf(req: Request, res: Response, next: NextFunction): void {
  if (!isTrustedOrigin(req)) {
    res.status(403).json({ error: 'Request origin is not permitted.' });
    return;
  }

  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  const session = req.authSession;
  if (!session) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const headerToken = req.get('x-csrf-token')?.trim() ?? '';
  if (!headerToken || headerToken.length !== session.csrfToken.length) {
    res.status(403).json({ error: 'Invalid or missing CSRF security token. Please refresh and try again.' });
    return;
  }

  const headerBuf = Buffer.from(headerToken, 'utf8');
  const expectedBuf = Buffer.from(session.csrfToken, 'utf8');
  if (headerBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(headerBuf, expectedBuf)) {
    res.status(403).json({ error: 'Invalid or missing CSRF security token. Please refresh and try again.' });
    return;
  }

  next();
}

export function verifySameOriginOnAuth(req: Request, res: Response, next: NextFunction): void {
  if (!isTrustedOrigin(req)) {
    res.status(403).json({ error: 'Cross-origin authentication requests are not allowed.' });
    return;
  }
  next();
}

export function revokeRequestSession(req: Request): boolean {
  const rawCookie = typeof req.cookies?.[SESSION_COOKIE_NAME] === 'string'
    ? (req.cookies[SESSION_COOKIE_NAME] as string)
    : '';
  if (!rawCookie) return false;
  const sessionId = verifySessionTokenSignature(rawCookie);
  if (!sessionId) return false;
  return revokeSessionRecord(sessionId);
}

export function hasEnvConfiguredAdmin(): boolean {
  const pw = process.env.ADMIN_PASSWORD?.trim() ?? '';
  return pw.length >= 8 && pw !== 'MY_ADMIN_PASSWORD';
}

export async function bootstrapEnvOwnerIfConfigured(): Promise<void> {
  if (!hasEnvConfiguredAdmin()) {
    return;
  }
  const envPassword = process.env.ADMIN_PASSWORD!.trim();
  const envUsername = process.env.ADMIN_USERNAME?.trim() || 'owner';
  const passwordHash = await hashPassword(envPassword);

  if (countUsers() === 0) {
    createOwnerUser({
      username: envUsername,
      displayName: 'Store Owner',
      passwordHash,
    });
    return;
  }

  const firstOwner = getFirstOwnerUser();
  if (firstOwner) {
    const matches = await bcrypt.compare(envPassword, firstOwner.password_hash);
    if (!matches) {
      updateOwnerPasswordHash(firstOwner.id, passwordHash);
    }
  }
}
