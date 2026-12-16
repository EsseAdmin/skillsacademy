// Accounts: one sign-in and one account number for a business, charity or public body that runs one or more academies.
// An academy is still billed on its own plan (Stripe subscription per academy); the account only groups them and lets the
// owner open any of them as its admin. Plain module (not "use server") so pages, actions and tests can all use it.
import { createHash, randomBytes } from "node:crypto";
import { exec, newId, nowIso, queryAll, queryOne } from "@/lib/db";
import { PlatformSettings, Users, type Academy } from "@/lib/queries";
import type { ContactDetails } from "@/lib/contactDetails";

export interface Account {
  id: string;
  account_number: string;
  name: string;
  sector: string;
  owner_name: string;
  owner_email: string;
  password_hash: string;
  is_active: number;
  academy_limit: number | null;
  created_at: string;
  updated_at: string;
  contact_json: string | null;
  terms_version: string | null;
  terms_accepted_at: string | null;
  trial_used_at: string | null;
}

/** How many academies one account may run unless the Super Admin gives that account its own limit. */
export const DEFAULT_ACADEMY_LIMIT = 10;
export const MAX_ACADEMY_LIMIT = 200;

export const normalizeEmail = (e: string) => e.trim().toLowerCase();

export const Accounts = {
  byId: (id: string) => queryOne<Account>("SELECT * FROM accounts WHERE id = $1", [id]),
  byEmail: (email: string) => queryOne<Account>("SELECT * FROM accounts WHERE owner_email = $1", [normalizeEmail(email)]),
  byNumber: (n: string) => queryOne<Account>("SELECT * FROM accounts WHERE upper(account_number) = upper($1)", [n.trim()]),
  /** Creates the account and its next account number (SA-100001, SA-100002 ...). */
  async create(input: { name: string; sector: string; ownerName: string; ownerEmail: string; passwordHash: string; contact?: ContactDetails; termsVersion?: string }): Promise<Account> {
    const id = newId();
    const now = nowIso();
    await exec(
      `INSERT INTO accounts (id, account_number, name, sector, owner_name, owner_email, password_hash, created_at, updated_at, contact_json, terms_version, terms_accepted_at)
       VALUES ($1, 'SA-' || nextval('account_number_seq'), $2, $3, $4, $5, $6, $7, $7, $8, $9, $10)`,
      [id, input.name, input.sector, input.ownerName, normalizeEmail(input.ownerEmail), input.passwordHash, now, input.contact ? JSON.stringify(input.contact) : null, input.termsVersion ?? null, input.termsVersion ? now : null]
    );
    return (await Accounts.byId(id))!;
  },
  /** The organisation's phone and address from registration, if it gave them (accounts made from older academies have none). */
  contactOf(account: Account): ContactDetails | null {
    if (!account.contact_json) return null;
    try {
      const c = JSON.parse(account.contact_json) as ContactDetails;
      return c && typeof c.phone === "string" ? c : null;
    } catch {
      return null;
    }
  },
  async recordTerms(id: string, version: string): Promise<void> {
    await exec("UPDATE accounts SET terms_version = $1, terms_accepted_at = $2, updated_at = $2 WHERE id = $3", [version, nowIso(), id]);
  },
  /** Claims the account's one free trial. True for the first academy only; later ones are billed from the start. */
  async claimTrial(id: string): Promise<boolean> {
    const row = await queryOne<{ id: string }>("UPDATE accounts SET trial_used_at = $1 WHERE id = $2 AND trial_used_at IS NULL RETURNING id", [nowIso(), id]);
    return !!row;
  },
  /** Gives the trial back when the academy it was claimed for could not be created. */
  async releaseTrial(id: string): Promise<void> {
    await exec("UPDATE accounts SET trial_used_at = NULL WHERE id = $1", [id]);
  },
  async academies(accountId: string): Promise<Academy[]> {
    return queryAll<Academy>("SELECT * FROM academies WHERE account_id = $1 AND is_deleted = 0 ORDER BY created_at", [accountId]);
  },
  async academyCount(accountId: string): Promise<number> {
    return (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM academies WHERE account_id = $1 AND is_deleted = 0", [accountId]))?.n ?? 0;
  },
  /** Every academy that belongs to an account, deleted (restorable) ones included, newest account first then oldest academy first (Super Admin). */
  async allAcademies(): Promise<Academy[]> {
    return queryAll<Academy>("SELECT * FROM academies WHERE account_id IS NOT NULL ORDER BY created_at");
  },
  /** Every academy of one account, deleted ones included. */
  async academiesInclDeleted(accountId: string): Promise<Academy[]> {
    return queryAll<Academy>("SELECT * FROM academies WHERE account_id = $1 ORDER BY created_at", [accountId]);
  },
  /** Removes the account row itself (its reset links go with it). Its academies must already be gone. */
  async deleteRow(id: string): Promise<void> {
    await exec("DELETE FROM accounts WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM academies WHERE account_id = $1)", [id]);
  },
  async owns(accountId: string, academyId: string): Promise<Academy | undefined> {
    return queryOne<Academy>("SELECT * FROM academies WHERE id = $1 AND account_id = $2 AND is_deleted = 0", [academyId, accountId]);
  },
  async attach(academyId: string, accountId: string, billedFromStart = false): Promise<void> {
    await exec("UPDATE academies SET account_id = $1, billed_from_start = $2 WHERE id = $3", [accountId, billedFromStart ? 1 : 0, academyId]);
  },
  /** Changes the one password: the account's sign-in and the owner's admin sign-in at each of its academies stay in step. */
  async setPassword(account: Account, hash: string): Promise<void> {
    await exec("UPDATE accounts SET password_hash = $1, updated_at = $2 WHERE id = $3", [hash, nowIso(), account.id]);
    await exec(
      "UPDATE users SET password_hash = $1 WHERE role = 'ACADEMY_ADMIN' AND lower(email) = $2 AND academy_id IN (SELECT id FROM academies WHERE account_id = $3)",
      [hash, account.owner_email, account.id]
    );
  },
  /** Removes an account that has no academies (used when sign-up fails half way). */
  async removeIfEmpty(id: string): Promise<void> {
    await exec("DELETE FROM accounts WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM academies WHERE account_id = $1)", [id]);
  },
  /** A new academy starts with the same company details as the account's first one, so they aren't typed again. */
  async copyContact(fromAcademyId: string, toAcademyId: string): Promise<void> {
    await exec(
      `UPDATE academies t SET contact_phone = f.contact_phone, address_line1 = f.address_line1, address_line2 = f.address_line2,
         address_town = f.address_town, address_postcode = f.address_postcode, address_country = f.address_country, company_name = f.company_name
       FROM academies f WHERE f.id = $1 AND t.id = $2`,
      [fromAcademyId, toAcademyId]
    );
  },
  async setActive(id: string, active: boolean): Promise<void> {
    await exec("UPDATE accounts SET is_active = $1, updated_at = $2 WHERE id = $3", [active ? 1 : 0, nowIso(), id]);
  },
  async setLimit(id: string, limit: number | null): Promise<void> {
    await exec("UPDATE accounts SET academy_limit = $1, updated_at = $2 WHERE id = $3", [limit, nowIso(), id]);
  },
  /** Every account with how many academies it runs, newest first (Super Admin). */
  async listWithCounts(): Promise<(Account & { academies: number })[]> {
    return queryAll<Account & { academies: number }>(
      `SELECT a.*, (SELECT count(*)::int FROM academies x WHERE x.account_id = a.id AND x.is_deleted = 0) AS academies
       FROM accounts a ORDER BY a.created_at DESC`
    );
  },
};

export async function academyLimitFor(account: Account): Promise<number> {
  if (account.academy_limit != null) return account.academy_limit;
  const v = parseInt(await PlatformSettings.get("max_academies_per_account", String(DEFAULT_ACADEMY_LIMIT)), 10);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_ACADEMY_LIMIT;
}

/**
 * The owner's admin sign-in at one of the account's academies: the existing admin with the owner's email, or a new one
 * (made with the account's name and password) when there isn't one yet. A deactivated one is switched back on: the
 * account owner always has access to what the account owns.
 */
export async function ensureOwnerAdmin(academy: Academy, account: Account) {
  let admin = await Users.byAcademyAndEmail(academy.id, account.owner_email);
  if (!admin) {
    admin = await Users.create({ academy_id: academy.id, role: "ACADEMY_ADMIN", name: account.owner_name, email: account.owner_email, password_hash: account.password_hash, email_verified: true });
  } else {
    if (admin.role !== "ACADEMY_ADMIN") return null; // the same email is a learner or instructor there: never promote them silently
    if (!admin.is_active) {
      await exec("UPDATE users SET is_active = 1 WHERE id = $1", [admin.id]);
      admin = (await Users.byId(admin.id)) ?? admin;
    }
  }
  return admin;
}

/** The accounts that would be created for academies that have none (used by the demo seed after it makes its academies). */
export async function backfillAccounts(): Promise<void> {
  const { ACCOUNT_BACKFILL_SQL } = await import("@/lib/db");
  await exec(ACCOUNT_BACKFILL_SQL);
}

// ---- password reset for the account sign-in (single use, one hour) ----
const RESET_TTL_MS = 60 * 60 * 1000;
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export async function createAccountResetToken(accountId: string): Promise<string> {
  await exec("UPDATE account_reset_tokens SET used_at = $1 WHERE account_id = $2 AND used_at IS NULL", [nowIso(), accountId]);
  const token = randomBytes(32).toString("hex");
  await exec("INSERT INTO account_reset_tokens (id, account_id, token_hash, expires_at, created_at) VALUES ($1,$2,$3,$4,$5)", [
    newId(), accountId, hashToken(token), new Date(Date.now() + RESET_TTL_MS).toISOString(), nowIso(),
  ]);
  return token;
}

/** The account a valid, unused reset token belongs to (does not use it up). */
export async function accountForResetToken(token: string): Promise<{ account: Account; tokenId: string } | null> {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const row = await queryOne<{ id: string; account_id: string; expires_at: string; used_at: string | null }>("SELECT * FROM account_reset_tokens WHERE token_hash = $1", [hashToken(token)]);
  if (!row || row.used_at || new Date(row.expires_at).getTime() < Date.now()) return null;
  const account = await Accounts.byId(row.account_id);
  return account && account.is_active ? { account, tokenId: row.id } : null;
}

export async function consumeAccountResetToken(tokenId: string): Promise<void> {
  await exec("UPDATE account_reset_tokens SET used_at = $1 WHERE id = $2", [nowIso(), tokenId]);
}
