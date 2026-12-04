"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { signIn } from "@/lib/auth";
import { clientIp } from "@/lib/clientIp";
import { loginAttempts } from "@/lib/loginAttempts";

/** loginId is echoed back so the field keeps it after a failed attempt; the password never is. */
export type LoginState = { loginId: string; error: string | null };

/** users.login_id is VARCHAR(100); longer ids cannot match and would only grow the attempt counters. */
const MAX_LOGIN_ID_LENGTH = 100;

// One message for every failed sign-in, so the form never tells whether the id exists.
const LOGIN_FAILED = "아이디 또는 비밀번호가 맞지 않아요.";

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const loginId = String(formData.get("loginId") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!loginId || !password) return { loginId, error: "아이디와 비밀번호를 입력해 주세요." };
  if (loginId.length > MAX_LOGIN_ID_LENGTH) return { loginId, error: LOGIN_FAILED };

  // Checked before the password, so a limited attempt reveals nothing and costs no scrypt.
  const ip = clientIp(await headers());
  const limiter = loginAttempts();
  const retryAfter = limiter.retryAfterSeconds(ip, loginId);
  if (retryAfter > 0) {
    return { loginId, error: `로그인 시도가 너무 많아요. ${Math.ceil(retryAfter / 60)}분 뒤에 다시 시도해 주세요.` };
  }

  limiter.recordAttempt(ip, loginId);
  let signedIn: boolean;
  try {
    signedIn = await signIn(loginId, password);
  } catch (error) {
    limiter.cancelAttempt(ip, loginId);
    throw error;
  }
  if (!signedIn) return { loginId, error: LOGIN_FAILED };
  limiter.recordSuccess(ip, loginId);
  redirect("/");
}
