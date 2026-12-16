// Accounts: one sign-in and account number for an organisation that runs several academies, each billed on its own plan.
// Covers the migration of existing academies into accounts, account numbers, the owner's admin sign-in at each academy,
// one shared password, the academy limit and the password-reset links.
//
//   DATABASE_URL=postgres://… npx tsx scripts/accounts-test.ts
import { ensureSeed } from "../lib/seed";
import { Academies, Plans, Templates, Users, PlatformSettings } from "../lib/queries";
import { exec, queryAll, queryOne } from "../lib/db";
import { Accounts, DEFAULT_ACADEMY_LIMIT, academyLimitFor, accountForResetToken, backfillAccounts, createAccountResetToken, ensureOwnerAdmin, consumeAccountResetToken } from "../lib/accounts";
import { hashPassword, verifyPassword } from "../lib/auth";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail ? " :: " + detail : ""}`);
}

async function main() {
  await ensureSeed();
  const plan = (await Plans.all(true))[0];
  const template = (await Templates.all())[0];
  const tag = Date.now().toString(36);
  const em = (local: string, dom: string) => `${local}-${tag}@${dom}`; // unique per run so the test can be repeated on the same database
  const mkAcademy = (slug: string, email: string) => Academies.create({ slug: `${slug}-${tag}`, name: `Acad ${slug}`, sector: "charity", template_id: template.id, plan_id: plan.id, trial_days: 14, logo_text: slug, contact_email: email });

  // ---- the seeded demo academies each got an account
  const seeded = await queryAll<{ slug: string; account_id: string | null }>("SELECT slug, account_id FROM academies WHERE slug IN ('brightwave','riverside','northgate')");
  check("the demo academies belong to accounts", seeded.length === 3 && seeded.every((s) => !!s.account_id));
  const nums = (await queryAll<{ account_number: string }>("SELECT account_number FROM accounts")).map((r) => r.account_number);
  check("account numbers look like SA-100001 and are unique", nums.every((n) => /^SA-\d{6,}$/.test(n)) && new Set(nums).size === nums.length);

  // ---- migration: academies with no account get one; the same first-admin email shares an account
  const a1 = await mkAcademy("mig-a", em("contact", "mig.example"));
  const a2 = await mkAcademy("mig-b", em("contact", "mig.example"));
  const a3 = await mkAcademy("mig-c", em("other", "mig.example"));
  const a4 = await mkAcademy("mig-orphan", em("Nobody", "Mig.Example")); // no admin user at all: falls back to the contact email
  const hash1 = await hashPassword("first-pass-1");
  await Users.create({ academy_id: a1.id, role: "ACADEMY_ADMIN", name: "Pat Owner", email: em("Pat", "Mig.example"), password_hash: hash1 });
  await Users.create({ academy_id: a2.id, role: "ACADEMY_ADMIN", name: "Pat Owner", email: em("pat", "mig.example"), password_hash: await hashPassword("second-pass-2") });
  await Users.create({ academy_id: a3.id, role: "ACADEMY_ADMIN", name: "Sam Other", email: em("sam", "mig.example"), password_hash: await hashPassword("sam-pass-123") });
  await backfillAccounts();
  const acc = async (id: string) => (await Academies.byId(id))!.account_id;
  check("academies run by the same person share one account", !!(await acc(a1.id)) && (await acc(a1.id)) === (await acc(a2.id)));
  check("a different owner gets a separate account", !!(await acc(a3.id)) && (await acc(a3.id)) !== (await acc(a1.id)));
  const pat = (await Accounts.byEmail(em("PAT", "mig.example")))!;
  check("the account is the first admin's: name, lower-case email and the oldest academy's password", pat.owner_name === "Pat Owner" && pat.owner_email === em("pat", "mig.example") && (await verifyPassword("first-pass-1", pat.password_hash)));
  check("accounts made from existing academies count as having had their free trial", !!pat.trial_used_at);
  const orphan = (await Accounts.byId((await acc(a4.id))!))!;
  check("an academy with no admin gets an account on its contact email and a password that can't match", orphan.owner_email === em("nobody", "mig.example") && orphan.password_hash === "!" && !(await verifyPassword("anything", orphan.password_hash)));
  check("two academies, one account: it lists both", (await Accounts.academies(pat.id)).map((a) => a.slug).sort().join() === [a1.slug, a2.slug].sort().join());
  const before = (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM accounts"))!.n;
  await backfillAccounts();
  check("running the migration again changes nothing", (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM accounts"))!.n === before);

  // ---- creating accounts
  const c = await Accounts.create({ name: "Acme Ltd", sector: "business", ownerName: "Ann", ownerEmail: `  ${em("Ann", "Acme.example")} `, passwordHash: await hashPassword("acme-pass-123") });
  check("a new account gets the next number and a lower-case email", /^SA-\d{6,}$/.test(c.account_number) && c.owner_email === em("ann", "acme.example"));
  const c2 = await Accounts.create({ name: "Beta CIC", sector: "charity", ownerName: "Bo", ownerEmail: em("bo", "beta.example"), passwordHash: "x" });
  check("numbers go up by one", parseInt(c2.account_number.slice(3), 10) === parseInt(c.account_number.slice(3), 10) + 1);
  check("lookups by email and by number work whatever the case", (await Accounts.byEmail(em("ANN", "acme.example")))?.id === c.id && (await Accounts.byNumber(c.account_number.toLowerCase()))?.id === c.id);
  let dup = false;
  try { await Accounts.create({ name: "Dup", sector: "business", ownerName: "A", ownerEmail: em("ann", "acme.example"), passwordHash: "x" }); } catch { dup = true; }
  check("one account per email (a second is refused)", dup);

  // ---- the owner's admin sign-in at each academy
  const n1 = await mkAcademy("acme-1", em("ann", "acme.example"));
  const n2 = await mkAcademy("acme-2", em("ann", "acme.example"));
  await Accounts.attach(n1.id, c.id);
  await Accounts.attach(n2.id, c.id, true);
  check("an academy added to an account is marked billed from the start; the first is not", (await Academies.byId(n1.id))!.billed_from_start === 0 && (await Academies.byId(n2.id))!.billed_from_start === 1);
  const own = await ensureOwnerAdmin(n1, c);
  check("the owner gets an admin sign-in with the account's name, email and password", !!own && own.role === "ACADEMY_ADMIN" && own.email === c.owner_email && own.password_hash === c.password_hash && !!own.email_verified_at);
  check("asking again returns the same admin (no duplicates)", (await ensureOwnerAdmin(n1, c))?.id === own!.id && (await Users.countByAcademy(n1.id, "ACADEMY_ADMIN")) === 1);
  await exec("UPDATE users SET is_active = 0 WHERE id = $1", [own!.id]);
  check("a switched-off owner admin is switched back on", (await ensureOwnerAdmin(n1, c))?.is_active === 1);
  const lrn = await Users.create({ academy_id: n2.id, role: "LEARNER", name: "Ann Learner", email: em("ann", "acme.example"), password_hash: "x" });
  check("the owner's email used by a learner is never silently promoted", (await ensureOwnerAdmin(n2, c)) === null && (await Users.byId(lrn.id))!.role === "LEARNER");
  check("owns() only answers for the account's own academies", !!(await Accounts.owns(c.id, n1.id)) && !(await Accounts.owns(c.id, a1.id)) && !(await Accounts.owns(c2.id, n1.id)));

  // ---- one password
  const newHash = await hashPassword("brand-new-pass-1");
  await Accounts.setPassword(c, newHash);
  const adminAtN1 = (await Users.byAcademyAndEmail(n1.id, c.owner_email))!;
  check("changing the account password changes the owner's admin password at each academy", (await Accounts.byId(c.id))!.password_hash === newHash && adminAtN1.password_hash === newHash);
  check("…but not another person's", (await Users.byId(lrn.id))!.password_hash === "x");

  // ---- how many academies
  check("the default limit is ten", (await academyLimitFor(c)) === DEFAULT_ACADEMY_LIMIT && DEFAULT_ACADEMY_LIMIT === 10);
  await PlatformSettings.set("max_academies_per_account", "3");
  check("the platform setting changes it for everyone", (await academyLimitFor(c)) === 3);
  await Accounts.setLimit(c.id, 25);
  check("an account's own limit wins", (await academyLimitFor((await Accounts.byId(c.id))!)) === 25);
  await Accounts.setLimit(c.id, null);
  await PlatformSettings.set("max_academies_per_account", String(DEFAULT_ACADEMY_LIMIT));
  check("clearing it goes back to the default", (await academyLimitFor((await Accounts.byId(c.id))!)) === DEFAULT_ACADEMY_LIMIT);
  check("the count ignores deleted academies", (await Accounts.academyCount(c.id)) === 2 && (await (async () => { await exec("UPDATE academies SET is_deleted = 1 WHERE id = $1", [n2.id]); return Accounts.academyCount(c.id); })()) === 1);

  // ---- registration details and the one free trial
  const contact = { phone: "+44 20 7946 0000", line1: "1 High St", line2: "", town: "London", postcode: "SW1A 1AA", country: "United Kingdom" };
  const reg = await Accounts.create({ name: "Reg Co", sector: "public_sector", ownerName: "Reg", ownerEmail: em("reg", "reg.example"), passwordHash: "x", contact, termsVersion: "1.0" });
  check("registration stores the phone and address and the accepted Terms version", Accounts.contactOf(reg)?.town === "London" && Accounts.contactOf(reg)?.phone === contact.phone && reg.terms_version === "1.0" && !!reg.terms_accepted_at);
  check("an account made without details has none, and no trial used", Accounts.contactOf(c2) === null && c2.terms_version === null && c2.trial_used_at === null);
  check("a damaged contact record reads as none", Accounts.contactOf({ ...reg, contact_json: "{not json" }) === null);
  check("the first claim of the free trial wins, the second doesn't", (await Accounts.claimTrial(reg.id)) === true && (await Accounts.claimTrial(reg.id)) === false);
  await Accounts.releaseTrial(reg.id);
  check("a released trial can be claimed again (academy creation failed)", (await Accounts.claimTrial(reg.id)) === true);
  const raced = await Promise.all([Accounts.claimTrial(c2.id), Accounts.claimTrial(c2.id), Accounts.claimTrial(c2.id)]);
  check("three claims at once: exactly one gets the trial", raced.filter(Boolean).length === 1);
  await Accounts.recordTerms(reg.id, "2.0");
  check("accepting a newer Terms version is recorded", (await Accounts.byId(reg.id))!.terms_version === "2.0");

  // ---- listing and deleting an account's academies
  const delAcc = await Accounts.create({ name: "Delete Co", sector: "business", ownerName: "Del", ownerEmail: em("del", "del.example"), passwordHash: "x" });
  const d1 = await mkAcademy("del-1", em("del", "del.example"));
  const d2 = await mkAcademy("del-2", em("del", "del.example"));
  await Accounts.attach(d1.id, delAcc.id); await Accounts.attach(d2.id, delAcc.id);
  await exec("UPDATE academies SET is_deleted = 1 WHERE id = $1", [d2.id]);
  check("the Super Admin list includes deleted academies, the owner's list does not", (await Accounts.academiesInclDeleted(delAcc.id)).length === 2 && (await Accounts.academies(delAcc.id)).length === 1 && (await Accounts.allAcademies()).filter((x) => x.account_id === delAcc.id).length === 2);
  await Accounts.deleteRow(delAcc.id);
  check("an account that still has academies can't be removed", !!(await Accounts.byId(delAcc.id)));
  for (const x of await Accounts.academiesInclDeleted(delAcc.id)) await Academies.permanentlyDelete(x.id);
  await Accounts.deleteRow(delAcc.id);
  check("once its academies are erased the account row goes too", !(await Accounts.byId(delAcc.id)) && (await Accounts.academiesInclDeleted(delAcc.id)).length === 0);

  // ---- password reset links
  const fresh = (await Accounts.byId(c.id))!;
  const t1 = await createAccountResetToken(fresh.id);
  const found = await accountForResetToken(t1);
  check("a fresh link finds its account", found?.account.id === fresh.id && /^[a-f0-9]{64}$/.test(t1));
  check("only a hash of the link is stored", (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM account_reset_tokens WHERE token_hash = $1", [t1]))!.n === 0);
  const t2 = await createAccountResetToken(fresh.id);
  check("asking for a new link cancels the older one", (await accountForResetToken(t1)) === null && !!(await accountForResetToken(t2)));
  await consumeAccountResetToken((await accountForResetToken(t2))!.tokenId);
  check("a used link no longer works", (await accountForResetToken(t2)) === null);
  const t3 = await createAccountResetToken(fresh.id);
  await exec("UPDATE account_reset_tokens SET expires_at = $1 WHERE account_id = $2", [new Date(Date.now() - 1000).toISOString(), fresh.id]);
  check("an expired link no longer works", (await accountForResetToken(t3)) === null);
  check("garbage is refused", (await accountForResetToken("")) === null && (await accountForResetToken("../../x")) === null && (await accountForResetToken("a".repeat(64))) === null);
  await Accounts.setActive(fresh.id, false);
  const t4 = await createAccountResetToken(fresh.id);
  check("a switched-off account can't reset", (await accountForResetToken(t4)) === null);

  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
