// The account sign-in session: its own cookie, separate from the academy session (sa_session), so signing in to an
// account never changes who you are inside an academy until you choose to open one.
import { SignJWT, jwtVerify } from "jose";
import { createHmac } from "node:crypto";
import { cookies } from "next/headers";
import { authSecret } from "@/lib/secret";
import { Accounts, type Account } from "@/lib/accounts";

const COOKIE = "sa_account";
const key = new TextEncoder().encode(authSecret());
const pv = (hash: string) => createHmac("sha256", authSecret()).update("account:" + hash).digest("hex").slice(0, 16);

export async function setAccountCookie(account: Account) {
  const token = await new SignJWT({ accountId: account.id, pv: pv(account.password_hash), purpose: "account" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(key);
  (await cookies()).set(COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 7 });
}

export async function clearAccountCookie() {
  (await cookies()).delete(COOKIE);
}

/** The signed-in account, or null. It must still exist, be active and have the same password as when the session began. */
export async function getAccountSession(): Promise<Account | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    if (payload.purpose !== "account" || typeof payload.accountId !== "string") return null;
    const account = await Accounts.byId(payload.accountId);
    if (!account || !account.is_active || payload.pv !== pv(account.password_hash)) return null;
    return account;
  } catch {
    return null;
  }
}

/** True when an account sign-in cookie is present and validly signed (no database lookup: only used to show a link back). */
export async function hasAccountCookie(): Promise<boolean> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    return payload.purpose === "account";
  } catch {
    return false;
  }
}
