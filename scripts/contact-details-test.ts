// Unit tests for the telephone and address rules (lib/contactDetails.ts). No database needed.
//   npx tsx scripts/contact-details-test.ts
import { parsePhone, parseContactDetails, parseCompanyName, formatAddress } from "../lib/contactDetails";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail ? " :: " + detail : ""}`);
}
const good = { phone: "+44 (0)20 7946-0000", addressLine1: "1 High Street", addressLine2: "Floor 2", addressTown: "London", addressPostcode: "sw1a 1aa", addressCountry: "United Kingdom" };
const get = (o: Record<string, string>) => (n: string) => o[n];

check("a normal UK number is accepted", parsePhone("020 7946 0000").ok);
check("an international number is accepted", parsePhone("+34 91 123 45 67").ok);
check("an empty number is refused", !parsePhone("   ").ok);
check("letters are refused", !parsePhone("call me").ok);
check("too few digits are refused", !parsePhone("12345").ok);
check("too many digits are refused", !parsePhone("1234567890123456").ok);
check("extra spaces are tidied", (parsePhone("020   7946  0000") as { value: string }).value === "020 7946 0000");

const ok = parseContactDetails(get(good));
check("full details are accepted", ok.ok);
check("the postcode is upper-cased", ok.ok && ok.value.postcode === "SW1A 1AA");
check("address line 2 is optional", parseContactDetails(get({ ...good, addressLine2: "" })).ok);
for (const f of ["addressLine1", "addressTown", "addressPostcode", "addressCountry", "phone"]) {
  check(`missing ${f} is refused`, !parseContactDetails(get({ ...good, [f]: "" })).ok);
}
check("a nonsense postcode is refused", !parseContactDetails(get({ ...good, addressPostcode: "!!" })).ok);
check("an over-long line is cut, not trusted", ok.ok && parseContactDetails(get({ ...good, addressLine1: "x".repeat(500) })).ok && (parseContactDetails(get({ ...good, addressLine1: "x".repeat(500) })) as { value: { line1: string } }).value.line1.length === 120);
check("an address prints on one line, skipping empty parts", formatAddress({ address_line1: "1 High Street", address_line2: null, address_town: "London", address_postcode: "SW1A 1AA", address_country: "UK" }) === "1 High Street, London, SW1A 1AA, UK");
check("no address prints as empty", formatAddress({}) === "");

check("a company name is trimmed and tidied", parseCompanyName("  Acme   Ltd ") === "Acme Ltd");
check("a missing company name is empty (it is optional)", parseCompanyName(undefined) === "" && parseCompanyName("  ") === "");
check("a company name is capped at 120 characters", parseCompanyName("x".repeat(300)).length === 120);

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1); }
console.log("\nAll passed");
