import { createHash, randomBytes } from 'node:crypto';
import type { CookieOptions, Request, Response } from 'express';
import { config } from './config.js';
import type { Store } from './db.js';
import type { User } from './types.js';

const SESSION_MAX_AGE = 24 * 60 * 60 * 1000;

export const sessionCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: config.cookieSecure,
  sameSite: 'lax',
  path: '/',
};

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function readSessionToken(req: Request): string | undefined {
  const cookies = req.headers.cookie?.split(';') ?? [];
  const cookie = cookies
    .map((part) => part.trim())
    .find((part) => part.startsWith('sliq_session='));
  return cookie?.slice('sliq_session='.length);
}

export async function issueSession(store: Store, user: User, res: Response): Promise<void> {
  const token = randomBytes(32).toString('hex');
  await store.run('DELETE FROM sessions WHERE expires_at <= NOW()');
  await store.run(
    `INSERT INTO sessions(token_hash, org_id, user_id, expires_at)
     VALUES ($1, $2, $3, $4)`,
    hashSessionToken(token),
    user.orgId,
    user.id,
    new Date(Date.now() + SESSION_MAX_AGE),
  );
  res.cookie('sliq_session', token, {
    ...sessionCookieOptions,
    maxAge: SESSION_MAX_AGE,
  });
}

export async function authenticate(
  store: Store,
  token: string | undefined,
): Promise<User | undefined> {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return undefined;
  return store.get<User>(
    `SELECT u.id, u.org_id AS "orgId", u.name, u.email, u.role
     FROM sessions s
     JOIN users u ON u.id = s.user_id AND u.org_id = s.org_id
     WHERE s.token_hash = $1 AND s.expires_at > NOW()
       AND u.removed_at IS NULL`,
    hashSessionToken(token),
  );
}
