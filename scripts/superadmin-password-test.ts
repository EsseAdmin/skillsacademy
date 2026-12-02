// Unit tests for the Super Admin password rules (lib/superAdminPassword.ts). No database needed.
//   npx tsx scripts/superadmin-password-test.ts
import { checkNewSuperAdminPassword, MIN_SA_PASSWORD } from "../lib/superAdminPassword";
let failures = 0;
function check(name: string, ok: boolean) { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} - ${name}`); }
const email = "owner@skillsacademy.ai";
const good = "Correct-horse-42-battery";
check("a long password with letters and numbers is accepted", checkNewSuperAdminPassword(good, good, "old-password-1", email) === null);
check(`under ${MIN_SA_PASSWORD} characters is refused`, !!checkNewSuperAdminPassword("Short1abc", "Short1abc", "x", email));
check("no number is refused", !!checkNewSuperAdminPassword("OnlyLettersHereAllOfThem", "OnlyLettersHereAllOfThem", "x", email));
check("no letter is refused", !!checkNewSuperAdminPassword("123456789012345", "123456789012345", "x", email));
check("a mismatched confirmation is refused", !!checkNewSuperAdminPassword(good, good + "x", "x", email));
check("the same as the current password is refused", !!checkNewSuperAdminPassword(good, good, good, email));
check("a password containing the email name is refused", !!checkNewSuperAdminPassword("my-owner-secret-99", "my-owner-secret-99", "x", email));
check("an absurdly long password is refused", !!checkNewSuperAdminPassword("a1" + "x".repeat(300), "a1" + "x".repeat(300), "x", email));
if (failures) { console.log(`\n${failures} FAILED`); process.exit(1); }
console.log("\nAll passed");
