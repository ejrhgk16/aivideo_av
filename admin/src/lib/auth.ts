import "server-only";

import type { RowDataPacket } from "mysql2";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { clientIp } from "@/lib/clientIp";
import { db } from "@/lib/db";
import { loginAttempts } from "@/lib/loginAttempts";
import { verifyPassword } from "@/lib/password";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  createSessionToken,
  readSessionToken,
} from "@/lib/session";

export type Operator = { uuid: string; loginId: string; displayName: string | null };

/** The admin is reachable through a link, so the dev seed's admin/admin must not open it. */
export const MIN_OPERATOR_PASSWORD_LENGTH = 12;

export function sessionSecret() {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("ADMIN_SESSION_SECRET must be set to at least 32 characters.");
  }
  return secret;
}

/** Re-reads the user on every request, so a suspended or demoted operator loses access at once. */
export async function getOperator(): Promise<Operator | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const uuid = readSessionToken(token, sessionSecret(), Date.now());
  if (!uuid) return null;
  const [rows] = await db.query<RowDataPacket[]>(
    "SELECT uuid, login_id AS loginId, display_name AS displayName FROM users WHERE uuid = ? AND account_type = 'OPERATOR' AND status = 'ACTIVE'",
    [uuid],
  );
  return (rows[0] as Operator | undefined) ?? null;
}

/** Call at the top of every admin page and server action. */
export async function requireOperator(): Promise<Operator> {
  const operator = await getOperator();
  if (!operator) redirect("/login");
  return operator;
}

/** users.login_id is VARCHAR(100); longer ids cannot match and would only grow the attempt counters. */
const MAX_LOGIN_ID_LENGTH = 100;

/** `retryAfterSeconds` is set when the login failure limit refused the attempt without checking the password. */
export type SignInResult = { ok: true } | { ok: false; retryAfterSeconds?: number };

/**
 * Every sign-in goes through the login failure limit (src/lib/loginAttempts.ts): the attempt is counted before the
 * password is checked, a success clears it, and an error that is not a credential failure (DB down) gives it back.
 */
export async function signIn(loginId: string, password: string): Promise<SignInResult> {
  if (loginId.length > MAX_LOGIN_ID_LENGTH) return { ok: false };
  const ip = clientIp(await headers());
  const limiter = loginAttempts();
  const retryAfterSeconds = limiter.reserveAttempt(ip, loginId);
  if (retryAfterSeconds > 0) {
    // The resolved IP (never the loginId), so operators can check ADMIN_TRUST_PROXY against a known client after deploy.
    console.warn(`Admin login attempt limit reached for client IP ${ip}`);
    return { ok: false, retryAfterSeconds };
  }
  try {
    if (!(await checkPasswordAndStartSession(loginId, password))) return { ok: false };
  } catch (error) {
    limiter.cancelAttempt(ip, loginId);
    throw error;
  }
  limiter.recordSuccess(ip, loginId);
  return { ok: true };
}

/** users.password holds the backend's scrypt hash; see src/lib/password.ts. */
async function checkPasswordAndStartSession(loginId: string, password: string): Promise<boolean> {
  if (password.length < MIN_OPERATOR_PASSWORD_LENGTH) return false;
  const [rows] = await db.query<RowDataPacket[]>(
    "SELECT uuid, password FROM users WHERE login_id = ? AND account_type = 'OPERATOR' AND status = 'ACTIVE'",
    [loginId],
  );
  const user = rows[0];
  const stored = typeof user?.password === "string" ? user.password : null;
  if (!(await verifyPassword(password, stored)) || !user) return false;
  (await cookies()).set(SESSION_COOKIE, createSessionToken(user.uuid, sessionSecret(), Date.now()), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  return true;
}

export async function signOut() {
  (await cookies()).delete(SESSION_COOKIE);
}
